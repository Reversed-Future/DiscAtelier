//! Bridge VLC's teardown and startup with a short-lived, clipped child layer.
//! The sampled video frame stays entirely in GDI, including during fade-out.
use crate::video_surface::VideoSurface;
use std::{cell::RefCell, ptr::null_mut, time::Instant};
use tauri::Manager;
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::*,
        Storage::Xps::{PrintWindow, PW_CLIENTONLY},
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::*,
    },
};

thread_local! {
    static FRAME: RefCell<Option<Frame>> = const { RefCell::new(None) };
}

struct Frame {
    host: HWND,
    layer: HWND,
    brush: HBRUSH,
    original: usize,
    fade: Option<Instant>,
}

impl Drop for Frame {
    fn drop(&mut self) {
        unsafe {
            if !self.layer.is_null() {
                DestroyWindow(self.layer);
            }
            if IsWindow(self.host) != 0 {
                SetClassLongPtrW(self.host, GCLP_HBRBACKGROUND, self.original as isize);
            }
            DeleteObject(self.brush);
        }
    }
}

pub fn clear() {
    FRAME.with(|slot| {
        slot.take();
    });
}

// The class is private to VideoSurface. Its background is visible only
// between destruction of the old video child and creation of the next one.
unsafe fn sample(host: HWND) -> Option<Frame> {
    let mut rect = RECT::default();
    if IsWindowVisible(host) == 0
        || GetClientRect(host, &mut rect) == 0
        || rect.right < 2
        || rect.bottom < 2
    {
        return None;
    }
    let dc = GetDC(host);
    if dc.is_null() {
        return None;
    }
    let image = CreateCompatibleBitmap(dc, rect.right, rect.bottom);
    let memory = CreateCompatibleDC(dc);
    ReleaseDC(host, dc);
    let mut brush = null_mut();
    if !memory.is_null() && !image.is_null() {
        let old = SelectObject(memory, image);
        let ok = PrintWindow(host, memory, PW_CLIENTONLY | PW_RENDERFULLCONTENT);
        SelectObject(memory, old);
        if ok != 0 {
            brush = CreatePatternBrush(image);
        }
    }
    DeleteDC(memory);
    DeleteObject(image);
    if brush.is_null() {
        return None;
    }
    let original = SetClassLongPtrW(host, GCLP_HBRBACKGROUND, brush as isize);
    if original == 0 {
        DeleteObject(brush);
        return None;
    }
    Some(Frame {
        host,
        layer: null_mut(),
        brush,
        original,
        fade: None,
    })
}

pub fn align(surface: VideoSurface) {
    FRAME.with(|slot| {
        let frame = slot.borrow();
        let Some(frame) = frame.as_ref().filter(|f| !f.layer.is_null()) else {
            return;
        };
        unsafe {
            let mut rect = RECT::default();
            if GetWindowRect(frame.host, &mut rect) == 0 {
                return;
            }
            let mut pos = POINT {
                x: rect.left,
                y: rect.top,
            };
            ScreenToClient(surface.owner as _, &mut pos);
            let clip = CreateRectRgn(0, 0, 0, 0);
            if GetWindowRgn(frame.host, clip) == 0 || SetWindowRgn(frame.layer, clip, 0) == 0 {
                DeleteObject(clip);
            }
            SetWindowPos(
                frame.layer,
                HWND_TOP,
                pos.x,
                pos.y,
                rect.right - rect.left,
                rect.bottom - rect.top,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    });
}

unsafe extern "system" fn tick(hwnd: HWND, _: u32, _: usize, _: u32) {
    let done = FRAME.with(|slot| {
        let frame = slot.borrow();
        let Some(frame) = frame.as_ref().filter(|f| f.layer == hwnd) else {
            return false;
        };
        let Some(start) = frame.fade else { return true };
        let t = start.elapsed().as_secs_f32() / 0.15;
        if t >= 1.0 {
            return true;
        }
        SetLayeredWindowAttributes(hwnd, 0, (255.0 * (1.0 - t).powi(2)) as u8, LWA_ALPHA);
        false
    });
    if done {
        clear();
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Hold,
    Fade,
    Clear,
}

#[tauri::command]
pub fn playback_transition(window: tauri::WebviewWindow, stage: Stage) {
    let surface = *window.state::<VideoSurface>();
    let _ = window.run_on_main_thread(move || unsafe {
        match stage {
            Stage::Clear => clear(),
            Stage::Hold => {
                clear();
                FRAME.with(|slot| slot.replace(sample(surface.host as _)));
                FRAME.with(|slot| {
                    let mut frame = slot.borrow_mut();
                    let Some(f) = frame.as_mut().filter(|f| f.layer.is_null()) else {
                        return;
                    };
                    f.layer = CreateWindowExW(
                        WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT,
                        w!("DiscAtelierVideoSurface"),
                        null_mut(),
                        WS_CHILD | WS_DISABLED,
                        0,
                        0,
                        1,
                        1,
                        surface.owner as _,
                        null_mut(),
                        GetModuleHandleW(null_mut()),
                        null_mut(),
                    );
                    if !f.layer.is_null() {
                        SetLayeredWindowAttributes(f.layer, 0, 255, LWA_ALPHA);
                        SetTimer(f.layer, 1, 8000, Some(tick));
                    }
                });
                align(surface);
            }
            Stage::Fade => {
                let started = FRAME.with(|slot| {
                    let mut frame = slot.borrow_mut();
                    let Some(f) = frame.as_mut().filter(|f| !f.layer.is_null()) else {
                        return false;
                    };
                    f.fade = Some(Instant::now());
                    SetTimer(f.layer, 1, 15, Some(tick)) != 0
                });
                if !started {
                    clear();
                }
            }
        }
    });
}
