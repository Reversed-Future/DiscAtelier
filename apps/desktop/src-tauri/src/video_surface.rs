use discatelier_contracts::{AppError, VideoViewport};
use tauri::Manager;
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{POINT, RECT},
        Graphics::Gdi::{
            CreateRectRgn, DeleteObject, GetStockObject, ScreenToClient, SetWindowRgn, BLACK_BRUSH,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::*,
    },
};

/// HWNDs belong to the main window and are touched only on its UI thread.
#[derive(Clone, Copy)]
pub struct VideoSurface {
    pub(crate) owner: usize,
    pub(crate) host: usize,
}
impl VideoSurface {
    pub fn create(owner: usize) -> Result<Self, AppError> {
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            let class = WNDCLASSW {
                lpfnWndProc: Some(DefWindowProcW),
                hInstance: instance,
                hbrBackground: GetStockObject(BLACK_BRUSH) as _,
                lpszClassName: w!("DiscAtelierVideoSurface"),
                ..std::mem::zeroed()
            };
            if RegisterClassW(&class) == 0 {
                return Err(error());
            }
            let host = CreateWindowExW(
                0,
                class.lpszClassName,
                w!("DiscAtelierVideo"),
                WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS | WS_DISABLED,
                0,
                0,
                1,
                1,
                owner as _,
                std::ptr::null_mut(),
                instance,
                std::ptr::null(),
            );
            if host.is_null() {
                return Err(error());
            }
            Ok(Self {
                owner,
                host: host as usize,
            })
        }
    }
    pub fn handle(&self) -> usize {
        self.host
    }
    /// Make the native surface visible before VLC creates its video output.
    /// BD-J menus can end their input if the initial output is a hidden 1x1
    /// child window; recognition already uses a visible 1280x720 surface.
    pub fn prepare(&self) -> Result<(), AppError> {
        unsafe {
            // During a title handoff the existing host already has the exact
            // player rectangle and clipping region, including fullscreen.
            if IsWindowVisible(self.host as _) != 0 {
                windows_sys::Win32::UI::Input::KeyboardAndMouse::EnableWindow(self.host as _, 1);
                return Ok(());
            }
            let mut client: RECT = std::mem::zeroed();
            if GetClientRect(self.owner as _, &mut client) == 0 {
                return Err(error());
            }
            let width = (client.right * 3 / 5).max(2).min(client.right.max(2));
            let height = (client.bottom * 3 / 5).max(2).min(client.bottom.max(2));
            let x = (client.right - width).max(0) / 2;
            let y = (client.bottom - height).max(0) / 2;
            // VLC only embeds into the supplied HWND when it is enabled; a
            // disabled surface makes it create a separate top-level window.
            windows_sys::Win32::UI::Input::KeyboardAndMouse::EnableWindow(self.host as _, 1);
            // A previous clip region would otherwise survive the first frame.
            SetWindowRgn(self.host as _, std::ptr::null_mut(), 0);
            if SetWindowPos(
                self.host as _,
                HWND_TOP,
                x,
                y,
                width,
                height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            ) == 0
            {
                return Err(error());
            }
        }
        Ok(())
    }
    pub fn hide(&self) {
        crate::video_transition::clear();
        crate::subtitles::overlay::clear();
        unsafe {
            ShowWindow(self.host as _, SW_HIDE);
        }
    }

    /// Put keyboard focus on the native menu surface. VLC's video child may
    /// not take focus on its own, and the key sampler needs the app foreground
    /// with this surface enabled.
    pub fn focus(&self) {
        unsafe {
            SetForegroundWindow(self.owner as _);
            windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus(self.host as _);
        }
    }
    fn place(&self, viewport: VideoViewport) -> Result<(), AppError> {
        unsafe {
            windows_sys::Win32::UI::Input::KeyboardAndMouse::EnableWindow(
                self.host as _,
                viewport.interactive.into(),
            );
            if !viewport.visible {
                crate::video_transition::clear();
                crate::subtitles::overlay::clear();
                ShowWindow(self.host as _, SW_HIDE);
                return Ok(());
            }
            let mut client: RECT = std::mem::zeroed();
            if GetClientRect(self.owner as _, &mut client) == 0 {
                return Err(error());
            }
            let x = viewport.x.clamp(0, client.right.max(0));
            let y = viewport.y.clamp(0, client.bottom.max(0));
            let width = viewport.width.clamp(0, (client.right - x).max(0));
            let height = viewport.height.clamp(0, (client.bottom - y).max(0));
            if width == 0 || height == 0 {
                ShowWindow(self.host as _, SW_HIDE);
            } else if SetWindowPos(
                self.host as _,
                HWND_TOP,
                x,
                y,
                width,
                height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            ) == 0
            {
                return Err(error());
            }
            if width > 0 && height > 0 {
                // Clip the video around floating controls without resizing its canvas.
                // Successful SetWindowRgn transfers the region's ownership to Windows.
                let top = viewport.clip_top.clamp(0, height);
                let bottom = viewport.clip_bottom.clamp(0, height - top);
                let region = CreateRectRgn(0, top, width, height - bottom);
                if region.is_null() {
                    return Err(error());
                }
                if SetWindowRgn(self.host as _, region, 1) == 0 {
                    DeleteObject(region);
                    return Err(error());
                }
                crate::video_transition::align(*self);
                crate::subtitles::overlay::layout(self.host, width, top, height - bottom);
            }
        }
        Ok(())
    }
}
pub fn hide(window: &tauri::WebviewWindow) -> Result<(), AppError> {
    let surface = *window.state::<VideoSurface>();
    let (send, receive) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            surface.hide();
            let _ = send.send(());
        })
        .map_err(|_| error())?;
    receive
        .recv_timeout(std::time::Duration::from_secs(2))
        .map_err(|_| error())
}

pub fn prepare(window: &tauri::WebviewWindow) -> Result<(), AppError> {
    let surface = *window.state::<VideoSurface>();
    let (send, receive) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = send.send(surface.prepare());
        })
        .map_err(|_| error())?;
    receive
        .recv_timeout(std::time::Duration::from_secs(2))
        .map_err(|_| error())?
}

fn error() -> AppError {
    AppError::new("player", "无法更新内置播放区域。")
}

#[tauri::command]
pub fn playback_focus_video(window: tauri::WebviewWindow) -> Result<(), AppError> {
    let surface = *window.state::<VideoSurface>();
    let (send, receive) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            surface.focus();
            let _ = send.send(());
        })
        .map_err(|_| error())?;
    receive
        .recv_timeout(std::time::Duration::from_secs(1))
        .map_err(|_| error())
}

#[tauri::command]
pub async fn playback_viewport(
    window: tauri::WebviewWindow,
    viewport: VideoViewport,
) -> Result<(), AppError> {
    let surface = *window.state::<VideoSurface>();
    let (send, receive) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let _ = send.send(surface.place(viewport));
        })
        .map_err(|_| error())?;
    receive.await.map_err(|_| error())?
}

#[tauri::command]
pub fn playback_fullscreen(window: tauri::WebviewWindow, fullscreen: bool) -> Result<(), AppError> {
    let main = window.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(change_fullscreen(&main, fullscreen));
        })
        .map_err(|_| error())?;
    rx.recv().map_err(|_| error())?
}

fn change_fullscreen(window: &tauri::WebviewWindow, fullscreen: bool) -> Result<(), AppError> {
    if window.is_fullscreen().map_err(|_| error())? == fullscreen {
        return Ok(());
    }
    let hwnd = windows::Win32::Foundation::HWND(window.state::<VideoSurface>().owner as _);
    crate::fullscreen_frame::set(hwnd, fullscreen).map_err(|_| error())?;
    if window.set_fullscreen(fullscreen).is_err() {
        let _ = crate::fullscreen_frame::set(hwnd, !fullscreen);
        return Err(error());
    }
    if let Ok(size) = window.inner_size() {
        crate::logging::write(
            "info",
            "playback",
            &format!(
                "fullscreen={fullscreen} client={}x{}",
                size.width, size.height
            ),
            None,
        );
    }
    Ok(())
}

/// Native video occupies its own child HWND, so DOM mousemove is insufficient.
/// Read only while the fullscreen player is active; never synthesize input.
#[tauri::command]
pub fn playback_pointer(window: tauri::WebviewWindow) -> Option<(i32, i32)> {
    let surface = window.state::<VideoSurface>();
    unsafe {
        if GetForegroundWindow() != surface.owner as _ {
            return None;
        }
        let mut point: POINT = std::mem::zeroed();
        let mut rect: RECT = std::mem::zeroed();
        if GetCursorPos(&mut point) == 0
            || ScreenToClient(surface.owner as _, &mut point) == 0
            || GetClientRect(surface.owner as _, &mut rect) == 0
        {
            return None;
        }
        (point.x >= 0 && point.y >= 0 && point.x < rect.right && point.y < rect.bottom)
            .then_some((point.x, point.y))
    }
}
