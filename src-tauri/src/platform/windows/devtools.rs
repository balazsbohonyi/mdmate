//! Finds and closes the developer tools window. WebView2 opens it and offers no way to close it
//! or to ask whether it is open, so it is looked for among the top-level windows: the browser
//! process of our own web view owns it. Another program's developer tools belong to another
//! process.

// This module calls Win32 to list windows, read their names and close one.
#![allow(
    unsafe_code,
    reason = "Win32 calls to find and close the developer tools window"
)]

use std::sync::atomic::{AtomicU32, Ordering};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    PostMessageW, WM_CLOSE,
};
use windows_core::BOOL;

/// The browser process of our web view, or 0 while it is not known.
static BROWSER: AtomicU32 = AtomicU32::new(0);

/// The window class of every window Chromium draws itself.
const CHROMIUM_CLASS: &str = "Chrome_WidgetWin_1";

/// What is known of one top-level window.
#[derive(Debug)]
struct Seen<'a> {
    process: u32,
    class: &'a str,
    title: &'a str,
    visible: bool,
}

/// Whether this window is the developer tools of the web view whose browser process is `browser`.
/// The window is titled `DevTools` while it loads and `DevTools - <address>` after.
fn is_devtools_window(seen: &Seen<'_>, browser: u32) -> bool {
    browser != 0
        && seen.process == browser
        && seen.visible
        && seen.class == CHROMIUM_CLASS
        && (seen.title == "DevTools" || seen.title.starts_with("DevTools - "))
}

/// Reads the browser process of this web view and keeps it.
pub(super) fn remember(window: &tauri::WebviewWindow) {
    let asked = window.with_webview(|webview| {
        let mut process = 0_u32;
        // SAFETY: the closure runs on the thread that owns the web view, as `with_webview`
        // promises, and the controller it hands over stays valid for the whole call.
        // `BrowserProcessId` writes one `u32` to a local that outlives it, and is checked.
        let result = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|view| view.BrowserProcessId(&raw mut process))
        };
        match result {
            Ok(()) => BROWSER.store(process, Ordering::Relaxed),
            Err(error) => eprintln!("Could not read the web view's process: {error}"),
        }
    });
    if let Err(error) = asked {
        eprintln!("Could not reach the web view: {error}");
    }
}

/// Whether the window is open.
pub(super) fn shown() -> bool {
    !windows_of(BROWSER.load(Ordering::Relaxed)).is_empty()
}

/// Asks the window to close, as its own button does. It is gone a moment later.
pub(super) fn close() {
    for window in windows_of(BROWSER.load(Ordering::Relaxed)) {
        // SAFETY: posting a message passes two plain numbers. A window that has gone since it was
        // listed makes the call fail, which is checked.
        let posted = unsafe { PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)) };
        if let Err(error) = posted {
            eprintln!("Could not close the developer tools: {error}");
        }
    }
}

/// What one pass over the top-level windows collects.
struct Search {
    browser: u32,
    found: Vec<HWND>,
}

fn windows_of(browser: u32) -> Vec<HWND> {
    let mut search = Search {
        browser,
        found: Vec::new(),
    };
    if browser != 0 {
        // SAFETY: `collect` is called only during this call, on this thread, with the pointer to
        // `search` given here, which outlives it and is not touched meanwhile.
        let listed = unsafe {
            EnumWindows(
                Some(collect),
                LPARAM((&raw mut search).addr().cast_signed()),
            )
        };
        if let Err(error) = listed {
            eprintln!("Could not list the windows: {error}");
        }
    }
    search.found
}

/// The `EnumWindows` callback: keeps the window if it is the developer tools. True goes on.
unsafe extern "system" fn collect(window: HWND, data: LPARAM) -> BOOL {
    // SAFETY: `data` is the address of the `Search` that `windows_of` holds for the whole pass,
    // and nothing else reads or writes it while the pass runs.
    let search =
        unsafe { &mut *std::ptr::with_exposed_provenance_mut::<Search>(data.0.cast_unsigned()) };
    let mut process = 0_u32;
    let mut class = [0_u16; 64];
    let mut title = [0_u16; 64];
    // SAFETY: every call reads from the window the system just handed over and writes only to the
    // local buffers, whose lengths go with them. A window that has gone gives zeros.
    let (visible, class_length, title_length) = unsafe {
        GetWindowThreadProcessId(window, Some(&raw mut process));
        (
            IsWindowVisible(window).as_bool(),
            GetClassNameW(window, &mut class),
            GetWindowTextW(window, &mut title),
        )
    };
    let text = |buffer: &[u16], length: i32| {
        String::from_utf16_lossy(&buffer[..usize::try_from(length).unwrap_or(0).min(buffer.len())])
    };
    let seen = Seen {
        process,
        class: &text(&class, class_length),
        title: &text(&title, title_length),
        visible,
    };
    if is_devtools_window(&seen, search.browser) {
        search.found.push(window);
    }
    BOOL::from(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    const OURS: u32 = 4100;

    fn tools() -> Seen<'static> {
        Seen {
            process: OURS,
            class: CHROMIUM_CLASS,
            title: "DevTools - localhost:1420/",
            visible: true,
        }
    }

    #[test]
    fn devtools_of_our_browser_process_are_found_loading_and_loaded() {
        assert!(is_devtools_window(&tools(), OURS));
        let loading = Seen {
            title: "DevTools",
            ..tools()
        };
        assert!(is_devtools_window(&loading, OURS));
    }

    #[test]
    fn devtools_of_another_process_are_left_alone() {
        let other = Seen {
            process: OURS + 1,
            ..tools()
        };
        assert!(!is_devtools_window(&other, OURS));
        // Nor is anything picked while our own process is not known.
        let unknown = Seen {
            process: 0,
            ..tools()
        };
        assert!(!is_devtools_window(&unknown, 0));
    }

    #[test]
    fn devtools_are_told_from_the_other_windows_of_the_same_process() {
        for title in ["", "mdmate", "DevToolsX", "My DevTools - notes"] {
            let seen = Seen { title, ..tools() };
            assert!(!is_devtools_window(&seen, OURS), "{title:?}");
        }
        let class = Seen {
            class: "Chrome_WidgetWin_0",
            ..tools()
        };
        assert!(!is_devtools_window(&class, OURS));
        let hidden = Seen {
            visible: false,
            ..tools()
        };
        assert!(!is_devtools_window(&hidden, OURS));
    }
}
