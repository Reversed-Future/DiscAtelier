//! Windows taskbar thumbnail toolbar and optional CD cover thumbnail.
mod continuity;
use self::continuity::Display;
use std::time::{Duration, Instant};
use crate::system_media::Metadata;
use discatelier_contracts::PlaybackSnapshot;
use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use tauri::{Emitter, Manager};
use windows::{
    core::{GUID, PCWSTR},
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM},
        Graphics::{Dwm::*, Gdi::*},
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
            LibraryLoader::GetModuleHandleW,
        },
        UI::Shell::{
            DefSubclassProc, ExtractIconW, ITaskbarList4, RemoveWindowSubclass, SetWindowSubclass, STPF_USEAPPPEEKALWAYS,
            THB_FLAGS, THB_ICON, THB_TOOLTIP,
            THBF_DISABLED, THBF_ENABLED, THBF_HIDDEN, THBN_CLICKED, THUMBBUTTON,
        },
        UI::WindowsAndMessaging::{
            CreateWindowExW, DefWindowProcW, DestroyIcon, DestroyWindow, HICON, ICON_BIG, ICON_SMALL,
            PostMessageW, RegisterClassW, RegisterWindowMessageW, SendMessageW, SetForegroundWindow, SetWindowTextW, ShowWindow, SC_CLOSE,
            IsWindowVisible, KillTimer, SetTimer, WM_TIMER, SW_HIDE, SW_RESTORE, WM_ACTIVATE, WM_CLOSE, WM_COMMAND,
            WM_DWMSENDICONICTHUMBNAIL, WM_SETICON, WM_SYSCOMMAND, WNDCLASSW,
            WS_EX_TOOLWINDOW, WS_POPUP,
        },
    },
};

const BUTTON_PREVIOUS: u32 = 1;
const BUTTON_TOGGLE: u32 = 2;
const BUTTON_NEXT: u32 = 3;
const BUTTON_REPEAT: u32 = 4;
const TASKBAR_CLSID: GUID = GUID::from_u128(0x56FDF344_FD6D_11D0_958A_006097C9A090);
const COVER_SIZE: u32 = 200;
const HELPER_CLASS: windows::core::PCWSTR = windows::core::w!("DiscAtelierTaskbarThumb");

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskbarCommand {
    session_id: String,
    action: &'static str,
}

struct Taskbar {
    main: HWND,
    hwnd: HWND,
    list: ITaskbarList4,
    icons: crate::taskbar_icons::Icons,
    buttons: [THUMBBUTTON; 4],
    cover: Option<image::RgbaImage>,
    title: String,
    display: Display,
    retry_at: Option<Instant>,
    failures: u32,
    session_id: String,
    app: tauri::AppHandle,
    app_icon: Option<HICON>,
    registered: bool,
    main_buttons_added: bool,
    helper_buttons_added: bool,
}
// The HWND and GDI handles are only touched on the Tauri main thread.
struct SendTaskbar(Option<Taskbar>);
unsafe impl Send for SendTaskbar {}

static TASKBAR: OnceLock<Mutex<SendTaskbar>> = OnceLock::new();
const RESTORE: usize = 1;
const END_WAIT: usize = 2;
static BUTTON_CREATED: OnceLock<u32> = OnceLock::new();
static SHELL_RECREATED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static COVER_ID: OnceLock<Mutex<String>> = OnceLock::new();

fn taskbar() -> &'static Mutex<SendTaskbar> {
    TASKBAR.get_or_init(|| Mutex::new(SendTaskbar(None)))
}
fn cover_id() -> &'static Mutex<String> {
    COVER_ID.get_or_init(|| Mutex::new(String::new()))
}

fn tip(value: &str) -> [u16; 260] {
    let mut result = [0u16; 260];
    for (index, value) in value.encode_utf16().take(259).enumerate() {
        result[index] = value;
    }
    result
}

fn button(id: u32, icon: HICON, label: &str) -> THUMBBUTTON {
    THUMBBUTTON {
        dwMask: THB_ICON | THB_FLAGS | THB_TOOLTIP,
        iId: id,
        iBitmap: 0,
        hIcon: icon,
        szTip: tip(label),
        dwFlags: THBF_HIDDEN | THBF_DISABLED,
    }
}

fn set_button(button: &mut THUMBBUTTON, icon: HICON, enabled: bool) {
    button.hIcon = icon;
    button.dwMask = THB_ICON | THB_FLAGS | THB_TOOLTIP;
    button.dwFlags = if enabled {
        THBF_ENABLED
    } else {
        THBF_DISABLED
    };
}

fn cover_image(bytes: &[u8]) -> Option<image::RgbaImage> {
    Some(image::load_from_memory(bytes).ok()?.resize_to_fill(COVER_SIZE, COVER_SIZE, image::imageops::FilterType::Lanczos3).to_rgba8())
}

fn cover_bitmap(image: &image::RgbaImage, width: u32, height: u32) -> Option<HBITMAP> {
    let side = width.min(height).clamp(32, 1024);
    let image = image::imageops::resize(image, side, side, image::imageops::FilterType::Lanczos3);
    let mut info = BITMAPINFO::default();
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: side as i32,
        biHeight: -(side as i32),
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        ..Default::default()
    };
    let mut bits = std::ptr::null_mut();
    let bitmap = unsafe { CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()? };
    if bits.is_null() {
        let _ = unsafe { DeleteObject(bitmap.into()) };
        return None;
    }
    let target = unsafe { std::slice::from_raw_parts_mut(bits as *mut u8, (side * side * 4) as usize) };
    for (source, target) in image.pixels().zip(target.chunks_exact_mut(4)) {
        let [r, g, b, a] = source.0;
        let alpha = a as u32;
        target[0] = ((b as u32 * alpha) / 255) as u8;
        target[1] = ((g as u32 * alpha) / 255) as u8;
        target[2] = ((r as u32 * alpha) / 255) as u8;
        target[3] = a;
    }
    Some(bitmap)
}

fn load_app_icon() -> Option<HICON> {
    let path = std::env::current_exe().ok()?;
    let path = path.to_string_lossy().encode_utf16().chain(std::iter::once(0)).collect::<Vec<_>>();
    let icon = unsafe { ExtractIconW(None, PCWSTR::from_raw(path.as_ptr()), 0) };
    (!icon.0.is_null()).then_some(icon)
}

fn set_icon(main: HWND, helper: HWND, icon: HICON) {
    unsafe {
        let _ = SendMessageW(main, WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(LPARAM(icon.0 as isize)));
        let _ = SendMessageW(main, WM_SETICON, Some(WPARAM(ICON_SMALL as usize)), Some(LPARAM(icon.0 as isize)));
        let _ = SendMessageW(helper, WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(LPARAM(icon.0 as isize)));
        let _ = SendMessageW(helper, WM_SETICON, Some(WPARAM(ICON_SMALL as usize)), Some(LPARAM(icon.0 as isize)));
    }
}

fn sync_buttons(list: &ITaskbarList4, hwnd: HWND, buttons: &[THUMBBUTTON], added: &mut bool) -> windows::core::Result<()> {
    unsafe {
        if *added && list.ThumbBarUpdateButtons(hwnd, buttons).is_ok() {
            return Ok(());
        }
        // The shell can discard a toolbar when the taskbar button is recreated.
        let result = list.ThumbBarAddButtons(hwnd, buttons).or_else(|_| list.ThumbBarUpdateButtons(hwnd, buttons));
        *added = result.is_ok();
        result
    }
}

fn create_list() -> windows::core::Result<ITaskbarList4> {
    unsafe {
        let list: ITaskbarList4 = CoCreateInstance(&TASKBAR_CLSID, None, CLSCTX_INPROC_SERVER)?;
        list.HrInit()?;
        Ok(list)
    }
}

fn schedule(hwnd: HWND, id: usize, delay: Duration) {
    if unsafe { SetTimer(Some(hwnd), id, delay.as_millis().max(1) as u32, None) } == 0 {
        crate::logging::write("warn", "taskbar", "任务栏刷新定时器创建失败", None);
    }
}

impl Taskbar {
    fn detach_cover_tab(&mut self) {
        if self.registered {
            // Unregister directly. Hiding first can flash an empty toolbar during a rebind.
            if let Err(error) = unsafe { self.list.UnregisterTab(self.hwnd) } {
                crate::logging::write("warn", "taskbar", "注销封面标签失败", Some(&error.to_string()));
            }
            self.registered = false;
            self.helper_buttons_added = false;
        }
    }

    fn hide_buttons_on(&self, host: HWND, added: bool) -> Result<(), String> {
        if !added {
            return Ok(());
        }
        let mut hidden = self.buttons.clone();
        for button in &mut hidden {
            button.dwMask = THB_FLAGS;
            button.dwFlags = THBF_HIDDEN;
        }
        unsafe { self.list.ThumbBarUpdateButtons(host, &hidden) }.map_err(|e| format!("hide toolbar: {e}"))
    }

    fn update(&mut self, snapshot: Option<&PlaybackSnapshot>, metadata: &Metadata, cover: Option<(String, Option<Vec<u8>>)>) {
        self.display.observe(snapshot.map(|s| &s.phase), metadata.playback_busy, Instant::now());
        if self.display == Display::Active {
            self.session_id.clone_from(&metadata.session_id);
            self.title.clone_from(&metadata.title);
            if let Some((id, bytes)) = cover {
                self.cover = bytes.as_deref().and_then(cover_image);
                if let Ok(mut current) = cover_id().lock() {
                    *current = id;
                }
            }
            let paused = snapshot.is_some_and(|value| value.paused);
            set_button(&mut self.buttons[0], self.icons.previous, metadata.previous);
            set_button(&mut self.buttons[1], if paused { self.icons.play } else { self.icons.pause }, true);
            set_button(&mut self.buttons[2], self.icons.next, metadata.next);
            use crate::system_media::RepeatMode;
            let (icon, label) = match metadata.repeat {
                Some(RepeatMode::Once) => (self.icons.once, "列表播放 · 播完即停"),
                Some(RepeatMode::One) => (self.icons.repeat_one, "单曲循环"),
                _ => (self.icons.repeat, "列表循环"),
            };
            set_button(&mut self.buttons[3], icon, metadata.repeat.is_some());
            self.buttons[3].szTip = tip(label);
            self.buttons[1].szTip = tip(if paused { "播放" } else { "暂停" });
        } else {
            self.session_id.clear();
            // Keep the old artwork and button positions, but never dispatch to the old track.
            for button in &mut self.buttons {
                button.dwFlags = THBF_DISABLED;
            }
        }
        self.refresh();
    }

    fn refresh(&mut self) {
        let now = Instant::now();
        if let Some(delay) = self.display.expire(now) {
            schedule(self.hwnd, END_WAIT, delay);
        } else {
            let _ = unsafe { KillTimer(Some(self.hwnd), END_WAIT) };
        }
        if self.display == Display::Hidden {
            self.title.clear();
            self.cover = None;
            if let Ok(mut current) = cover_id().lock() {
                current.clear();
            }
        }
        if SHELL_RECREATED.swap(false, std::sync::atomic::Ordering::Relaxed) {
            self.rebind();
            self.retry_at = None;
            self.failures = 0;
        }
        if !unsafe { IsWindowVisible(self.main) }.as_bool() {
            return;
        }
        let retry_due = self.retry_at.is_none_or(|deadline| now >= deadline);
        if let Some(delay) = self.retry_at.and_then(|deadline| deadline.checked_duration_since(now)) {
            schedule(self.hwnd, RESTORE, delay);
        }
        let title = if self.title.is_empty() { "DiscAtelier" } else { self.title.as_str() };
        let tooltip = tip(title);
        let title = title.encode_utf16().chain(std::iter::once(0)).collect::<Vec<_>>();
        unsafe { let _ = SetWindowTextW(self.hwnd, PCWSTR::from_raw(title.as_ptr())); }
        let result = if self.display == Display::Hidden {
            self.detach_cover_tab();
            self.hide_buttons_on(self.main, self.main_buttons_added)
        } else {
            let main = sync_buttons(&self.list, self.main, &self.buttons, &mut self.main_buttons_added)
                .map_err(|e| format!("main toolbar: {e}"));
            if main.is_ok() {
                let _ = unsafe { self.list.SetThumbnailTooltip(self.main, PCWSTR::from_raw(tooltip.as_ptr())) };
            }
            // Always update the main thumbnail, even when the cover tab is backing off.
            let helper = if self.cover.is_none() {
                self.detach_cover_tab();
                Ok(())
            } else if self.registered || retry_due {
                self.sync_cover_tab(&tooltip).inspect_err(|_| self.detach_cover_tab())
            } else {
                return;
            };
            main.and(helper)
        };
        self.record_sync(result, now, retry_due);
        self.invalidate_cover();
    }

    fn rebind(&mut self) {
        // On tray return Explorer may still own the old tab. Release it before
        // resetting our flags, otherwise RegisterTab repeatedly returns E_FAIL.
        self.detach_cover_tab();
        self.main_buttons_added = false;
        match create_list() {
            Ok(list) => self.list = list,
            Err(error) => crate::logging::write("warn", "taskbar", "任务栏接口重建失败", Some(&error.to_string())),
        }
    }

    fn record_sync(&mut self, result: Result<(), String>, now: Instant, retry_due: bool) {
        if let Err(detail) = result {
            if retry_due {
                if self.failures % 12 == 0 {
                    crate::logging::write("warn", "taskbar", "任务栏按钮同步失败，将重试", Some(&detail));
                }
                // A disconnected COM interface won't recover just by repeating calls.
                if self.failures % 12 == 2 && !self.registered && !self.main_buttons_added {
                    self.rebind();
                }
                let delay = Duration::from_millis((200u64 << self.failures.min(5)).min(5000));
                self.failures = self.failures.saturating_add(1);
                self.retry_at = Some(now + delay);
                schedule(self.hwnd, RESTORE, delay);
            }
        } else if self.retry_at.take().is_some() {
            self.failures = 0;
            crate::logging::write("info", "taskbar", "任务栏按钮同步已恢复", None);
        }
    }

    fn invalidate_cover(&self) {
        unsafe {
            let has_cover = i32::from(self.cover.is_some());
            for attribute in [DWMWA_FORCE_ICONIC_REPRESENTATION, DWMWA_HAS_ICONIC_BITMAP] {
                let _ = DwmSetWindowAttribute(
                    self.hwnd,
                    attribute,
                    &has_cover as *const _ as *const std::ffi::c_void,
                    std::mem::size_of::<i32>() as u32,
                );
            }
            let _ = DwmInvalidateIconicBitmaps(self.hwnd);
        }
    }

    fn sync_cover_tab(&mut self, tooltip: &[u16]) -> Result<(), String> {
        unsafe {
            if !self.registered {
                if let Err(error) = self.list.RegisterTab(self.hwnd, self.main) {
                    // Repair a stale registration of our own helper left by an interrupted detach.
                    if self.list.UnregisterTab(self.hwnd).is_err() {
                        return Err(format!("RegisterTab: {error}"));
                    }
                    self.list.RegisterTab(self.hwnd, self.main).map_err(|e| format!("RegisterTab retry: {e}"))?;
                }
                self.registered = true;
                self.list.SetTabProperties(self.hwnd, STPF_USEAPPPEEKALWAYS).map_err(|e| format!("SetTabProperties: {e}"))?;
                self.list.SetTabOrder(self.hwnd, HWND::default()).map_err(|e| format!("SetTabOrder: {e}"))?;
                self.list.SetTabActive(self.hwnd, self.main, 0).map_err(|e| format!("SetTabActive: {e}"))?;
            }
            sync_buttons(&self.list, self.hwnd, &self.buttons, &mut self.helper_buttons_added)
                .map_err(|e| format!("cover toolbar: {e}"))?;
            let _ = self.list.SetThumbnailTooltip(self.hwnd, PCWSTR::from_raw(tooltip.as_ptr()));
        }
        Ok(())
    }

    fn draw_cover(&self, width: u32, height: u32) {
        let Some(image) = self.cover.as_ref() else { return };
        let Some(bitmap) = cover_bitmap(image, width, height) else { return };
        let _ = unsafe { DwmSetIconicThumbnail(self.hwnd, bitmap, 0) };
        let _ = unsafe { DeleteObject(bitmap.into()) };
    }

}

impl Drop for Taskbar {
    fn drop(&mut self) {
        unsafe {
            let _ = RemoveWindowSubclass(self.main, Some(main_proc), 1);
            if self.registered {
                let _ = self.list.UnregisterTab(self.hwnd);
            }
            let _ = DestroyWindow(self.hwnd);
            if let Some(icon) = self.app_icon.take() {
                let _ = DestroyIcon(icon);
            }
        }
        self.icons.destroy();
    }
}

fn emit_taskbar_command(wparam: WPARAM) -> bool {
    let id = (wparam.0 & 0xffff) as u32;
    let action = match id {
        BUTTON_PREVIOUS => "previous",
        BUTTON_TOGGLE => "toggle",
        BUTTON_NEXT => "next",
        BUTTON_REPEAT => "repeat",
        _ => return false,
    };
    if let Ok(current) = taskbar().try_lock() {
        if let Some(taskbar) = current.0.as_ref() {
            if !taskbar.session_id.is_empty() {
                let _ = taskbar.app.emit_to(
                    "main",
                    "taskbar-command",
                    TaskbarCommand {
                        session_id: taskbar.session_id.clone(),
                        action,
                    },
                );
            }
        }
    }
    true
}

unsafe extern "system" fn main_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    helper: usize,
) -> LRESULT {
    if Some(&message) == BUTTON_CREATED.get() {
        SHELL_RECREATED.store(true, std::sync::atomic::Ordering::Relaxed);
        // Defer COM work outside Explorer's synchronous window callback.
        schedule(HWND(helper as *mut _), RESTORE, Duration::from_millis(1));
    }
    if message == WM_COMMAND
        && ((wparam.0 >> 16) as u32) == THBN_CLICKED
        && emit_taskbar_command(wparam)
    {
        return LRESULT(0);
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}

unsafe extern "system" fn helper_proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if message == WM_TIMER && matches!(wparam.0, RESTORE | END_WAIT) {
        if let Ok(mut current) = taskbar().try_lock() {
            let _ = KillTimer(Some(hwnd), wparam.0);
            if let Some(toolbar) = current.0.as_mut().filter(|t| t.hwnd == hwnd) {
                toolbar.refresh();
            }
        }
        return LRESULT(0);
    }
    if message == WM_ACTIVATE && (wparam.0 & 0xffff) != 0 {
        if let Ok(current) = taskbar().try_lock() {
            if let Some(taskbar) = current.0.as_ref() {
                let _ = ShowWindow(taskbar.main, SW_RESTORE);
                let _ = SetForegroundWindow(taskbar.main);
                return LRESULT(0);
            }
        }
    }
    if message == WM_CLOSE || (message == WM_SYSCOMMAND && (wparam.0 & 0xfff0) as u32 == SC_CLOSE) {
        if let Ok(current) = taskbar().try_lock() {
            if let Some(taskbar) = current.0.as_ref() {
                let _ = PostMessageW(Some(taskbar.main), WM_CLOSE, WPARAM(0), LPARAM(0));
                return LRESULT(0);
            }
        }
    }
    if message == WM_COMMAND && ((wparam.0 >> 16) as u32) == THBN_CLICKED {
        emit_taskbar_command(wparam);
        return LRESULT(0);
    }
    if message == WM_DWMSENDICONICTHUMBNAIL {
        let width = ((lparam.0 as usize >> 16) & 0xffff) as u32;
        let height = ((lparam.0 as usize) & 0xffff) as u32;
        if let Ok(current) = taskbar().try_lock() {
            if let Some(taskbar) = current.0.as_ref() {
                taskbar.draw_cover(width, height);
            }
        }
        return LRESULT(0);
    }
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

pub fn setup(app: &tauri::AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or_else(|| "主窗口不可用。".to_string())?;
    let hwnd = HWND(window.hwnd().map_err(|error| error.to_string())?.0);
    static COM: OnceLock<()> = OnceLock::new();
    COM.get_or_init(|| { let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }; });
    let list = create_list().map_err(|e| e.to_string())?;
    let created = unsafe { RegisterWindowMessageW(windows::core::w!("TaskbarButtonCreated")) };
    if created == 0 { return Err("无法注册任务栏重建通知。".into()); }
    let _ = BUTTON_CREATED.set(created);
    let instance = unsafe { GetModuleHandleW(None).map_err(|error| error.to_string())? };
    static CLASS: OnceLock<u16> = OnceLock::new();
    let helper = unsafe {
        let class = WNDCLASSW {
            lpfnWndProc: Some(helper_proc),
            hInstance: HINSTANCE(instance.0),
            lpszClassName: HELPER_CLASS,
            ..Default::default()
        };
        if CLASS.get().is_none() {
            let atom = RegisterClassW(&class);
            if atom == 0 { return Err("无法注册任务栏辅助窗口。".into()); }
            let _ = CLASS.set(atom);
        }
        let helper = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            HELPER_CLASS,
            windows::core::w!("DiscAtelier"),
            WS_POPUP,
            0, 0, 320, 240,
            None,
            None,
            Some(HINSTANCE(instance.0)),
            None,
        ).map_err(|error| error.to_string())?;
        if helper.0.is_null() {
            return Err("无法创建任务栏辅助窗口。".into());
        }
        let _ = ShowWindow(helper, SW_HIDE);
        helper
    };
    let icons = crate::taskbar_icons::Icons::create().map_err(|error| {
        unsafe { let _ = DestroyWindow(helper); }
        error.to_string()
    })?;
    let app_icon = load_app_icon();
    if let Some(icon) = app_icon {
        set_icon(hwnd, helper, icon);
    }
    let buttons = [
        button(BUTTON_PREVIOUS, icons.previous, "上一首"),
        button(BUTTON_TOGGLE, icons.play, "播放"),
        button(BUTTON_NEXT, icons.next, "下一首"),
        button(BUTTON_REPEAT, icons.repeat, "列表循环"),
    ];
    let toolbar = Taskbar {
        main: hwnd,
        hwnd: helper,
        list,
        icons,
        buttons,
        cover: None,
        title: String::new(),
        display: Display::Hidden,
        failures: 0,
        retry_at: None,
        session_id: String::new(),
        app: app.clone(),
        app_icon,
        registered: false,
        main_buttons_added: false,
        helper_buttons_added: false,
    };
    if !unsafe { SetWindowSubclass(hwnd, Some(main_proc), 1, helper.0 as usize) }.as_bool() {
        return Err("无法挂接主窗口任务栏按钮。".into());
    }
    taskbar().lock().map_err(|_| "任务栏状态不可用。".to_string())?.0 = Some(toolbar);
    Ok(())
}

pub fn update(app: &tauri::AppHandle, snapshot: Option<&PlaybackSnapshot>, metadata: &Metadata, cover: Option<(String, Option<Vec<u8>>)>) {
    if taskbar().lock().is_ok_and(|current| current.0.is_none()) {
        // Startup may race Explorer. Retry from media sync on the UI thread.
        thread_local! { static RETRY: std::cell::Cell<Option<Instant>> = const { std::cell::Cell::new(None) }; }
        if RETRY.get().is_some_and(|deadline| Instant::now() < deadline) { return; }
        if let Err(error) = setup(app) {
            RETRY.set(Some(Instant::now() + Duration::from_secs(5)));
            crate::logging::write("warn", "taskbar", "任务栏初始化重试失败", Some(&error));
            return;
        }
        crate::logging::write("info", "taskbar", "任务栏控制已重新初始化", None);
    }
    if let Ok(mut current) = taskbar().lock() {
        if let Some(taskbar) = current.0.as_mut() {
            taskbar.update(snapshot, metadata, cover);
        }
    }
}

pub fn cover_needed(id: &str) -> bool {
    cover_id().lock().map(|current| current.as_str() != id).unwrap_or(true)
}

pub fn shutdown() {
    if let Ok(mut current) = taskbar().lock() {
        current.0.take();
    }
}
