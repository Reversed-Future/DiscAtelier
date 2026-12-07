//! The undecorated Tao window can retain WS_MAXIMIZE in borderless fullscreen.
//! Its normal WM_NCCALCSIZE handler then clamps the client to rcWork, leaving
//! the taskbar strip outside WebView2. Only bypass that calculation for the
//! actual monitor-sized frame, never for a normal maximized window.
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTONULL},
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{NCCALCSIZE_PARAMS, WM_NCCALCSIZE},
    },
};

unsafe extern "system" fn fullscreen_proc(
    hwnd: HWND,
    message: u32,
    wp: WPARAM,
    lp: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    if message == WM_NCCALCSIZE && wp.0 != 0 && lp.0 != 0 {
        let rect = &(*(lp.0 as *const NCCALCSIZE_PARAMS)).rgrc[0];
        let monitor = MonitorFromRect(rect, MONITOR_DEFAULTTONULL);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(monitor, &mut info).as_bool() && *rect == info.rcMonitor {
            return LRESULT(0);
        }
    }
    DefSubclassProc(hwnd, message, wp, lp)
}

// Called on the owning thread, before Tao changes the frame in either direction.
pub fn set(hwnd: HWND, fullscreen: bool) -> Result<(), ()> {
    let ok = unsafe {
        if fullscreen {
            SetWindowSubclass(hwnd, Some(fullscreen_proc), 1, 0)
        } else {
            RemoveWindowSubclass(hwnd, Some(fullscreen_proc), 1)
        }
    };
    ok.as_bool().then_some(()).ok_or(())
}
