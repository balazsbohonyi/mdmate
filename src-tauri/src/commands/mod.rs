//! Thin Tauri handlers. Logic lives in the modules they call.

// Public to the crate, not re-exported: `generate_handler!` finds a command's helper macro by the
// path of the module that defines it.
#[cfg(feature = "perf")]
pub(crate) mod perf;

use crate::access::{self, display_path};
use crate::documents::{self, AppState};
use crate::error::AppError;
use crate::launch::{Launched, Launches};
use crate::links;
use crate::outline;
use crate::platform::{self, Platform as _};
use crate::recent::{self, RecentStore};
use crate::save_as::{self, SaveRequest, SavedAs};
use crate::search;
use crate::session::{self, CloseHook, SessionStore};
use crate::settings::font_presets::{FontPresetEntry, FontPresetStore};
use crate::settings::themes::{ThemeEntry, ThemeStore};
use crate::settings::{KeybindingsStore, SettingsStore};
use crate::window_state::{self, Geometry, WindowMemory};
use crate::workspace::ops::{self, Clash, ClashAnswer, CopyReport, Moved};
use crate::workspace::roots::{self, RootStore};
use crate::workspace::tree::{self, TreeEntry};
use crate::workspace::watch::DiskChange;
use crate::workspace::{self, DroppedItem};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;
use tauri::ipc::Channel;

/// Reports the OS name from the platform layer.
#[tauri::command]
pub(crate) fn platform_name() -> &'static str {
    platform::current().name()
}

/// Returns a file's bytes untouched. The page receives an `ArrayBuffer`, with no JSON in between.
///
/// Only a file the user opened, or one inside an open workspace folder, can be read.
#[tauri::command]
pub(crate) async fn read_file(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<tauri::ipc::Response, AppError> {
    let state = state.inner().clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        documents::read_allowed(&state, &PathBuf::from(path))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Shows the system's open dialog and returns the files the user chose. Choosing a file is what
/// lets the page open it, so the grant happens here and never on the page's say-so.
#[tauri::command]
pub(crate) async fn pick_files(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<String>, AppError> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("Open")
            .add_filter(
                "Markdown and text",
                &["md", "markdown", "mdown", "mkd", "mdx", "txt"],
            )
            .add_filter("All files", &["*"])
            .pick_files()
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
    .unwrap_or_default();
    let mut access = state.access();
    let mut paths = Vec::with_capacity(picked.len());
    for path in picked {
        paths.push(display_path(&access.grant_file(&path)?.path));
    }
    Ok(paths)
}

/// Shows the system's open dialog for a program (the Git program in Settings) and returns the path
/// the user chose, or nothing when the dialog is cancelled. Unlike `pick_files` it grants no access:
/// the path is only text for a setting, and `git.path` is checked on both sides before it is run.
#[tauri::command]
pub(crate) async fn pick_executable(
    window: tauri::WebviewWindow,
) -> Result<Option<String>, AppError> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("Choose a program");
        let extensions = platform::current().program_extensions();
        if !extensions.is_empty() {
            dialog = dialog.add_filter("Programs", extensions);
        }
        dialog.add_filter("All files", &["*"]).pick_file()
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?;
    Ok(picked.map(|path| display_path(&path)))
}

/// Opens a file and returns its document frame: header, line endings and text with a plain newline as its only break.
#[tauri::command]
pub(crate) async fn open_file(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    recent: State<'_, Arc<RecentStore>>,
    path: String,
    remember: Option<bool>,
) -> Result<tauri::ipc::Response, AppError> {
    let state = state.inner().clone();
    let recent = recent.inner().clone();
    let (frame, images) = tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path);
        let frame = documents::open_document(&state, &path)?;
        // Only what the user chose to open goes on the Open Recent list, not a file a restored
        // session opens again. Failing to write the list never fails the open.
        if remember == Some(true)
            && let Ok(resolved) = state.access().check(&path)
        {
            let _ = recent.record_file(&resolved.path);
        }
        // The document opened, so the path was allowed and resolves again.
        let images = state
            .access()
            .check(&path)
            .ok()
            .and_then(|resolved| access::asset_folder(&resolved));
        Ok::<_, AppError>((frame, images))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))??;
    if let Some(folder) = images {
        allow_images_from(&app, &folder);
    }
    Ok(tauri::ipc::Response::new(frame))
}

/// Lets the page load the images in a document's folder (and below) through the asset protocol.
/// Rust does this itself when a document opens; the page has no command to widen the scope. The
/// scope only grows while the app runs, which is the most the protocol supports. A failure leaves
/// the images unloadable, so the document shows its placeholders and everything else works.
fn allow_images_from(app: &tauri::AppHandle, folder: &std::path::Path) {
    use tauri::Manager as _;
    // The folder is escaped by Tauri before it becomes a pattern, so a name with `[` is safe.
    let _ = app.asset_protocol_scope().allow_directory(folder, true);
}

/// What a save wrote, for the page to remember.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveResult {
    hash: String,
    size: u64,
}

/// Saves a document frame into the open document named by the `x-document-id` header. The id is
/// a plain number, so the header stays ASCII whatever the file is called.
#[tauri::command]
pub(crate) async fn save_file(
    state: State<'_, Arc<AppState>>,
    request: tauri::ipc::Request<'_>,
) -> Result<SaveResult, AppError> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err(AppError::Invalid("the body must be raw bytes".into()));
    };
    let id = request
        .headers()
        .get("x-document-id")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or_else(|| AppError::Invalid("missing or bad x-document-id header".into()))?;
    let body = body.clone();
    let state = state.inner().clone();
    let saved =
        tauri::async_runtime::spawn_blocking(move || documents::save_document(&state, id, &body))
            .await
            .map_err(|error| AppError::Task(error.to_string()))??;
    Ok(SaveResult {
        hash: documents::hash_hex(saved.hash),
        size: saved.size,
    })
}

/// What a new untitled tab gets: its document id, and the folder its images go in (`drafts.rs`).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NewUntitled {
    id: u32,
    draft_folder: String,
}

/// Lets the page load the images of one draft folder, that folder and nothing above it, both as the
/// path the page was told and as it really is on disk. The scope only grows while the app runs;
/// what keeps a tab off another tab's draft is the page's address allowlist (a link must stay in
/// its own document's folder). A folder that is not there yet is granted when its first image is.
fn grant_draft(app: &tauri::AppHandle, state: &AppState, number: u32) {
    if !state.drafts().exists(number) {
        return;
    }
    if let Ok(real) = state.drafts().ensure(number) {
        allow_images_from(app, &real);
    }
    if let Ok(shown) = state.drafts().folder(number) {
        allow_images_from(app, &shown);
    }
}

/// Gives a new untitled tab its document id. The document has no file until Save As. `number` is
/// the one in its name, which keys its draft folder; the folder itself is made with the first image.
/// A restored tab brings its number back, so its folder, if it has one, is found again and granted.
#[tauri::command]
pub(crate) fn document_new_untitled(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    number: u32,
) -> Result<NewUntitled, AppError> {
    let id = state.documents().register_untitled_numbered(number)?;
    let draft_folder = display_path(&state.drafts().folder(number)?);
    grant_draft(&app, &state, number);
    Ok(NewUntitled { id, draft_folder })
}

/// Removes the draft folders no untitled tab holds: `keep` is the numbers the restored session
/// lists, and the numbers of every untitled document that is open are kept too. Called once the page
/// has restored the session, never before, so a tab that is about to come back keeps its folder.
#[tauri::command]
pub(crate) async fn drafts_sweep(
    state: State<'_, Arc<AppState>>,
    keep: Vec<u32>,
) -> Result<usize, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut keep: std::collections::HashSet<u32> = keep.into_iter().collect();
        keep.extend(state.documents().untitled_numbers());
        state.drafts().sweep(&keep)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))
}

/// Whether an open document's file is still on disk, for Revert File.
#[tauri::command]
pub(crate) async fn document_exists(
    state: State<'_, Arc<AppState>>,
    id: u32,
) -> Result<bool, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = state
            .documents()
            .get(id)
            .map(|entry| entry.path.clone())
            .ok_or(AppError::NotOpen(id))?;
        Ok(path.is_file())
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Shows the system's save dialog and writes the document into the file the user chooses: the
/// first save of an untitled tab, or Save As. The body is the document frame; its header holds the
/// suggested `name` and start `folder`. Choosing the file is what grants it. Returns nothing when
/// the user cancels.
#[tauri::command]
pub(crate) async fn document_save_as(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<AppState>>,
    recent: State<'_, Arc<RecentStore>>,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<SavedAs>, AppError> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err(AppError::Invalid("the body must be raw bytes".into()));
    };
    let id = request
        .headers()
        .get("x-document-id")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or_else(|| AppError::Invalid("missing or bad x-document-id header".into()))?;
    let body = body.clone();
    let (state, recent) = (state.inner().clone(), recent.inner().clone());
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let choose = |request: &SaveRequest| {
            let mut dialog = rfd::FileDialog::new()
                .set_parent(&window)
                .set_title("Save As")
                .set_file_name(&request.name)
                .add_filter(
                    "Markdown and text",
                    &["md", "markdown", "mdown", "mkd", "mdx", "txt"],
                )
                .add_filter("All files", &["*"]);
            if let Some(folder) = &request.folder {
                dialog = dialog.set_directory(folder);
            }
            dialog.save_file()
        };
        let saved = save_as::save_as(&state, id, &body, &choose)?;
        if let Some(saved) = &saved {
            let path = PathBuf::from(&saved.path);
            let _ = recent.record_file(&path);
            if let Some(folder) = path.parent() {
                allow_images_from(&app, folder);
            }
        }
        Ok::<_, AppError>(saved)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))??;
    Ok(saved)
}

/// The files and folders on the Open Recent list, newest first, with any that are gone dropped.
#[tauri::command]
pub(crate) async fn recent_list(
    recent: State<'_, Arc<RecentStore>>,
) -> Result<recent::Lists, AppError> {
    let recent = recent.inner().clone();
    tauri::async_runtime::spawn_blocking(move || recent.list())
        .await
        .map_err(|error| AppError::Task(error.to_string()))
}

/// Empties the Open Recent list.
#[tauri::command]
pub(crate) async fn recent_clear(recent: State<'_, Arc<RecentStore>>) -> Result<(), AppError> {
    let recent = recent.inner().clone();
    tauri::async_runtime::spawn_blocking(move || recent.clear())
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Grants a file on the Open Recent list so the page can open it. A path that is not on the list
/// is refused, whatever the page says.
#[tauri::command]
pub(crate) async fn recent_open_file(
    state: State<'_, Arc<AppState>>,
    recent: State<'_, Arc<RecentStore>>,
    path: String,
) -> Result<String, AppError> {
    let (state, recent) = (state.inner().clone(), recent.inner().clone());
    tauri::async_runtime::spawn_blocking(move || recent::grant_file(&state, &recent, &path))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Makes a folder on the Open Recent list a workspace root again. A path that is not on the list
/// is refused.
#[tauri::command]
pub(crate) async fn recent_open_folder(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<RootStore>>,
    recent: State<'_, Arc<RecentStore>>,
    path: String,
) -> Result<String, AppError> {
    let (state, store, recent) = (
        state.inner().clone(),
        store.inner().clone(),
        recent.inner().clone(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        if !recent.has_folder(&path) {
            return Err(AppError::NotAllowed(path));
        }
        let shown = add_root_and_allow_images(&app, &state, &store, std::path::Path::new(&path))?;
        let _ = recent.record_folder(std::path::Path::new(&shown));
        Ok(shown)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Forgets a document once its last tab is gone.
#[tauri::command]
pub(crate) fn close_document(state: State<'_, Arc<AppState>>, id: u32) {
    if let Some(number) = documents::close_document(&state, id) {
        // An untitled document's draft folder goes with its last tab, off this thread: it can hold
        // a few large pictures, and the system may hold one for a moment. A failure is left for
        // the sweep at the next start-up.
        let state = state.inner().clone();
        drop(tauri::async_runtime::spawn_blocking(move || {
            state.drafts().remove(number)
        }));
    }
}

/// Reads an open document's file again and returns it as a frame, like `open_file`. The document
/// is then in step with what is on disk, so no change is reported for it.
#[tauri::command]
pub(crate) async fn held_document(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<Option<documents::Held>, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        documents::held_document(&state, &PathBuf::from(path))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Keeps the document's text over a file that cannot be loaded; see [`documents::keep_over_disk`].
#[tauri::command]
pub(crate) async fn keep_over_disk(
    state: State<'_, Arc<AppState>>,
    id: u32,
) -> Result<String, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || documents::keep_over_disk(&state, id))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

#[tauri::command]
pub(crate) async fn reload_document(
    state: State<'_, Arc<AppState>>,
    id: u32,
) -> Result<tauri::ipc::Response, AppError> {
    let state = state.inner().clone();
    let frame =
        tauri::async_runtime::spawn_blocking(move || documents::reload_document(&state, id))
            .await
            .map_err(|error| AppError::Task(error.to_string()))??;
    Ok(tauri::ipc::Response::new(frame))
}

/// Starts telling the page about every change another program makes to a file it has open. The
/// page calls this once at startup; calling it again replaces the channel.
#[tauri::command]
pub(crate) fn watch_changes(
    state: State<'_, Arc<AppState>>,
    on_event: Channel<DiskChange>,
) -> Result<(), AppError> {
    state.start_watcher(Box::new(move |change| {
        // A page that has gone away has nobody to tell; the next subscription replaces this one.
        let _ = on_event.send(change);
    }))
}

/// Writes the page's snapshot of the session (layout, tabs, carets, unsaved buffers) to the data
/// folder. The body is the snapshot's JSON as raw UTF-8, so a large buffer is not escaped a second
/// time on its way through the invoke layer. Rust adds the paths of the documents it has open.
#[tauri::command]
pub(crate) async fn session_write(
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<SessionStore>>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), AppError> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err(AppError::Invalid("the body must be raw bytes".into()));
    };
    let body = body.clone();
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let json = std::str::from_utf8(&body)
            .map_err(|error| AppError::Invalid(format!("the snapshot is not UTF-8: {error}")))?;
        session::write(&state, &store, json)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Returns the last run's snapshot, or nothing on a first start, and grants the files that run
/// had open so the page can open them again.
#[tauri::command]
pub(crate) async fn session_load(
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<SessionStore>>,
) -> Result<Option<String>, AppError> {
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || session::load(&state, &store))
        .await
        .map_err(|error| AppError::Task(error.to_string()))
}

/// Keeps text that could not be put back in a tab, in a file of its own. Returns where it went.
/// `untitled` is the number of an untitled document whose text this is: the images it links to
/// are kept with it.
#[tauri::command]
pub(crate) async fn session_recover(
    store: State<'_, Arc<SessionStore>>,
    state: State<'_, Arc<AppState>>,
    name: String,
    text: String,
    untitled: Option<u32>,
) -> Result<String, AppError> {
    let store = store.inner().clone();
    let state = state.inner().clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        store.recover_with_images(&state, &name, &text, untitled)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))??;
    Ok(display_path(&path))
}

/// The page calls this once at startup. When the window is asked to close, the page is told over
/// `on_close` and ends the app with `quit_app` after writing the session. A second call replaces
/// the channel.
#[tauri::command]
pub(crate) fn watch_close(hook: State<'_, Arc<CloseHook>>, on_close: Channel<()>) {
    hook.set(Box::new(move || on_close.send(()).is_ok()));
}

/// The files and folders of the launches since the last call, opened to the page. It takes no path:
/// what may be opened is what Rust saw a launch name.
#[tauri::command]
pub(crate) async fn launch_take(
    app: tauri::AppHandle,
    launches: State<'_, Arc<Launches>>,
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<RootStore>>,
    recent: State<'_, Arc<RecentStore>>,
) -> Result<Vec<Launched>, AppError> {
    let (launches, state, store, recent) = (
        launches.inner().clone(),
        state.inner().clone(),
        store.inner().clone(),
        recent.inner().clone(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        launches.take(&state, |path| {
            let shown = add_root_and_allow_images(&app, &state, &store, path)?;
            let _ = recent.record_folder(std::path::Path::new(&shown));
            Ok(shown)
        })
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))
}

/// Tells the page each time a launch brought something to take, and at once when some already
/// waits. Calling it again replaces the channel.
#[tauri::command]
pub(crate) fn watch_launches(launches: State<'_, Arc<Launches>>, on_launch: Channel<()>) {
    launches.watch(Box::new(move || {
        let _ = on_launch.send(());
    }));
}

/// The window's normal bounds and whether it is maximised now, for the session. Null before the
/// window has reported any.
#[tauri::command]
pub(crate) fn window_geometry(
    window: tauri::Window,
    memory: State<'_, Arc<WindowMemory>>,
) -> Option<Geometry> {
    window_state::current(&window, &memory)
}

/// Puts the window where a saved geometry says, fitted to the monitors there are now. The page
/// calls it before it shows the window, so nothing is seen moving.
#[tauri::command]
pub(crate) fn window_restore(
    window: tauri::Window,
    memory: State<'_, Arc<WindowMemory>>,
    geometry: Geometry,
) {
    window_state::restore(&window, &memory, geometry);
}

/// Ends the app. The page calls it once the session is written.
#[tauri::command]
pub(crate) fn quit_app(app: tauri::AppHandle) {
    end_app(&app);
}

/// Ends the app by destroying its windows and letting the event loop leave when the last one is
/// gone. A plain `app.exit(0)` ends the process while the web view's window is still alive, and
/// WebView2 then prints `Failed to unregister class Chrome_WidgetWin_0. Error = 1412` (`ERROR_CLASS_HAS_WINDOWS`)
/// on every close. The app still ends with `app.exit(0)` when there is no window to destroy, and
/// the exit work (`RunEvent::Exit` in `lib.rs`) runs on either path.
pub(crate) fn end_app(app: &tauri::AppHandle) {
    use tauri::Manager as _;
    if let Some(launches) = app.try_state::<Arc<Launches>>() {
        launches.close();
    }
    let windows = app.webview_windows();
    if windows.is_empty() {
        app.exit(0);
        return;
    }
    for window in windows.values() {
        if window.destroy().is_err() {
            // A window that cannot be destroyed must not keep the app alive.
            app.exit(0);
        }
    }
}

/// The folder of an open document, from Rust's own record of it. Links resolve against it.
fn document_folder(state: &AppState, id: u32) -> Result<PathBuf, AppError> {
    let documents = state.documents();
    let entry = documents.get(id).ok_or(AppError::NotOpen(id))?;
    entry
        .path
        .parent()
        .map(std::path::Path::to_path_buf)
        .ok_or_else(|| AppError::Invalid("the document has no folder".into()))
}

/// Says where a link written in a document leads, without opening or granting anything.
#[tauri::command]
pub(crate) async fn describe_link(
    state: State<'_, Arc<AppState>>,
    id: u32,
    href: String,
) -> Result<links::LinkInfo, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = document_folder(&state, id)?;
        Ok(links::describe(
            &href,
            &folder,
            &links::guard::RealFileSystem,
        ))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// For each link target written in a document, whether it points at a file that is not there.
/// The page asks for the links on screen, in the background, to draw the missing ones as broken.
/// At most [`links::CHECK_LIMIT`] targets per call.
#[tauri::command]
pub(crate) async fn check_links(
    state: State<'_, Arc<AppState>>,
    id: u32,
    hrefs: Vec<String>,
) -> Result<Vec<bool>, AppError> {
    if hrefs.len() > links::CHECK_LIMIT {
        return Err(AppError::Invalid(format!(
            "at most {} links per check",
            links::CHECK_LIMIT
        )));
    }
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = document_folder(&state, id)?;
        Ok(links::missing(
            &hrefs,
            &folder,
            &links::guard::RealFileSystem,
        ))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// For each link target written in a document, returns whether the target file is missing or its
/// cross-file `#anchor` heading does not exist in the target Markdown file (respecting unsaved
/// open `buffers`). At most [`links::CHECK_LIMIT`] targets per call.
#[tauri::command]
pub(crate) async fn check_link_problems(
    state: State<'_, Arc<AppState>>,
    id: u32,
    hrefs: Vec<String>,
    buffers: Vec<links::flow::Buffer>,
) -> Result<Vec<Option<links::LinkProblem>>, AppError> {
    if hrefs.len() > links::CHECK_LIMIT {
        return Err(AppError::Invalid(format!(
            "at most {} links per check",
            links::CHECK_LIMIT
        )));
    }
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = document_folder(&state, id)?;
        let ignore_case = state.access().ignore_case();
        let open: Vec<(std::path::PathBuf, String)> = buffers
            .into_iter()
            .filter_map(|buffer| {
                let entry_path = state
                    .documents()
                    .get(buffer.id)
                    .map(|entry| entry.path.clone())?;
                Some((entry_path, buffer.text))
            })
            .collect();
        Ok(links::check_detailed(
            &hrefs,
            &folder,
            &open,
            ignore_case,
            &links::guard::RealFileSystem,
        ))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Returns the resolved display path if `href` is a missing relative Markdown link strictly inside
/// an open workspace root (so the UI may ask before creating it), or `None` otherwise.
#[tauri::command]
pub(crate) async fn can_create_missing_link(
    state: State<'_, Arc<AppState>>,
    id: u32,
    href: String,
) -> Result<Option<String>, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = document_folder(&state, id)?;
        let access = state.access();
        Ok(links::can_create_missing_md(&href, &folder, &access))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Creates a missing relative Markdown link target inside an open workspace root (including any
/// missing parent folders inside that root), grants it, and returns its display path.
#[tauri::command]
pub(crate) async fn create_missing_link(
    state: State<'_, Arc<AppState>>,
    id: u32,
    href: String,
) -> Result<String, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = document_folder(&state, id)?;
        let mut access = state.access();
        links::create_missing_md(&href, &folder, &mut access)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Follows a link written in a document. The page sends the document id and the target as
/// written, never a path or a URL of its own; the guard decides everything else. A Markdown
/// target becomes readable here, and only that one file.
#[tauri::command]
pub(crate) async fn follow_link(
    state: State<'_, Arc<AppState>>,
    id: u32,
    href: String,
    confirmed: bool,
) -> Result<links::Followed, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = document_folder(&state, id)?;
        links::follow(
            &href,
            &folder,
            confirmed,
            &links::guard::RealFileSystem,
            &links::PlatformOpener,
            |path| Ok(display_path(&state.access().grant_file(path)?.path)),
        )
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Grants a folder to the sidebar and to the image protocol, and returns it as people read it.
fn add_root_and_allow_images(
    app: &tauri::AppHandle,
    state: &AppState,
    store: &RootStore,
    path: &std::path::Path,
) -> Result<String, AppError> {
    let shown = roots::add(state, store, path)?;
    // The images of a workspace folder load without opening a document first. The scope can only
    // grow while the app runs (Tauri has no way to shrink it), so removing the folder later
    // revokes Rust's file access but not this.
    allow_images_from(app, std::path::Path::new(&shown));
    Ok(shown)
}

/// Shows the system's folder dialog and makes the chosen folder a workspace root. Choosing is what
/// grants it, here and never on the page's say-so. Returns the folder, or nothing when the user
/// cancels.
#[tauri::command]
pub(crate) async fn open_folder(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<RootStore>>,
    recent: State<'_, Arc<RecentStore>>,
) -> Result<Option<String>, AppError> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("Open Folder")
            .pick_folder()
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let (state, store, recent) = (
        state.inner().clone(),
        store.inner().clone(),
        recent.inner().clone(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        let shown = add_root_and_allow_images(&app, &state, &store, &picked)?;
        let _ = recent.record_folder(std::path::Path::new(&shown));
        Ok(Some(shown))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Grants the folders the last run had open and returns the workspace roots, in order. The page
/// calls it once at startup; the list comes from Rust's own record, never from the session
/// snapshot the page wrote.
#[tauri::command]
pub(crate) async fn workspace_load(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<RootStore>>,
) -> Result<Vec<String>, AppError> {
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let restored = roots::restore(&state, &store);
        for root in &restored {
            allow_images_from(&app, std::path::Path::new(root));
        }
        restored
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))
}

/// Takes a folder out of the workspace and revokes the page's access to it.
#[tauri::command]
pub(crate) async fn remove_root(
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<RootStore>>,
    path: String,
) -> Result<(), AppError> {
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        roots::remove(&state, &store, &PathBuf::from(path))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Lists one folder of the workspace: its files and folders, folders first. Only a folder inside
/// a workspace root can be listed.
#[tauri::command]
pub(crate) async fn list_dir(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<Vec<TreeEntry>, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let resolved = state.access().check(&PathBuf::from(path))?;
        tree::list_dir(&resolved.path)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Starts telling the page which folder of the sidebar went out of date. Once at startup; calling
/// it again replaces the channel.
#[tauri::command]
pub(crate) fn watch_tree(
    state: State<'_, Arc<AppState>>,
    on_event: Channel<String>,
) -> Result<(), AppError> {
    state.start_folder_watcher(Box::new(move |folder| {
        // A page that has gone away has nobody to tell; the next subscription replaces this one.
        let _ = on_event.send(folder);
    }))
}

/// Starts telling the page how the workspace index is doing: whether it is reading a folder, how
/// far along, and which folders hit the file limit. Once at startup; calling it again replaces
/// the channel. The page hears the current state straight away.
#[tauri::command]
pub(crate) fn watch_index(
    state: State<'_, Arc<AppState>>,
    on_status: Channel<crate::workspace::index::Status>,
) {
    state.index().set_status_sink(Box::new(move |status| {
        // A page that has gone away has nobody to tell; the next subscription replaces this one.
        let _ = on_status.send(status);
    }));
}

/// Says which folders the sidebar has open, so Rust watches exactly those. A folder outside the
/// workspace is skipped.
#[tauri::command]
pub(crate) fn watch_folders(
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<(), AppError> {
    let watcher = state
        .folder_watcher()
        .ok_or_else(|| AppError::Invalid("watch_tree comes first".into()))?;
    let folders: Vec<PathBuf> = paths
        .iter()
        .filter_map(|path| state.access().check(&PathBuf::from(path)).ok())
        .filter(|resolved| resolved.path.is_dir())
        .map(|resolved| PathBuf::from(display_path(&resolved.path)))
        .collect();
    watcher.set_folders(&folders);
    Ok(())
}

/// Says what each path of a drop is. Every path must be one a native drop delivered.
#[tauri::command]
pub(crate) fn drop_describe(
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<Vec<DroppedItem>, AppError> {
    workspace::describe_drops(&state, &paths)
}

/// Lets the page open the files of a native drop. Every path must be one a native drop delivered.
#[tauri::command]
pub(crate) fn drop_open(
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<Vec<DroppedItem>, AppError> {
    workspace::open_drops(&state, &paths)
}

/// What a file the page may read opens as: Markdown, an image or plain text.
#[tauri::command]
pub(crate) fn file_kind(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<crate::fs::kind::FileKind, AppError> {
    workspace::file_kind(&state, &path)
}

/// Checks that an image may be shown, lets the image protocol serve that one file, and says how
/// big it is. The page has no command that widens the scope any further.
#[tauri::command]
pub(crate) async fn image_info(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<workspace::ImageInfo, AppError> {
    let state = state.inner().clone();
    let (info, resolved) =
        tauri::async_runtime::spawn_blocking(move || workspace::image_info(&state, &path))
            .await
            .map_err(|error| AppError::Task(error.to_string()))??;
    use tauri::Manager as _;
    // A failure leaves the image unloadable; the tab says so, and nothing else breaks.
    let _ = app.asset_protocol_scope().allow_file(&resolved);
    Ok(info)
}

/// Says that no tab shows this image any more, so the next session does not grant it again.
#[tauri::command]
pub(crate) fn image_closed(state: State<'_, Arc<AppState>>, path: String) {
    state.forget_image(std::path::Path::new(&path));
}

/// Saves an image pasted into the open document named by the `x-document-id` header, into the
/// `assets` folder next to its file, under a name built here from the `x-image-stamp` header (the
/// page's local time, `YYYYMMDD-HHMMSS`). The body is the image's bytes. The page never names a path.
#[tauri::command]
pub(crate) async fn image_paste(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    request: tauri::ipc::Request<'_>,
) -> Result<crate::images::SavedImage, AppError> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err(AppError::Invalid("the body must be raw bytes".into()));
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    };
    let id = header("x-document-id")
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or_else(|| AppError::Invalid("missing or bad x-document-id header".into()))?;
    let stamp =
        header("x-image-stamp").ok_or_else(|| AppError::Invalid("missing x-image-stamp".into()))?;
    let body = body.clone();
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = crate::images::save_pasted(&state, id, &stamp, &body)?;
        // The first image of an untitled document makes its draft folder, which the page may now load.
        if let Some(number) = state.documents().untitled_number(id) {
            grant_draft(&app, &state, number);
        }
        Ok(saved)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// A picture dragged from the sidebar onto the text of the open document `id`: `path` must be a file
/// the page may already read. Answers as `image_drop` does.
#[tauri::command]
pub(crate) async fn image_link(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    id: u32,
    path: String,
    stamp: String,
) -> Result<crate::images::DroppedImage, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let linked = crate::images::link_image(&state, id, &path, &stamp)?;
        if let Some(number) = state.documents().untitled_number(id) {
            grant_draft(&app, &state, number);
        }
        Ok(linked)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// A picture dropped onto the text of the open document `id`: `path` must be one a native drop
/// delivered. Answers with the link to write, and whether the file was copied into `assets` (a file
/// outside the document's workspace folder) or is linked where it lies.
#[tauri::command]
pub(crate) async fn image_drop(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    id: u32,
    path: String,
    stamp: String,
) -> Result<crate::images::DroppedImage, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dropped = crate::images::drop_image(&state, id, &path, &stamp)?;
        if let Some(number) = state.documents().untitled_number(id) {
            grant_draft(&app, &state, number);
        }
        Ok(dropped)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Makes an empty file in a folder of the workspace. Returns its path.
#[tauri::command]
pub(crate) fn create_file(
    state: State<'_, Arc<AppState>>,
    parent: String,
    name: String,
) -> Result<String, AppError> {
    ops::create_file(&state, std::path::Path::new(&parent), &name)
}

/// Makes a folder in a folder of the workspace. Returns its path.
#[tauri::command]
pub(crate) fn create_folder(
    state: State<'_, Arc<AppState>>,
    parent: String,
    name: String,
) -> Result<String, AppError> {
    ops::create_folder(&state, std::path::Path::new(&parent), &name)
}

/// Renames a file or folder of the workspace; open documents under it follow.
#[tauri::command]
pub(crate) fn rename_entry(
    state: State<'_, Arc<AppState>>,
    path: String,
    new_name: String,
) -> Result<Moved, AppError> {
    ops::rename_entry(&state, std::path::Path::new(&path), &new_name)
}

/// Moves a file or folder of the workspace into another folder of it; open documents follow.
#[tauri::command]
pub(crate) fn move_entry(
    state: State<'_, Arc<AppState>>,
    path: String,
    into: String,
) -> Result<Moved, AppError> {
    ops::move_entry(
        &state,
        std::path::Path::new(&path),
        std::path::Path::new(&into),
    )
}

/// Checks a rename or move the way the move itself will, without reading the workspace: true when
/// something would move, false for the same name or folder. Refuses for the reasons
/// [`rename_entry`] and [`move_entry`] do.
#[tauri::command]
pub(crate) fn rewrite_check(
    state: State<'_, Arc<AppState>>,
    path: String,
    change: links::flow::Change,
) -> Result<bool, AppError> {
    links::flow::check(&state, std::path::Path::new(&path), &change)
}

/// What the environment says a rename or move does about links (`ask`, `update` or `never`), or
/// None when it says nothing the page can use. A launch-time override that wins over
/// `settings.json` for that run.
#[tauri::command]
pub(crate) fn links_on_rename_override() -> Option<&'static str> {
    crate::settings::links_on_rename_from_env()
}

/// The text of `settings.json` in the data folder, or nothing when there is no file yet. A file
/// that is not UTF-8 text or is too big is an error, never a guess. The page decides what it means.
#[tauri::command]
pub(crate) async fn settings_read(
    store: State<'_, Arc<SettingsStore>>,
) -> Result<Option<String>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.read())
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Replaces `settings.json` with the text, atomically. The page names no path: the file is always
/// the one in the data folder.
#[tauri::command]
pub(crate) async fn settings_write(
    store: State<'_, Arc<SettingsStore>>,
    text: String,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.write(&text))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Tells the page each time `settings.json` changes, whoever changed it. Calling it again replaces
/// the channel.
#[tauri::command]
pub(crate) fn watch_settings(
    store: State<'_, Arc<SettingsStore>>,
    on_change: Channel<()>,
) -> Result<(), AppError> {
    store.watch(Box::new(move || {
        // A page that has gone away has nobody to tell; the next subscription replaces this one.
        let _ = on_change.send(());
    }))
}

/// Takes the settings Rust acts on from the page, which has validated the file: where a pasted
/// image goes, how many recent files are kept, which folders the index skips, and whether the
/// developer tools may open. Rust checks them again and refuses the lot if one is wrong. A changed
/// exclusion list makes every open folder's index walk again, and turning the developer tools off
/// closes them.
#[tauri::command]
pub(crate) fn settings_apply(
    state: State<'_, Arc<AppState>>,
    recent: State<'_, Arc<RecentStore>>,
    window: tauri::WebviewWindow,
    applied: crate::settings::runtime::Applied,
) -> Result<(), AppError> {
    let checked = crate::settings::runtime::check(&applied)?;
    state.runtime().set_paste_folder(&checked.paste_folder);
    if state.runtime().set_devtools(checked.devtools) {
        platform::current().close_devtools(&window);
    }
    state
        .runtime()
        .set_git(checked.git_enabled, &checked.git_path);
    recent.set_limits(checked.recent_files, checked.recent_folders);
    if crate::fs::exclude::set(&checked.excluded_folders) {
        state.index().rescan_all();
    }
    Ok(())
}

/// Opens the developer tools, only in a debug build and only while the `devtools` setting is on.
/// The page asks on F12; the checks are here so a page that skips its own cannot open them. A
/// release build has no developer tools at all (no `devtools` feature on tauri).
#[tauri::command]
pub(crate) fn devtools_open(
    state: State<'_, Arc<AppState>>,
    window: tauri::WebviewWindow,
) -> Result<(), AppError> {
    if !state.runtime().devtools() {
        return Err(AppError::NotAllowed(
            "the developer tools while the setting is off".into(),
        ));
    }
    #[cfg(debug_assertions)]
    {
        window.open_devtools();
        Ok(())
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = window;
        Err(AppError::NotAllowed(
            "the developer tools in a release build".into(),
        ))
    }
}

/// Closes the developer tools of this window, whatever the setting says.
#[tauri::command]
pub(crate) fn devtools_close(window: tauri::WebviewWindow) {
    platform::current().close_devtools(&window);
}

/// Whether the developer tools of this window are open.
#[tauri::command]
pub(crate) fn devtools_shown(window: tauri::WebviewWindow) -> bool {
    platform::current().devtools_shown(&window)
}

/// The installed font families, for the font fields in Settings: each once, sorted. Reading the
/// font folders takes a moment, so it runs off the page's thread; the page asks when a font field
/// first opens and keeps the answer.
#[tauri::command]
pub(crate) async fn list_font_families() -> Result<Vec<String>, AppError> {
    use crate::platform::Platform as _;
    tauri::async_runtime::spawn_blocking(|| platform::current().font_families())
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
        .map_err(AppError::from)
}

/// Makes `settings.json` if it is missing and lets the page open it as a tab. Returns its path.
/// It is the one file this grants, and the page cannot name another.
#[tauri::command]
pub(crate) async fn settings_file(
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<SettingsStore>>,
) -> Result<String, AppError> {
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let file = store.ensure_file()?;
        let resolved = state.access().grant_file(&file)?;
        Ok::<_, AppError>(display_path(&resolved.path))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// The text of `keybindings.json` in the data folder, or nothing when there is no file yet. Like
/// `settings.json`: the page names no path, and the page decides what the text means.
#[tauri::command]
pub(crate) async fn keybindings_read(
    store: State<'_, Arc<KeybindingsStore>>,
) -> Result<Option<String>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.read())
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Replaces `keybindings.json` with the text, atomically.
#[tauri::command]
pub(crate) async fn keybindings_write(
    store: State<'_, Arc<KeybindingsStore>>,
    text: String,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.write(&text))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Tells the page each time `keybindings.json` changes, whoever changed it.
#[tauri::command]
pub(crate) fn watch_keybindings(
    store: State<'_, Arc<KeybindingsStore>>,
    on_change: Channel<()>,
) -> Result<(), AppError> {
    store.watch(Box::new(move || {
        let _ = on_change.send(());
    }))
}

/// Makes `keybindings.json` if it is missing and lets the page open it as a tab. Returns its path.
#[tauri::command]
pub(crate) async fn keybindings_file(
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<KeybindingsStore>>,
) -> Result<String, AppError> {
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let file = store.ensure_file()?;
        let resolved = state.access().grant_file(&file)?;
        Ok::<_, AppError>(display_path(&resolved.path))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Every user theme file in the data folder's `themes` folder, by name, with its text or the reason
/// it has none. The page names no path and decides what each file means.
#[tauri::command]
pub(crate) async fn themes_read(
    store: State<'_, Arc<ThemeStore>>,
) -> Result<Vec<ThemeEntry>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.list())
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// The text of one theme file, or nothing when it is not there. The name is a plain name, checked
/// again here.
#[tauri::command]
pub(crate) async fn theme_read(
    store: State<'_, Arc<ThemeStore>>,
    name: String,
) -> Result<Option<String>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.read(&name))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Writes one theme file atomically. With `create` it makes a new file and refuses to replace one;
/// without it, it replaces a file that is there and never makes one.
#[tauri::command]
pub(crate) async fn theme_write(
    store: State<'_, Arc<ThemeStore>>,
    name: String,
    text: String,
    create: bool,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.write(&name, &text, create))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Gives a theme file another name. Both names are plain names, checked again here; the new name
/// must be free, so nothing is ever replaced.
#[tauri::command]
pub(crate) async fn theme_rename(
    store: State<'_, Arc<ThemeStore>>,
    from: String,
    to: String,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.rename(&from, &to))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Moves a theme file to the Recycle Bin (the Trash). It never deletes for good: where there is no
/// bin the call fails and the file stays.
#[tauri::command]
pub(crate) async fn theme_delete(
    store: State<'_, Arc<ThemeStore>>,
    name: String,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.delete(&name, |path| platform::current().move_to_trash(path))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Tells the page each time a theme file is added, changed or removed, whoever did it.
#[tauri::command]
pub(crate) fn watch_themes(
    store: State<'_, Arc<ThemeStore>>,
    on_change: Channel<()>,
) -> Result<(), AppError> {
    store.watch(Box::new(move || {
        let _ = on_change.send(());
    }))
}

/// Makes the themes folder if it is missing and shows it in the system's file manager. The folder
/// is always the one in the data folder; the page names no path.
#[tauri::command]
pub(crate) async fn themes_folder_open(store: State<'_, Arc<ThemeStore>>) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = store.ensure_folder()?;
        platform::current().show_folder(&folder)?;
        Ok::<_, AppError>(())
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Every user font preset file in the data folder's `font-presets` folder, by name.
#[tauri::command]
pub(crate) async fn font_presets_read(
    store: State<'_, Arc<FontPresetStore>>,
) -> Result<Vec<FontPresetEntry>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.list())
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// The text of one font preset file, or nothing when it is not there.
#[tauri::command]
pub(crate) async fn font_preset_read(
    store: State<'_, Arc<FontPresetStore>>,
    name: String,
) -> Result<Option<String>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.read(&name))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Writes one font preset file atomically.
#[tauri::command]
pub(crate) async fn font_preset_write(
    store: State<'_, Arc<FontPresetStore>>,
    name: String,
    text: String,
    create: bool,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.write(&name, &text, create))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Gives a font preset file another name without replacing another file.
#[tauri::command]
pub(crate) async fn font_preset_rename(
    store: State<'_, Arc<FontPresetStore>>,
    from: String,
    to: String,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.rename(&from, &to))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Moves a font preset file to the Recycle Bin.
#[tauri::command]
pub(crate) async fn font_preset_delete(
    store: State<'_, Arc<FontPresetStore>>,
    name: String,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.delete(&name, |path| platform::current().move_to_trash(path))
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Tells the page each time a font preset file is added, changed or removed.
#[tauri::command]
pub(crate) fn watch_font_presets(
    store: State<'_, Arc<FontPresetStore>>,
    on_change: Channel<()>,
) -> Result<(), AppError> {
    store.watch(Box::new(move || {
        let _ = on_change.send(());
    }))
}

/// Makes the font-presets folder if missing and shows it in the system's file manager.
#[tauri::command]
pub(crate) async fn font_presets_folder_open(
    store: State<'_, Arc<FontPresetStore>>,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = store.ensure_folder()?;
        platform::current().show_folder(&folder)?;
        Ok::<_, AppError>(())
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Checks a rename or move and reads the workspace for the links it would change, without
/// changing anything. `on_progress` hears how many files were read, a few times a second; the
/// answer says how many links in how many files, and names the plan for [`rewrite_move`].
/// `buffers` are the open documents with edits not yet saved: their text is read instead of the
/// file's.
#[tauri::command]
pub(crate) async fn rewrite_plan(
    state: State<'_, Arc<AppState>>,
    path: String,
    change: links::flow::Change,
    buffers: Vec<links::flow::Buffer>,
    on_progress: Channel<usize>,
) -> Result<links::flow::Planned, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut last = std::time::Instant::now();
        links::flow::plan(
            &state,
            std::path::Path::new(&path),
            &change,
            &buffers,
            |read| {
                if last.elapsed() >= std::time::Duration::from_millis(75) {
                    last = std::time::Instant::now();
                    // A page that has gone away has nobody to tell.
                    let _ = on_progress.send(read);
                }
            },
        )
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Every link in the open folders that leads to `path`, by file and line. `buffers` are the open
/// documents with edits not yet saved: their text is read instead of the file's.
#[tauri::command]
pub(crate) async fn find_references(
    state: State<'_, Arc<AppState>>,
    path: String,
    buffers: Vec<links::flow::Buffer>,
) -> Result<links::references::Found, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        links::references::find_for(&state, std::path::Path::new(&path), &buffers)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Counts `#slug` links pointing at the heading on `line` (1-based) in document `id` across the
/// active file and open workspace roots.
#[tauri::command]
pub(crate) async fn plan_heading_rename(
    state: State<'_, Arc<AppState>>,
    id: u32,
    line: usize,
    buffers: Vec<links::flow::Buffer>,
) -> Result<links::heading_rename::HeadingRenamePlan, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        links::heading_rename::plan_for(&state, id, line, &buffers)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Rewrites `#slug` links pointing at the renamed heading across open buffers (returning UTF-16
/// edits for single-step undo) and closed workspace files (atomically preserving encoding & EOL).
#[tauri::command]
pub(crate) async fn apply_heading_rename(
    state: State<'_, Arc<AppState>>,
    id: u32,
    line: usize,
    after_active_text: String,
    buffers: Vec<links::flow::Buffer>,
) -> Result<links::heading_rename::HeadingRenameReport, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        links::heading_rename::apply_for(&state, id, line, &after_active_text, &buffers)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Searches the text of every file in the open folders for `request.query`. Hits stream to
/// `on_batch` at most every 50 ms; the answer says how the search ended. A search with a higher id
/// stops this one, and [`search_cancel`] stops it too. `buffers` are the open documents with edits
/// not yet saved: their text is read instead of the file's.
#[tauri::command]
pub(crate) async fn search_folders(
    state: State<'_, Arc<AppState>>,
    request: search::Request,
    buffers: Vec<links::flow::Buffer>,
    on_batch: Channel<search::Batch>,
) -> Result<search::Summary, AppError> {
    let state = state.inner().clone();
    // The id is made current here, before the blocking work starts, so a search the page began a
    // moment ago is already stopped when this one is queued behind it.
    state.set_search_current(request.id);
    tauri::async_runtime::spawn_blocking(move || {
        search::search_for(&state, &request, &buffers, &mut |batch| {
            // A page that has gone away has nobody to tell.
            let _ = on_batch.send(batch);
        })
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))
}

/// Stops the folder search that is running, if any.
#[tauri::command]
pub(crate) fn search_cancel(state: State<'_, Arc<AppState>>) {
    state.set_search_current(0);
}

/// The headings of one document, for the outline panel: of the text the page sends when the
/// document has edits not yet saved, otherwise of the file. The scan runs off the page's thread.
#[tauri::command]
pub(crate) async fn outline_scan(
    state: State<'_, Arc<AppState>>,
    request: outline::Request,
) -> Result<outline::Answer, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || outline::answer(&state, &request))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Searches headings across all Markdown files in open workspace folders (issue #75).
#[tauri::command]
pub(crate) async fn workspace_headings_query(
    state: State<'_, Arc<AppState>>,
    query: String,
    buffers: Vec<links::flow::Buffer>,
    limit: usize,
) -> Result<outline::workspace::WorkspaceHeadingsAnswer, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        outline::workspace::query(&state, &query, &buffers, limit)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))
}

/// The best `limit` files for what was typed in Ctrl+P, from the workspace index. Reads what the
/// index holds; walks nothing.
#[tauri::command]
pub(crate) async fn quick_open_query(
    state: State<'_, Arc<AppState>>,
    query: String,
    limit: usize,
) -> Result<workspace::quick::Answer, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || workspace::quick::query(&state, &query, limit))
        .await
        .map_err(|error| AppError::Task(error.to_string()))
}

/// Does the rename or move a plan was made for, and rewrites the links it said it would. Open
/// documents are not written: `buffers` carries the text of every one the page holds edits in.
#[tauri::command]
pub(crate) async fn rewrite_move(
    state: State<'_, Arc<AppState>>,
    token: u64,
    buffers: Vec<links::flow::Buffer>,
) -> Result<links::flow::Done, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || links::flow::finish(&state, token, &buffers))
        .await
        .map_err(|error| AppError::Task(error.to_string()))?
}

/// Stops a scan that [`rewrite_plan`] is running. The plan then answers `cancelled`.
#[tauri::command]
pub(crate) fn rewrite_cancel(state: State<'_, Arc<AppState>>) {
    state
        .rewrite_stop()
        .store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Forgets a plan the user said no to.
#[tauri::command]
pub(crate) fn rewrite_discard(state: State<'_, Arc<AppState>>, token: u64) {
    links::flow::discard(&state, token);
}

/// Sends files and folders of the workspace to the Recycle Bin as one operation. Progress
/// streams to `on_progress`, and [`delete_cancel`] stops it while the system counts.
#[tauri::command]
pub(crate) async fn delete_entries(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
    on_progress: Channel<platform::bin::Progress>,
) -> Result<ops::Deleted, AppError> {
    let state = state.inner().clone();
    let owner = platform::current().window_handle(&window);
    tauri::async_runtime::spawn_blocking(move || {
        let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        ops::delete_entries(
            &state,
            &platform::current(),
            &paths,
            owner,
            Box::new(move |step| {
                // A page that has gone away has nobody to tell.
                let _ = on_progress.send(step);
            }),
        )
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Removes files and folders of the workspace for good, without the Recycle Bin. A command of its
/// own, so that no argument of a delete to the bin can ask for this. [`delete_cancel`] stops it
/// between two items.
#[tauri::command]
pub(crate) async fn delete_permanently(
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
    on_progress: Channel<platform::bin::Progress>,
) -> Result<ops::Deleted, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        ops::delete_permanently(&state, &platform::current(), &paths, &|step| {
            // A page that has gone away has nobody to tell.
            let _ = on_progress.send(step);
        })
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Stops the delete that is running: one to the bin while nothing has moved, a permanent one
/// between two items.
#[tauri::command]
pub(crate) fn delete_cancel(state: State<'_, Arc<AppState>>) {
    state.cancel_delete();
}

/// Starts a native drag of files and folders of the workspace out of the window, to copy them to
/// the Desktop or any file manager window. Answers when the drag ends: true when it was dropped
/// somewhere, false when it was cancelled. The sources never change.
#[tauri::command]
pub(crate) async fn drag_out(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<bool, AppError> {
    let state = state.inner().clone();
    let resolved = ops::drag_out_paths(&state, &paths)?;
    let (sender, receiver) = std::sync::mpsc::channel();
    // The drag belongs to the thread that owns the window. The registry is told first, so the
    // drop that may land back on this window is not taken for one from outside.
    state.drops().set_own_drag(true);
    let on_window = window.clone();
    let scheduled = window.run_on_main_thread(move || {
        let _ = sender.send(platform::current().drag_files_out(&on_window, resolved));
    });
    let outcome = match scheduled {
        Ok(()) => tauri::async_runtime::spawn_blocking(move || receiver.recv())
            .await
            .map_err(|error| AppError::Task(error.to_string()))
            .and_then(|received| {
                received.map_err(|_| AppError::Task("the drag did not finish".into()))
            }),
        Err(error) => Err(AppError::Task(error.to_string())),
    };
    state.drops().set_own_drag(false);
    Ok(outcome??)
}

/// Shows a file or folder in the system's file manager.
#[tauri::command]
pub(crate) fn reveal_entry(state: State<'_, Arc<AppState>>, path: String) -> Result<(), AppError> {
    ops::reveal_entry(&state, &platform::current(), std::path::Path::new(&path))
}

/// Shows the folder that holds `settings.json` and `keybindings.json` in the system's file manager.
/// The folder is always the data folder; the page names no path.
#[tauri::command]
pub(crate) async fn config_folder_open(
    store: State<'_, Arc<SettingsStore>>,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let file = store.ensure_file()?;
        let folder = file
            .parent()
            .ok_or_else(|| AppError::Invalid("the settings file has no folder".into()))?;
        platform::current().show_folder(folder)?;
        Ok::<_, AppError>(())
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// The version of this build, for the About dialog.
#[tauri::command]
pub(crate) fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Opens the project's page on GitHub in the default browser. The address is fixed in Rust, so the
/// page cannot ask for any other through this call.
#[tauri::command]
pub(crate) fn open_project_page() -> Result<(), AppError> {
    use crate::links::Opener as _;
    crate::links::PlatformOpener.open(&crate::links::guard::Approved::project_page())
}

/// Opens the project's releases on GitHub in the default browser, where each version has its notes.
/// The address is fixed in Rust, as it is for [`open_project_page`].
#[tauri::command]
pub(crate) fn open_release_notes() -> Result<(), AppError> {
    use crate::links::Opener as _;
    crate::links::PlatformOpener.open(&crate::links::guard::Approved::release_notes())
}

/// Opens an address from the Licenses dialog in the default browser, when the list built into this
/// binary holds that exact `https` address. Any other text is refused with `not-allowed`.
#[tauri::command]
pub(crate) fn open_license_link(url: String) -> Result<(), AppError> {
    crate::links::licenses::open_listed(&crate::links::PlatformOpener, &url)
}

/// The text on the system clipboard, or null when it holds none. The page cannot read it itself:
/// the web view refuses `navigator.clipboard.readText()`.
#[tauri::command]
pub(crate) fn clipboard_read_text() -> Result<Option<String>, AppError> {
    Ok(platform::current().read_clipboard_text()?)
}

/// Opens a folder of the workspace itself in the system's file manager.
#[tauri::command]
pub(crate) fn show_folder(state: State<'_, Arc<AppState>>, path: String) -> Result<(), AppError> {
    ops::show_folder(&state, &platform::current(), std::path::Path::new(&path))
}

/// Says which names of a drop already exist in a folder, and which of them cannot be replaced, so
/// the page can ask what to do about them. Changes nothing. Every path must be one a native drop
/// delivered.
#[tauri::command]
pub(crate) fn copy_clashes(
    state: State<'_, Arc<AppState>>,
    into: String,
    paths: Vec<String>,
) -> Result<Vec<Clash>, AppError> {
    ops::copy_clashes(&state, std::path::Path::new(&into), &paths)
}

/// Copies the paths of a native drop into a folder of the workspace, with an answer for each name
/// that is already there.
#[tauri::command]
pub(crate) async fn copy_dropped(
    state: State<'_, Arc<AppState>>,
    into: String,
    paths: Vec<String>,
    answers: Vec<ClashAnswer>,
) -> Result<CopyReport, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        ops::copy_into(
            &state,
            &platform::current(),
            std::path::Path::new(&into),
            &paths,
            &answers,
        )
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// Makes a dropped folder a workspace root.
#[tauri::command]
pub(crate) async fn add_dropped_root(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    store: State<'_, Arc<RootStore>>,
    path: String,
) -> Result<String, AppError> {
    let (state, store) = (state.inner().clone(), store.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let shown = workspace::add_dropped_root(&state, &store, &path)?;
        allow_images_from(&app, std::path::Path::new(&shown));
        Ok(shown)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}

/// The repository that holds the file of the open document `id` and its branch, for the status bar.
/// A repository in `known` is only named. None for a document with no file, a file in no
/// repository, and with git off or missing.
#[tauri::command]
pub(crate) async fn git_branch(
    state: State<'_, Arc<AppState>>,
    id: u32,
    known: Vec<String>,
) -> Result<Option<crate::git::command::FileBranch>, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || crate::git::command::branch(&state, id, &known))
        .await
        .map_err(|error| AppError::Task(error.to_string()))
}

/// What git says about the files under an open workspace root, for the colours of the tree: the
/// repositories found and one entry per changed, new or ignored path. `folders` are folders the tree
/// has listed, whose direct children are also checked for a repository. Nothing here is an error
/// when git is off, missing, or fails; the answer is then smaller or empty. The root must be one
/// the user opened.
#[tauri::command]
pub(crate) async fn git_status(
    state: State<'_, Arc<AppState>>,
    root: String,
    folders: Vec<String>,
) -> Result<crate::git::command::GitReport, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folders: Vec<PathBuf> = folders.into_iter().map(PathBuf::from).collect();
        crate::git::command::status(&state, &PathBuf::from(root), &folders)
    })
    .await
    .map_err(|error| AppError::Task(error.to_string()))?
}
