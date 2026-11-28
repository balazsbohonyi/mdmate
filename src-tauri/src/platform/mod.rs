//! All OS-specific code. Everything outside this module stays portable.

use std::path::{Path, PathBuf};
use std::sync::Arc;

pub(crate) mod bin;
pub(crate) mod fonts;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
pub(crate) mod purge;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "linux")]
use linux::Native;
#[cfg(target_os = "macos")]
use macos::Native;
#[cfg(target_os = "windows")]
use windows::Native;

/// What the app needs from the OS.
pub(crate) trait Platform {
    /// The OS name.
    fn name(&self) -> &'static str;

    /// Whether the file system treats `A.md` and `a.md` as one file. Two spellings of a path must
    /// then count as the same document.
    fn paths_ignore_case(&self) -> bool;

    /// Whether a read failed only because another program has the file locked for a moment, as
    /// Windows reports while a file is being replaced. Such a read is worth trying again shortly.
    fn file_is_busy(&self, error: &std::io::Error) -> bool;

    /// Plain words for an OS error code that `std::io::ErrorKind` has no name for, or None to let
    /// the caller word it by kind. The words follow "Could not save a.md:", so they start in lower
    /// case and have no full stop.
    fn os_error_words(&self, _error: &std::io::Error) -> Option<&'static str> {
        None
    }

    /// The family names of the installed fonts, each once and sorted, for the font fields in
    /// Settings. Where the OS has no font folders to read, it says so and the page offers no list.
    fn font_families(&self) -> std::io::Result<Vec<String>> {
        Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "listing the installed fonts is not available on this system",
        ))
    }

    /// Keeps a program the app starts from opening a console window of its own (Windows gives a
    /// console program started by a window app one, which flashes). Elsewhere there is nothing to do.
    fn hide_console(&self, _command: &mut std::process::Command) {}

    /// Where git is usually installed, in the order to look, for when it is not on the PATH.
    fn standard_git_paths(&self) -> Vec<PathBuf> {
        Vec::new()
    }

    /// The file extensions (no dot) of programs the system runs, for the filter of the dialog that
    /// picks one. Empty where a program has no extension to go by.
    fn program_extensions(&self) -> &'static [&'static str] {
        &[]
    }

    /// Hands a URL or a file path to the app the OS uses for it. Only the link guard calls this,
    /// with a target it approved (`links::guard::Approved`); nothing else may.
    fn open_external(&self, target: &str) -> std::io::Result<()>;

    /// Moves a file or a folder to the Recycle Bin (the Trash). It never deletes for good: where
    /// the OS has no bin for the item, it fails and the item stays. Where the system can still
    /// destroy an item on the way (a Yes to Windows' own question), it fails and says so.
    fn move_to_trash(&self, path: &Path) -> std::io::Result<()>;

    /// What the bin of the volume that holds `path` takes. Unknown where the system refuses by
    /// itself what its bin cannot take.
    fn bin_room(&self, _path: &Path) -> bin::BinRoom {
        bin::BinRoom::Unknown
    }

    /// Moves the paths to the bin as one operation, telling `watcher` as it goes, and returns when
    /// it is over. Only [`bin::run`] calls it, with paths it checked; `owner` is the window a
    /// question of the system belongs to. This one moves them one at a time through
    /// [`Platform::move_to_trash`], so a platform that builds that on [`bin::one`] overrides it.
    fn recycle(
        &self,
        paths: &[PathBuf],
        _owner: Option<isize>,
        watcher: Arc<dyn bin::BinWatcher>,
    ) -> std::io::Result<()> {
        for (at, path) in paths.iter().enumerate() {
            if !watcher.moving(Some(at), path, bin::Route::ToBin) {
                return Err(std::io::Error::other("the delete was stopped"));
            }
            let how = match self.move_to_trash(path) {
                Ok(()) => bin::Handled::InBin,
                Err(error) => bin::Handled::Failed(crate::error::friendly_io(&error)),
            };
            watcher.handled(Some(at), path, how);
        }
        Ok(())
    }

    /// The system's handle of the app window, for [`Platform::recycle`].
    fn window_handle(&self, _window: &tauri::WebviewWindow) -> Option<isize> {
        None
    }

    /// Holds a folder in place while what is in it is removed for good, and refuses anything that
    /// is no folder, a link among them. It is let go when the answer is dropped.
    fn hold_folder(&self, path: &Path) -> std::io::Result<Box<dyn std::any::Any>> {
        if !std::fs::symlink_metadata(path)?.is_dir() {
            return Err(std::io::Error::other("it is no longer a folder"));
        }
        Ok(Box::new(()))
    }

    /// Runs `remove` for the item at `path`. Where the system refuses to remove a read-only item
    /// (Windows), the mark is taken off for it, and put back if the item stays.
    fn remove_even_read_only(
        &self,
        _path: &Path,
        remove: &dyn Fn() -> std::io::Result<()>,
    ) -> std::io::Result<()> {
        remove()
    }

    /// Shows the item in the system's file manager, selected where the OS can do that.
    fn reveal(&self, path: &Path) -> std::io::Result<()>;

    /// Opens a folder itself in the system's file manager. The caller has checked it is a folder:
    /// the same call on a file would launch the program the OS has for it.
    fn show_folder(&self, path: &Path) -> std::io::Result<()>;

    /// Starts a native drag of these files out of the window, as copies, and returns when it ends:
    /// true when they were dropped somewhere, false when it was cancelled. It blocks while the
    /// OS runs the drag, so it must be called on the thread that owns the window. The caller has
    /// checked every path. Where this OS has no such drag, it says so and nothing starts.
    fn drag_files_out(
        &self,
        _window: &tauri::WebviewWindow,
        _paths: Vec<std::path::PathBuf>,
    ) -> std::io::Result<bool> {
        Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "dragging files out of the window is not available on this system",
        ))
    }

    /// Turns off the web view's own browser shortcuts (reload, view source, zoom, find and the
    /// like), so only the app's keybindings act. Developer tools stay reachable through
    /// `open_devtools`. Where the web view has no such shortcuts, this does nothing.
    fn disable_browser_keys(&self, _window: &tauri::WebviewWindow) {}

    /// Takes note, once at start, of what finding this web view's developer tools later needs.
    fn remember_web_view(&self, _window: &tauri::WebviewWindow) {}

    /// Whether the developer tools of this web view are open, however they were opened or closed.
    fn devtools_shown(&self, window: &tauri::WebviewWindow) -> bool {
        window.is_devtools_open()
    }

    /// Closes the developer tools of this web view, and no other window.
    fn close_devtools(&self, window: &tauri::WebviewWindow) {
        window.close_devtools();
    }
}

/// The trash crate's call, for macOS and Linux. Windows has its own (`windows/shell_bin.rs`).
#[cfg(not(target_os = "windows"))]
fn trash_item(path: &Path) -> std::io::Result<()> {
    trash::delete(path)
        .map_err(|error| std::io::Error::other(crate::error::plain_text(&error.to_string())))
}

/// What a fake program does, for tests of code that starts programs.
#[cfg(test)]
pub(crate) enum FakeProgram<'a> {
    /// Ends at once with this exit code.
    Exit(i32),
    /// Waits about this many seconds, then ends well.
    Sleep { seconds: u64 },
    /// Writes the arguments it was given to this file and ends well.
    Record { to: &'a Path },
}

/// Writes a small program for this OS into `dir` and returns its path (a `.cmd` file on Windows, an
/// executable `sh` script elsewhere), for tests of code that must run a program it does not control.
#[cfg(test)]
pub(crate) fn write_fake_program(
    dir: &Path,
    name: &str,
    behaviour: &FakeProgram<'_>,
) -> std::io::Result<PathBuf> {
    #[cfg(windows)]
    {
        let body = match behaviour {
            FakeProgram::Exit(code) => format!("@echo off\r\nexit /b {code}\r\n"),
            FakeProgram::Sleep { seconds } => {
                format!("@echo off\r\nping -n {} 127.0.0.1 >nul\r\n", seconds + 1)
            }
            FakeProgram::Record { to } => {
                format!("@echo off\r\necho %* > \"{}\"\r\n", to.display())
            }
        };
        let path = dir.join(format!("{name}.cmd"));
        std::fs::write(&path, body)?;
        Ok(path)
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let body = match behaviour {
            FakeProgram::Exit(code) => format!("#!/bin/sh\nexit {code}\n"),
            FakeProgram::Sleep { seconds } => format!("#!/bin/sh\nsleep {seconds}\n"),
            FakeProgram::Record { to } => {
                format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\n", to.display())
            }
        };
        let path = dir.join(name);
        std::fs::write(&path, body)?;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))?;
        Ok(path)
    }
}

/// Holds a file open so that no other reader can open it, for tests of a copy that fails partway.
/// None where the OS has no such lock (a Unix file can always be read by its owner).
#[cfg(test)]
pub(crate) fn hold_exclusively(path: &Path) -> Option<std::fs::File> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt as _;
        std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(path)
            .ok()
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
}

/// Makes `link` a link to the folder `target` (a junction on Windows, which needs no privilege,
/// and a symbolic link elsewhere), for tests of code that must not follow links.
#[cfg(test)]
pub(crate) fn make_folder_link(target: &Path, link: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()?;
        if made.status.success() {
            Ok(())
        } else {
            Err(std::io::Error::other("mklink failed"))
        }
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(target, link)
    }
}

/// Makes `link` a symbolic link to the file `target`, for tests of code that must not follow
/// links. Windows allows it only to an administrator or with Developer Mode on.
#[cfg(test)]
pub(crate) fn make_file_link(target: &Path, link: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_file(target, link)
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(target, link)
    }
}

/// The implementation for this OS.
pub(crate) fn current() -> impl Platform {
    Native
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_platform_is_named_after_this_os() {
        let expected = if cfg!(target_os = "windows") {
            "windows"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else {
            "linux"
        };
        assert_eq!(current().name(), expected);
    }

    #[test]
    fn pick_executable_filters_by_exe_on_windows_and_by_nothing_elsewhere() {
        let expected: &[&str] = if cfg!(target_os = "windows") {
            &["exe"]
        } else {
            &[]
        };
        assert_eq!(current().program_extensions(), expected);
    }

    #[test]
    fn case_sensitivity_matches_the_default_file_system_of_this_os() {
        let expected = !cfg!(target_os = "linux");
        assert_eq!(current().paths_ignore_case(), expected);
    }
    #[test]
    fn codes_with_no_error_kind_are_named_on_windows_and_left_to_the_kind_elsewhere() {
        let words = |code| current().os_error_words(&std::io::Error::from_raw_os_error(code));
        if cfg!(target_os = "windows") {
            assert_eq!(words(32), Some("another program is using it"));
            assert_eq!(words(33), Some("another program is using it"));
            assert_eq!(words(123), Some("that name is not valid"));
            assert_eq!(words(206), Some("the path is too long"));
            // Access denied has a kind, so the caller words it, not this.
            assert_eq!(words(5), None);
        } else {
            assert_eq!(words(32), None);
        }
    }
}
