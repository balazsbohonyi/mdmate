//! File operations behind the sidebar: create, rename, move, delete, and copy from a native drop.
//!
//! Every path the page names must lie inside a workspace root, and every source of a copy must be a
//! path a native drop delivered (`drops.rs`). A rename or move of a file that is open in a tab also
//! points Rust's record of that document at the new path, so a later save writes where the file is
//! now and never brings the old one back.

use crate::access::{Resolved, display_path, is_inside};
use crate::documents::AppState;
use crate::error::{AppError, friendly_io, plain_text};
use crate::links::guard::is_device_name;
use crate::platform::Platform;
use crate::platform::bin::{self, End, Kept, Progress, Report};
use crate::platform::purge;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Windows and most file systems stop at this many characters in one name.
const NAME_LIMIT: usize = 255;

/// An open document whose file moved, for the page to rename its tab.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct MovedDocument {
    pub(crate) id: u32,
    pub(crate) path: String,
}

/// The result of a rename or move.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Moved {
    /// Where the file or folder is now, as people read the path.
    pub(crate) path: String,
    /// The open documents that came with it.
    pub(crate) documents: Vec<MovedDocument>,
}

/// An item a delete left where it is, and why.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct KeptEntry {
    pub(crate) path: String,
    pub(crate) reason: String,
    /// A Cancel is why it stayed, which the page does not report as a failure.
    pub(crate) cancelled: bool,
}

impl KeptEntry {
    fn of(path: String, why: &Kept) -> Self {
        Self {
            path,
            reason: why.words(),
            cancelled: *why == Kept::Cancelled,
        }
    }
}

/// What a delete of several items did, by path as people read it.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub(crate) struct Deleted {
    /// Now in the Recycle Bin.
    pub(crate) deleted: Vec<String>,
    /// Still where they were.
    pub(crate) kept: Vec<KeptEntry>,
    /// Gone, and not into the bin.
    pub(crate) destroyed: Vec<String>,
    /// A Cancel stopped something.
    pub(crate) cancelled: bool,
}

/// What to do with a copy whose name is taken.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Answer {
    Replace,
    KeepBoth,
    Skip,
}

/// The user's answer for one name that was already there.
#[derive(Debug, Deserialize)]
pub(crate) struct ClashAnswer {
    pub(crate) name: String,
    pub(crate) answer: Answer,
}

/// Why a Replace of a taken name is refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ReplaceRefusal {
    FileOntoFolder,
    FolderOntoFile,
    /// A folder onto a link: a copy never follows a link, so the link is not a folder to it.
    FolderOntoLink,
    WorkspaceFolder,
    HoldsWorkspaceFolder,
}

impl ReplaceRefusal {
    /// What an action told to go ahead with `target` reports.
    fn message(self, target: &Path) -> String {
        let how = match self {
            Self::WorkspaceFolder => "is",
            Self::HoldsWorkspaceFolder => "holds",
            Self::FileOntoFolder | Self::FolderOntoFile | Self::FolderOntoLink => {
                return "a file and a folder cannot replace each other".into();
            }
        };
        format!(
            "{} {how} a workspace folder: remove that from the workspace first",
            display_path(target)
        )
    }
}

/// A name a copy would find taken.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Clash {
    pub(crate) name: String,
    /// Why Replace would be refused for it, or none when it would go ahead.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) refusal: Option<ReplaceRefusal>,
}

/// An item that could not be copied, with the reason.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct CopyFailure {
    pub(crate) name: String,
    pub(crate) message: String,
}

/// What a copy did.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CopyReport {
    /// The new files and folders, as people read the paths.
    pub(crate) copied: Vec<String>,
    /// Names left alone because the user said Skip (or gave no answer), or because they are links.
    pub(crate) skipped: Vec<String>,
    pub(crate) failed: Vec<CopyFailure>,
    /// How many symbolic links or junctions were left out of what was copied. They are never
    /// followed, so a link back up the tree cannot make a copy run forever.
    pub(crate) links_left: u32,
}

/// Refuses a name that Windows cannot store or reads as something else: an empty one, a path part,
/// separators and the characters a file name may not have, a trailing dot or space, and device
/// names. The rules are Windows' on every OS, so a folder behaves the same wherever it is opened.
pub(crate) fn validate_name(name: &str) -> Result<(), AppError> {
    let refuse = |why: &str| {
        Err(AppError::Invalid(format!(
            "{name:?} is not a usable name: {why}"
        )))
    };
    if name.trim().is_empty() {
        return refuse("it is empty");
    }
    if name == "." || name == ".." {
        return refuse("it is a path part");
    }
    if name.chars().count() > NAME_LIMIT {
        return refuse("it is too long");
    }
    if name.chars().any(|character| {
        character.is_control()
            || matches!(
                character,
                '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*'
            )
    }) {
        return refuse("it has a character a file name may not have");
    }
    if name.ends_with(['.', ' ']) {
        return refuse("it ends in a dot or a space");
    }
    if is_device_name(name) {
        return refuse("Windows reserves it");
    }
    Ok(())
}

/// A folder inside a root that the page may put things in.
fn folder_in_root(state: &AppState, folder: &Path) -> Result<Resolved, AppError> {
    let resolved = state.access().check_in_root(folder)?;
    if resolved.path.is_dir() {
        Ok(resolved)
    } else {
        Err(AppError::Invalid(format!(
            "{} is not a folder",
            display_path(&resolved.path)
        )))
    }
}

/// A file or folder inside a root. A root itself is not one: it leaves the workspace through
/// Remove Folder, not through a rename, move or delete.
fn entry_in_root(state: &AppState, path: &Path) -> Result<Resolved, AppError> {
    let access = state.access();
    let resolved = access.check_in_root(path)?;
    if access.is_root(&resolved) {
        return Err(AppError::Invalid(
            "a workspace folder leaves the workspace with Remove Folder".into(),
        ));
    }
    Ok(resolved)
}

fn is_taken(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

/// True when two paths are one file, which is how a rename that only changes case looks on a file
/// system that ignores case.
fn same_file(a: &Path, b: &Path) -> bool {
    matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Makes an empty file named `name` in `parent`. Returns its path.
pub(crate) fn create_file(state: &AppState, parent: &Path, name: &str) -> Result<String, AppError> {
    validate_name(name)?;
    let folder = folder_in_root(state, parent)?;
    let target = folder.path.join(name);
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
    {
        Ok(_) => {
            state.index().changed(&target);
            Ok(display_path(&target))
        }
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            Err(AppError::Exists(name.to_owned()))
        }
        Err(error) => Err(error.into()),
    }
}

/// Makes a folder named `name` in `parent`. Returns its path.
pub(crate) fn create_folder(
    state: &AppState,
    parent: &Path,
    name: &str,
) -> Result<String, AppError> {
    validate_name(name)?;
    let folder = folder_in_root(state, parent)?;
    let target = folder.path.join(name);
    match fs::create_dir(&target) {
        Ok(()) => {
            state.index().changed(&target);
            Ok(display_path(&target))
        }
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            Err(AppError::Exists(name.to_owned()))
        }
        Err(error) => Err(error.into()),
    }
}

/// Points the open documents at the new place and says where the entry is now.
fn finish_move(state: &AppState, was: &Resolved, now: &Path) -> Result<Moved, AppError> {
    let resolved = state.access().resolve(now)?;
    let documents = state.documents_moved(was, &resolved);
    Ok(Moved {
        path: display_path(&resolved.path),
        documents,
    })
}

/// Where a rename would put `path`, after every check that does not touch the disk. `None` when
/// the name is the one it already has. A name that only differs in case from the old one is fine
/// where the file system ignores case; any other name that is taken is refused.
pub(crate) fn rename_target(
    state: &AppState,
    path: &Path,
    new_name: &str,
) -> Result<Option<(Resolved, PathBuf)>, AppError> {
    validate_name(new_name)?;
    let source = entry_in_root(state, path)?;
    let parent = source
        .path
        .parent()
        .ok_or_else(|| AppError::Invalid("it has no folder".into()))?;
    let target = parent.join(new_name);
    if target == source.path {
        return Ok(None);
    }
    refuse_holder(state, &source.path)?;
    if is_taken(&target) && !same_file(&source.path, &target) {
        return Err(AppError::Exists(new_name.to_owned()));
    }
    Ok(Some((source, target)))
}

/// Where a move would put `path`, after every check that does not touch the disk. `None` when it
/// is in that folder already. Moving a folder into itself is refused, and so is a name that is
/// taken.
pub(crate) fn move_target(
    state: &AppState,
    path: &Path,
    into: &Path,
) -> Result<Option<(Resolved, PathBuf)>, AppError> {
    let source = entry_in_root(state, path)?;
    let folder = folder_in_root(state, into)?;
    if is_inside(&folder.key, &source.key) {
        return Err(AppError::Invalid(
            "a folder cannot be moved into itself".into(),
        ));
    }
    let name = source
        .path
        .file_name()
        .ok_or_else(|| AppError::Invalid("it has no name".into()))?;
    let target = folder.path.join(name);
    if target == source.path {
        return Ok(None);
    }
    refuse_holder(state, &source.path)?;
    if is_taken(&target) {
        return Err(AppError::Exists(name.to_string_lossy().into_owned()));
    }
    Ok(Some((source, target)))
}

/// Does the move `rename_target` or `move_target` found, and points the open documents at the new
/// place. A move to another drive is refused: it is a copy and a delete, which is for the user to
/// ask for.
pub(crate) fn carry_out(
    state: &AppState,
    source: &Resolved,
    target: &Path,
) -> Result<Moved, AppError> {
    match fs::rename(&source.path, target) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::CrossesDevices => {
            return Err(AppError::Invalid(
                "it is on another drive: copy it there and delete the original".into(),
            ));
        }
        Err(error) => return Err(error.into()),
    }
    // Rename, move, and the rewrite flow all end here, so the index follows each of them.
    state.index().moved(&source.path, target);
    finish_move(state, source, target)
}

/// What a move that changes nothing answers.
fn unmoved(source: &Path) -> Moved {
    Moved {
        path: display_path(source),
        documents: Vec::new(),
    }
}

/// Renames a file or folder in place.
pub(crate) fn rename_entry(
    state: &AppState,
    path: &Path,
    new_name: &str,
) -> Result<Moved, AppError> {
    match rename_target(state, path, new_name)? {
        None => Ok(unmoved(&entry_in_root(state, path)?.path)),
        Some((source, target)) => carry_out(state, &source, &target),
    }
}

/// Moves a file or folder into another folder of the workspace, under the same name.
pub(crate) fn move_entry(state: &AppState, path: &Path, into: &Path) -> Result<Moved, AppError> {
    match move_target(state, path, into)? {
        None => Ok(unmoved(&entry_in_root(state, path)?.path)),
        Some((source, target)) => carry_out(state, &source, &target),
    }
}

/// The entry a delete acts on. A link is the entry itself, never what it leads to, so its path is
/// not resolved past the folder that holds it.
fn deletable(state: &AppState, path: &Path) -> Result<PathBuf, AppError> {
    // Without a trailing separator, which would look through a link.
    let path: PathBuf = path.components().collect();
    if !fs::symlink_metadata(&path).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Ok(entry_in_root(state, &path)?.path);
    }
    let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else {
        return Err(AppError::Invalid("that is not an entry of a folder".into()));
    };
    let folder = state.access().check_in_root(folder)?;
    Ok(folder.path.join(name))
}

/// Sends files and folders to the Recycle Bin as one operation, with one total and one Cancel
/// ([`AppState::cancel_delete`]). A path outside the workspace, a workspace folder or a folder that
/// holds one refuses all of them before anything moves. An item that is already gone, or that stays, is reported with the reason. Rust keeps an
/// open document of a deleted file, so a later save brings the file back.
pub(crate) fn delete_entries(
    state: &AppState,
    platform: &dyn Platform,
    paths: &[PathBuf],
    owner: Option<isize>,
    progress: Box<dyn Fn(Progress) + Send + Sync>,
) -> Result<Deleted, AppError> {
    let Some(turn) = state.begin_delete() else {
        return Err(AppError::Invalid("another delete is still running".into()));
    };
    let (targets, mut done) = delete_targets(state, paths)?;
    let report = bin::run(
        platform,
        &targets,
        owner,
        Arc::clone(&turn.cancel),
        progress,
    );
    record(state, &targets, report, &mut done);
    Ok(done)
}

/// Removes files and folders for good, without the Recycle Bin. It takes the same turn and Cancel
/// as [`delete_entries`], and refuses what that refuses. `deleted` in the answer is what is gone.
pub(crate) fn delete_permanently(
    state: &AppState,
    platform: &dyn Platform,
    paths: &[PathBuf],
    progress: &dyn Fn(Progress),
) -> Result<Deleted, AppError> {
    let Some(turn) = state.begin_delete() else {
        return Err(AppError::Invalid("another delete is still running".into()));
    };
    let (targets, mut done) = delete_targets(state, paths)?;
    let report = purge::run(platform, &targets, &turn.cancel, progress);
    // A folder that stayed may have lost some of its files.
    for target in targets.iter().filter(|target| is_taken(target)) {
        state.index().changed(target);
    }
    record(state, &targets, report, &mut done);
    Ok(done)
}

/// Whether a folder is a workspace folder or has one below it, which a rename, a move, a delete
/// or a replacing copy would take along. A link takes only itself, wherever it leads.
fn workspace_holder(state: &AppState, target: &Path) -> Result<Option<ReplaceRefusal>, AppError> {
    if !fs::symlink_metadata(target).is_ok_and(|meta| meta.is_dir()) {
        return Ok(None);
    }
    let access = state.access();
    let folder = access.resolve(target)?;
    Ok(if access.is_root(&folder) {
        Some(ReplaceRefusal::WorkspaceFolder)
    } else if access.holds_a_root(&folder) {
        Some(ReplaceRefusal::HoldsWorkspaceFolder)
    } else {
        None
    })
}

/// Refuses a folder that is a workspace folder or has one below it.
fn refuse_holder(state: &AppState, target: &Path) -> Result<(), AppError> {
    match workspace_holder(state, target)? {
        Some(why) => Err(AppError::Invalid(why.message(target))),
        None => Ok(()),
    }
}

/// Why the taken `target` cannot be replaced by a file, or by a folder when `is_folder`. The
/// question about a taken name and the copy that follows it both ask here.
fn replace_refusal(
    state: &AppState,
    target: &Path,
    is_folder: bool,
) -> Result<Option<ReplaceRefusal>, AppError> {
    let existing = fs::symlink_metadata(target)?;
    if existing.is_dir() == is_folder {
        return workspace_holder(state, target);
    }
    Ok(Some(if existing.is_dir() {
        ReplaceRefusal::FileOntoFolder
    } else if existing.file_type().is_symlink() {
        ReplaceRefusal::FolderOntoLink
    } else {
        ReplaceRefusal::FolderOntoFile
    }))
}

/// What a delete acts on, with the items that are already gone reported as kept. Any other refusal
/// rejects all of them, before anything is removed.
fn delete_targets(
    state: &AppState,
    paths: &[PathBuf],
) -> Result<(Vec<PathBuf>, Deleted), AppError> {
    let mut done = Deleted::default();
    let mut targets = Vec::new();
    for path in paths {
        match deletable(state, path) {
            Ok(target) => {
                refuse_holder(state, &target)?;
                targets.push(target);
            }
            Err(AppError::Io(error)) if error.kind() == io::ErrorKind::NotFound => {
                done.kept.push(KeptEntry {
                    path: display_path(path),
                    reason: friendly_io(&error),
                    cancelled: false,
                });
            }
            Err(error) => return Err(error),
        }
    }
    Ok((targets, done))
}

/// Takes what is gone out of the index and writes what each target ended as into `done`. A target
/// removed for good on request counts as deleted, not as destroyed.
fn record(state: &AppState, targets: &[PathBuf], report: Report, done: &mut Deleted) {
    for (target, end) in targets.iter().zip(report.ends) {
        if !is_taken(target) {
            state.index().removed(target);
        }
        let path = display_path(target);
        match end {
            End::InBin | End::Removed => done.deleted.push(path),
            End::Destroyed => done.destroyed.push(path),
            End::Kept(why) => done.kept.push(KeptEntry::of(path, &why)),
        }
    }
    done.destroyed.extend(
        report
            .destroyed_inside
            .iter()
            .map(|path| display_path(path)),
    );
    done.cancelled = report.cancelled;
}

/// Shows an entry of the workspace in the system's file manager.
pub(crate) fn reveal_entry(
    state: &AppState,
    platform: &dyn Platform,
    path: &Path,
) -> Result<(), AppError> {
    let resolved = state.access().check(path)?;
    platform.reveal(&resolved.path)?;
    Ok(())
}

/// Shows a folder the app may touch in the system's file manager. A file is refused: opening one
/// would run whatever program the OS has for it.
pub(crate) fn show_folder(
    state: &AppState,
    platform: &dyn Platform,
    path: &Path,
) -> Result<(), AppError> {
    let resolved = state.access().check(path)?;
    if !resolved.path.is_dir() {
        return Err(AppError::Invalid(format!(
            "{} is not a folder",
            crate::access::display_path(&resolved.path)
        )));
    }
    platform.show_folder(&resolved.path)?;
    Ok(())
}

/// The paths a drag out of the window may carry, as Rust spells them: every one inside a workspace
/// root and present on disk, each once, and none inside another one that is also there (the
/// folder takes it along). A workspace folder itself is allowed: its copy is the whole folder.
/// Anything else is a refusal, and the whole drag is refused with it.
pub(crate) fn drag_out_paths(state: &AppState, paths: &[String]) -> Result<Vec<PathBuf>, AppError> {
    if paths.is_empty() {
        return Err(AppError::Invalid("nothing to drag".into()));
    }
    let mut found: Vec<Resolved> = Vec::new();
    {
        let access = state.access();
        for path in paths {
            let resolved = access.check_in_root(Path::new(path))?;
            if !resolved.path.exists() {
                return Err(AppError::Invalid(format!(
                    "{} does not exist",
                    display_path(&resolved.path)
                )));
            }
            if !found.iter().any(|one| one.key == resolved.key) {
                found.push(resolved);
            }
        }
    }
    let outer: Vec<PathBuf> = found
        .iter()
        .filter(|one| {
            !found
                .iter()
                .any(|other| other.key != one.key && is_inside(&one.key, &other.key))
        })
        .map(|one| one.path.clone())
        .collect();
    Ok(outer)
}

/// The paths a native drop delivered, or a refusal for any other.
fn dropped_sources(state: &AppState, paths: &[String]) -> Result<Vec<PathBuf>, AppError> {
    paths
        .iter()
        .map(|path| state.drops().lookup(path))
        .collect()
}

/// Which names a copy of `paths` into `into` would find taken, and for which of them Replace would
/// be refused. Nothing is changed.
pub(crate) fn copy_clashes(
    state: &AppState,
    into: &Path,
    paths: &[String],
) -> Result<Vec<Clash>, AppError> {
    let folder = folder_in_root(state, into)?;
    let mut clashes = Vec::new();
    for source in dropped_sources(state, paths)? {
        let name = name_of(&source);
        let target = folder.path.join(&name);
        if !is_taken(&target) {
            continue;
        }
        let refusal = match fs::symlink_metadata(&source) {
            // A link or a source that is gone is not copied whatever the answer, and a copy onto
            // itself keeps both.
            Ok(meta) if !meta.file_type().is_symlink() && !same_file(&source, &target) => {
                replace_refusal(state, &target, meta.is_dir())?
            }
            _ => None,
        };
        clashes.push(Clash { name, refusal });
    }
    Ok(clashes)
}

/// Copies what a native drop delivered into a folder of the workspace. Each name that is already
/// there is handled by the user's answer for it, and Skip when there is none: nothing is replaced
/// without an explicit Replace. Replace sends the old one to the Recycle Bin first, so it can be
/// got back. A source is never changed. Links are not followed or copied.
pub(crate) fn copy_into(
    state: &AppState,
    platform: &dyn Platform,
    into: &Path,
    paths: &[String],
    answers: &[ClashAnswer],
) -> Result<CopyReport, AppError> {
    let folder = folder_in_root(state, into)?;
    let sources = dropped_sources(state, paths)?;
    let mut report = CopyReport::default();
    for source in sources {
        let before = report.copied.len();
        copy_one(state, platform, &folder, &source, answers, &mut report);
        // What was made is in the index at once; a copy that stopped partway is left to the watcher.
        for copied in &report.copied[before..] {
            state.index().changed(Path::new(copied));
        }
    }
    Ok(report)
}

fn copy_one(
    state: &AppState,
    platform: &dyn Platform,
    folder: &Resolved,
    source: &Path,
    answers: &[ClashAnswer],
    report: &mut CopyReport,
) {
    let name = name_of(source);
    let mut fail = |message: String| {
        report.failed.push(CopyFailure {
            name: name.clone(),
            message,
        });
    };
    let meta = match fs::symlink_metadata(source) {
        Ok(meta) => meta,
        Err(error) => return fail(friendly_io(&error)),
    };
    if meta.file_type().is_symlink() {
        report.skipped.push(name);
        report.links_left += 1;
        return;
    }
    let is_folder = meta.is_dir();
    if is_folder
        && fs::canonicalize(source).is_ok_and(|canonical| folder.path.starts_with(canonical))
    {
        return fail("a folder cannot be copied into itself".into());
    }
    let mut target = folder.path.join(&name);
    if is_taken(&target) {
        // Copying a file onto itself would make Replace delete the only copy.
        let answer = if same_file(source, &target) {
            Answer::KeepBoth
        } else {
            answers
                .iter()
                .find(|clash| clash.name == name)
                .map_or(Answer::Skip, |clash| clash.answer)
        };
        match answer {
            Answer::Skip => {
                report.skipped.push(name);
                return;
            }
            Answer::KeepBoth => target = free_name(&folder.path, &name, is_folder),
            Answer::Replace => {
                match replace_refusal(state, &target, is_folder) {
                    Ok(None) => {}
                    Ok(Some(why)) => return fail(why.message(&target)),
                    Err(error) => return fail(error.to_string()),
                }
                if let Err(error) = platform.move_to_trash(&target) {
                    return fail(format!(
                        "the old one could not be recycled: {}",
                        plain_text(&error.to_string())
                    ));
                }
            }
        }
    }
    let mut done = 0;
    match copy_node(source, &target, &mut report.links_left, &mut done) {
        Ok(()) => report.copied.push(display_path(&target)),
        Err(error) => fail(format!(
            "{}; {done} {} copied before it stopped",
            friendly_io(&error),
            if done == 1 { "item was" } else { "items were" }
        )),
    }
}

/// `name`, then `name (2)`, `name (3)` and so on, until one is free. The number goes before the
/// extension of a file; a folder or a dotfile takes it at the end.
fn free_name(folder: &Path, name: &str, is_folder: bool) -> PathBuf {
    let (stem, extension) = if is_folder {
        (name, "")
    } else {
        match name.rfind('.') {
            Some(dot) if dot > 0 && dot + 1 < name.len() => (&name[..dot], &name[dot..]),
            _ => (name, ""),
        }
    };
    (2_u32..)
        .map(|number| folder.join(format!("{stem} ({number}){extension}")))
        .find(|candidate| !is_taken(candidate))
        .unwrap_or_else(|| folder.join(name))
}

/// Copies a file or a whole folder tree. `done` counts what was made, for the message when a copy
/// stops partway.
fn copy_node(source: &Path, target: &Path, links: &mut u32, done: &mut u64) -> io::Result<()> {
    let meta = fs::symlink_metadata(source)?;
    if meta.file_type().is_symlink() {
        *links += 1;
        return Ok(());
    }
    if meta.is_dir() {
        fs::create_dir(target)?;
        *done += 1;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_node(&entry.path(), &target.join(entry.file_name()), links, done)?;
        }
        return Ok(());
    }
    copy_file(source, target)?;
    *done += 1;
    Ok(())
}

/// Copies through a temporary name and renames it into place, so a copy that is cut short never
/// leaves a half-written file under the real name.
fn copy_file(source: &Path, target: &Path) -> io::Result<()> {
    let temporary = target.with_file_name(format!(".{}.mdmate-copy", name_of(target)));
    if let Err(error) = fs::copy(source, &temporary) {
        let _ = fs::remove_file(&temporary);
        return Err(error);
    }
    fs::rename(&temporary, target).inspect_err(|_| {
        let _ = fs::remove_file(&temporary);
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::documents::{open_document, save_document};
    use crate::fs::eol::{Ending, Endings};
    use crate::fs::frame;
    use crate::platform;
    use serde_json::Map;
    use std::sync::Mutex;

    /// A stand-in for the OS: "trashing" moves the item into a folder of the test, or fails.
    struct FakeOs {
        bin: PathBuf,
        full: bool,
        trashed: Mutex<Vec<PathBuf>>,
        opened: Mutex<Vec<PathBuf>>,
    }

    impl FakeOs {
        fn new(bin: PathBuf) -> Self {
            fs::create_dir_all(&bin).expect("bin");
            Self {
                bin,
                full: false,
                trashed: Mutex::new(Vec::new()),
                opened: Mutex::new(Vec::new()),
            }
        }

        fn trashed(&self) -> Vec<PathBuf> {
            self.trashed.lock().expect("lock").clone()
        }
    }

    impl Platform for FakeOs {
        fn name(&self) -> &'static str {
            "test"
        }
        fn paths_ignore_case(&self) -> bool {
            platform::current().paths_ignore_case()
        }
        fn file_is_busy(&self, _error: &io::Error) -> bool {
            false
        }
        fn open_external(&self, _target: &str) -> io::Result<()> {
            Ok(())
        }
        fn move_to_trash(&self, path: &Path) -> io::Result<()> {
            if self.full {
                return Err(io::Error::other("no Recycle Bin here"));
            }
            let index = self.trashed().len();
            fs::rename(path, self.bin.join(format!("{index}-{}", name_of(path))))?;
            self.trashed.lock().expect("lock").push(path.to_path_buf());
            Ok(())
        }
        fn reveal(&self, _path: &Path) -> io::Result<()> {
            Ok(())
        }
        fn show_folder(&self, path: &Path) -> io::Result<()> {
            self.opened.lock().expect("lock").push(path.to_path_buf());
            Ok(())
        }
    }

    struct Workspace {
        _dir: tempfile::TempDir,
        root: PathBuf,
        outside: PathBuf,
        state: AppState,
        os: FakeOs,
    }

    fn workspace() -> Workspace {
        let dir = tempfile::tempdir().expect("temp dir");
        let base = fs::canonicalize(dir.path()).expect("canonical");
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir_all(&root).expect("root");
        fs::create_dir_all(&outside).expect("outside");
        let state = AppState::new(platform::current().paths_ignore_case());
        state.access().grant_root(&root).expect("granted");
        let os = FakeOs::new(base.join("bin"));
        Workspace {
            _dir: dir,
            root,
            outside,
            state,
            os,
        }
    }

    fn write(path: &Path, text: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        fs::write(path, text).expect("written");
    }

    fn read(path: &Path) -> String {
        fs::read_to_string(path).expect("read")
    }

    fn as_text(path: &Path) -> String {
        display_path(path)
    }

    fn edit_frame(text: &str) -> Vec<u8> {
        frame::encode(Map::new(), &Endings::uniform(Ending::Lf), text)
    }

    // ---- dragging out of the window ----

    fn texts(paths: &[&Path]) -> Vec<String> {
        paths.iter().map(|path| as_text(path)).collect()
    }

    #[test]
    fn a_drag_out_carries_files_and_folders_of_the_workspace() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        write(&w.root.join("docs/b.md"), "b");
        let got = drag_out_paths(
            &w.state,
            &texts(&[&w.root.join("a.md"), &w.root.join("docs")]),
        )
        .expect("allowed");
        assert_eq!(got, vec![w.root.join("a.md"), w.root.join("docs")]);
    }

    #[test]
    fn a_drag_out_names_each_path_once_and_leaves_out_what_a_folder_takes_along() {
        let w = workspace();
        write(&w.root.join("docs/b.md"), "b");
        write(&w.root.join("docsx.md"), "x");
        let got = drag_out_paths(
            &w.state,
            &texts(&[
                &w.root.join("docs/b.md"),
                &w.root.join("docs"),
                &w.root.join("docs"),
                &w.root.join("docsx.md"),
            ]),
        )
        .expect("allowed");
        // `docsx.md` only starts like `docs`: it is not inside it.
        assert_eq!(got, vec![w.root.join("docs"), w.root.join("docsx.md")]);
    }

    #[test]
    fn a_drag_out_of_a_workspace_folder_carries_the_folder() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        let got = drag_out_paths(&w.state, &texts(&[&w.root])).expect("allowed");
        assert_eq!(got, vec![w.root.clone()]);
    }

    #[test]
    fn a_drag_out_is_refused_whole_for_one_path_outside_the_workspace() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        write(&w.outside.join("o.md"), "o");
        let error = drag_out_paths(
            &w.state,
            &texts(&[&w.root.join("a.md"), &w.outside.join("o.md")]),
        )
        .expect_err("outside");
        assert_eq!(error.kind(), "not-allowed");
    }

    #[test]
    fn a_drag_out_is_refused_for_a_file_opened_by_hand_that_is_not_in_a_root() {
        let w = workspace();
        let loose = w.outside.join("loose.md");
        write(&loose, "l");
        w.state.access().grant_file(&loose).expect("granted");
        let error = drag_out_paths(&w.state, &texts(&[&loose])).expect_err("not in a root");
        assert_eq!(error.kind(), "not-allowed");
    }

    #[test]
    fn a_drag_out_is_refused_for_nothing_and_for_a_path_that_is_gone() {
        let w = workspace();
        assert_eq!(
            drag_out_paths(&w.state, &[]).expect_err("empty").kind(),
            "invalid"
        );
        let error =
            drag_out_paths(&w.state, &texts(&[&w.root.join("gone.md")])).expect_err("missing");
        assert!(
            matches!(error.kind(), "invalid" | "not-found"),
            "{}",
            error.kind()
        );
    }

    #[test]
    fn a_drag_out_is_refused_for_a_path_that_climbs_out_with_dots() {
        let w = workspace();
        write(&w.outside.join("o.md"), "o");
        let sneaky = format!("{}/../outside/o.md", as_text(&w.root));
        let error = drag_out_paths(&w.state, &[sneaky]).expect_err("outside");
        assert_eq!(error.kind(), "not-allowed");
    }

    // ---- names ----

    #[test]
    fn names_that_cannot_be_stored_are_refused() {
        for bad in [
            "",
            " ",
            ".",
            "..",
            "a/b",
            "a\\b",
            "a:b",
            "a<b",
            "a>b",
            "a\"b",
            "a|b",
            "a?b",
            "a*b",
            "a.",
            "a ",
            "con",
            "NUL.txt",
            "com1.md",
            "tab\there",
            "nul\0",
        ] {
            assert_eq!(
                validate_name(bad).expect_err(bad).kind(),
                "invalid",
                "{bad:?}"
            );
        }
        assert!(validate_name(&"x".repeat(256)).is_err());
    }

    #[test]
    fn ordinary_names_pass() {
        for good in [
            "notes.md",
            ".gitignore",
            "a b.md",
            "résumé.md",
            "x".repeat(255).as_str(),
            "console.md",
            "v1.2",
            "a.b.c",
        ] {
            assert!(validate_name(good).is_ok(), "{good:?}");
        }
    }

    // ---- create ----

    #[test]
    fn create_file_makes_an_empty_file_and_refuses_a_name_that_is_taken() {
        let w = workspace();
        let made = create_file(&w.state, &w.root, "new.md").expect("created");
        assert_eq!(read(Path::new(&made)), "");
        assert_eq!(
            create_file(&w.state, &w.root, "new.md")
                .expect_err("taken")
                .kind(),
            "exists"
        );
        write(&w.root.join("keep.md"), "kept");
        let _ = create_file(&w.state, &w.root, "KEEP.md");
        assert_eq!(read(&w.root.join("keep.md")), "kept");
    }

    #[test]
    fn create_file_refuses_a_folder_outside_the_roots_and_a_bad_name() {
        let w = workspace();
        assert_eq!(
            create_file(&w.state, &w.outside, "x.md")
                .expect_err("outside")
                .kind(),
            "not-allowed"
        );
        assert!(!w.outside.join("x.md").exists());
        assert!(create_file(&w.state, &w.root, "../escape.md").is_err());
        assert!(!w.root.parent().expect("p").join("escape.md").exists());
        write(&w.root.join("file.md"), "");
        assert_eq!(
            create_file(&w.state, &w.root.join("file.md"), "x.md")
                .expect_err("not a folder")
                .kind(),
            "invalid"
        );
    }

    #[test]
    fn create_folder_makes_a_folder_and_refuses_a_taken_name() {
        let w = workspace();
        let made = create_folder(&w.state, &w.root, "sub").expect("created");
        assert!(Path::new(&made).is_dir());
        assert_eq!(
            create_folder(&w.state, &w.root, "sub")
                .expect_err("taken")
                .kind(),
            "exists"
        );
        let inner = create_folder(&w.state, Path::new(&made), "inner").expect("nested");
        assert!(Path::new(&inner).is_dir());
        assert_eq!(
            create_folder(&w.state, &w.outside, "x")
                .expect_err("outside")
                .kind(),
            "not-allowed"
        );
    }

    // ---- rename ----

    #[test]
    fn rename_file_changes_the_name_and_keeps_the_content() {
        let w = workspace();
        write(&w.root.join("a.md"), "text");
        let moved = rename_entry(&w.state, &w.root.join("a.md"), "b.md").expect("renamed");
        assert_eq!(moved.path, as_text(&w.root.join("b.md")));
        assert!(!w.root.join("a.md").exists());
        assert_eq!(read(&w.root.join("b.md")), "text");
    }

    #[test]
    fn rename_file_refuses_a_taken_name_and_leaves_both_files() {
        let w = workspace();
        write(&w.root.join("a.md"), "one");
        write(&w.root.join("b.md"), "two");
        assert_eq!(
            rename_entry(&w.state, &w.root.join("a.md"), "b.md")
                .expect_err("taken")
                .kind(),
            "exists"
        );
        assert_eq!(read(&w.root.join("a.md")), "one");
        assert_eq!(read(&w.root.join("b.md")), "two");
    }

    #[test]
    fn rename_file_may_only_change_the_case_where_the_file_system_ignores_it() {
        let w = workspace();
        write(&w.root.join("a.md"), "x");
        let outcome = rename_entry(&w.state, &w.root.join("a.md"), "A.md");
        if platform::current().paths_ignore_case() {
            outcome.expect("a case-only rename is not a clash with itself");
            let names: Vec<String> = fs::read_dir(&w.root)
                .expect("dir")
                .map(|entry| entry.expect("entry").file_name().to_string_lossy().into())
                .collect();
            assert_eq!(names, ["A.md"]);
        } else {
            outcome.expect("on a case-sensitive file system A.md is a new name");
        }
    }

    #[test]
    fn rename_file_to_its_own_name_is_a_quiet_no_op() {
        let w = workspace();
        write(&w.root.join("a.md"), "x");
        let moved = rename_entry(&w.state, &w.root.join("a.md"), "a.md").expect("no-op");
        assert!(moved.documents.is_empty());
        assert_eq!(read(&w.root.join("a.md")), "x");
    }

    #[test]
    fn rename_file_refuses_a_root_a_path_outside_and_a_bad_name() {
        let w = workspace();
        write(&w.outside.join("o.md"), "x");
        for (path, name, kind) in [
            (w.root.clone(), "other", "invalid"),
            (w.outside.join("o.md"), "p.md", "not-allowed"),
        ] {
            let refused = rename_entry(&w.state, &path, name).expect_err("refused");
            assert_eq!(refused.kind(), kind);
        }
        assert!(w.root.exists());
        write(&w.root.join("a.md"), "x");
        assert!(rename_entry(&w.state, &w.root.join("a.md"), "dir/b.md").is_err());
        assert!(w.root.join("a.md").exists());
    }

    // ---- move ----

    #[test]
    fn move_entry_moves_a_file_and_a_folder_with_what_is_in_it() {
        let w = workspace();
        write(&w.root.join("a.md"), "file");
        write(&w.root.join("dir/in.md"), "inner");
        fs::create_dir_all(w.root.join("target")).expect("target");
        move_entry(&w.state, &w.root.join("a.md"), &w.root.join("target")).expect("file");
        move_entry(&w.state, &w.root.join("dir"), &w.root.join("target")).expect("folder");
        assert_eq!(read(&w.root.join("target/a.md")), "file");
        assert_eq!(read(&w.root.join("target/dir/in.md")), "inner");
        assert!(!w.root.join("a.md").exists() && !w.root.join("dir").exists());
    }

    #[test]
    fn move_entry_refuses_a_folder_into_itself_or_below_and_a_taken_name() {
        let w = workspace();
        write(&w.root.join("dir/sub/x.md"), "x");
        for into in [w.root.join("dir"), w.root.join("dir/sub")] {
            assert_eq!(
                move_entry(&w.state, &w.root.join("dir"), &into)
                    .expect_err("into itself")
                    .kind(),
                "invalid"
            );
        }
        write(&w.root.join("a.md"), "one");
        write(&w.root.join("dir/a.md"), "two");
        assert_eq!(
            move_entry(&w.state, &w.root.join("a.md"), &w.root.join("dir"))
                .expect_err("taken")
                .kind(),
            "exists"
        );
        assert_eq!(read(&w.root.join("a.md")), "one");
        assert_eq!(read(&w.root.join("dir/a.md")), "two");
    }

    #[test]
    fn move_entry_refuses_anything_outside_the_roots() {
        let w = workspace();
        write(&w.root.join("a.md"), "x");
        write(&w.outside.join("o.md"), "y");
        assert!(move_entry(&w.state, &w.root.join("a.md"), &w.outside).is_err());
        assert!(move_entry(&w.state, &w.outside.join("o.md"), &w.root).is_err());
        assert!(w.root.join("a.md").exists() && w.outside.join("o.md").exists());
    }

    #[test]
    fn move_entry_into_the_folder_it_is_in_changes_nothing() {
        let w = workspace();
        write(&w.root.join("a.md"), "x");
        let moved = move_entry(&w.state, &w.root.join("a.md"), &w.root).expect("no-op");
        assert_eq!(moved.path, as_text(&w.root.join("a.md")));
        assert_eq!(read(&w.root.join("a.md")), "x");
    }

    // ---- delete and reveal ----

    /// Runs a delete, with nothing listening to the progress.
    fn delete_all(w: &Workspace, paths: &[PathBuf]) -> Result<Deleted, AppError> {
        delete_entries(&w.state, &w.os, paths, None, Box::new(|_| {}))
    }

    #[test]
    fn delete_hands_the_item_to_the_recycle_bin_and_nothing_else() {
        let w = workspace();
        write(&w.root.join("a.md"), "keep me");
        write(&w.root.join("b.md"), "other");
        let done = delete_all(&w, &[w.root.join("a.md")]).expect("ran");
        assert_eq!(done.deleted, [as_text(&w.root.join("a.md"))]);
        assert!(!w.root.join("a.md").exists());
        assert_eq!(w.os.trashed(), [w.root.join("a.md")]);
        assert!(w.root.join("b.md").exists());
        let bin = fs::read_dir(&w.os.bin).expect("bin").count();
        assert_eq!(bin, 1, "the file is in the bin, so it can be got back");
    }

    #[test]
    fn delete_keeps_the_item_when_there_is_no_bin() {
        let mut w = workspace();
        w.os.full = true;
        write(&w.root.join("a.md"), "keep me");
        let done = delete_all(&w, &[w.root.join("a.md")]).expect("ran");
        assert!(done.deleted.is_empty());
        assert!(
            done.kept[0].reason.contains("no Recycle Bin"),
            "{:?}",
            done.kept
        );
        assert_eq!(read(&w.root.join("a.md")), "keep me");
    }

    #[test]
    fn delete_refuses_a_root_and_a_path_outside_the_roots() {
        let w = workspace();
        write(&w.outside.join("o.md"), "x");
        let refused = delete_all(&w, std::slice::from_ref(&w.root)).expect_err("root");
        assert_eq!(refused.kind(), "invalid");
        let refused = delete_all(&w, &[w.outside.join("o.md")]).expect_err("outside");
        assert_eq!(refused.kind(), "not-allowed");
        assert!(w.os.trashed().is_empty());
        assert!(w.root.exists() && w.outside.join("o.md").exists());
    }

    #[test]
    fn delete_refuses_a_folder_that_holds_a_workspace_folder() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        write(&w.root.join("holder/inner/in.md"), "in");
        w.state
            .access()
            .grant_root(&w.root.join("holder/inner"))
            .expect("granted");
        let refused = delete_all(&w, &[w.root.join("a.md"), w.root.join("holder")])
            .expect_err("holds a root");
        assert_eq!(refused.kind(), "invalid");
        assert!(w.os.trashed().is_empty());
        assert!(w.root.join("a.md").exists() && w.root.join("holder/inner/in.md").exists());
        // A link to such a folder takes only itself.
        platform::make_folder_link(&w.root.join("holder"), &w.root.join("near-link"))
            .expect("link");
        delete_all(&w, &[w.root.join("near-link")]).expect("ran");
        assert_eq!(w.os.trashed(), [w.root.join("near-link")]);
        assert!(w.root.join("holder/inner/in.md").exists());
    }

    /// A workspace of the test with a second workspace folder at `inside`, holding one file.
    fn nested(inside: &str) -> Workspace {
        let w = workspace();
        write(&w.root.join(inside).join("in.md"), "in");
        w.state
            .access()
            .grant_root(&w.root.join(inside))
            .expect("granted");
        w
    }

    #[test]
    fn rename_and_move_refuse_a_folder_that_holds_a_workspace_folder() {
        let w = nested("holder/inner");
        write(&w.root.join("dest/x.md"), "x");
        let holder = w.root.join("holder");
        let renamed = rename_entry(&w.state, &holder, "kept").expect_err("holds a root");
        assert_eq!(renamed.kind(), "invalid");
        let moved = move_entry(&w.state, &holder, &w.root.join("dest")).expect_err("holds a root");
        assert_eq!(moved.kind(), "invalid");
        assert!(w.root.join("holder/inner/in.md").exists());
        // Its own name changes nothing, so it is not refused.
        rename_entry(&w.state, &holder, "holder").expect("unchanged");
    }

    #[test]
    fn copy_replace_refuses_a_folder_that_holds_or_is_a_workspace_folder() {
        for (inside, replaced) in [("holder/inner", "holder"), ("holder", "holder")] {
            let w = nested(inside);
            write(&w.outside.join(replaced).join("new.md"), "new");
            let paths = dropped(&w, &[&w.outside.join(replaced)]);
            let answers = [ClashAnswer {
                name: replaced.into(),
                answer: Answer::Replace,
            }];
            let report = copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("report");
            assert_eq!(report.failed.len(), 1, "{inside}");
            assert!(report.failed[0].message.contains("workspace folder"));
            assert!(report.copied.is_empty() && w.os.trashed().is_empty());
            assert!(w.root.join(inside).join("in.md").exists());
        }
    }

    /// What `copy_clashes` says about one dropped item, and whether a Replace of it then fails.
    fn offered_and_done(w: &Workspace, source: &Path) -> (Option<ReplaceRefusal>, bool) {
        let paths = dropped(w, &[source]);
        let clashes = copy_clashes(&w.state, &w.root, &paths).expect("planned");
        assert_eq!(clashes.len(), 1);
        let answers = [ClashAnswer {
            name: clashes[0].name.clone(),
            answer: Answer::Replace,
        }];
        let report = copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("report");
        (clashes[0].refusal, !report.failed.is_empty())
    }

    #[test]
    fn copy_clashes_say_why_replace_is_refused_exactly_when_the_copy_refuses_it() {
        use ReplaceRefusal::{FileOntoFolder, FolderOntoFile, FolderOntoLink};
        // (what holds the name, whether a folder is dropped, what is said)
        for (held, is_folder, expected) in [
            ("file", false, None),
            ("file", true, Some(FolderOntoFile)),
            ("folder", false, Some(FileOntoFolder)),
            ("folder", true, None),
            ("link", false, None),
            ("link", true, Some(FolderOntoLink)),
        ] {
            let w = workspace();
            write(&w.outside.join("far/keep.md"), "far");
            let target = w.root.join("taken");
            match held {
                "file" => write(&target, "old"),
                "folder" => write(&target.join("old.md"), "old"),
                _ => platform::make_folder_link(&w.outside.join("far"), &target).expect("link"),
            }
            let source = w.outside.join("taken");
            if is_folder {
                write(&source.join("new.md"), "new");
            } else {
                write(&source, "new");
            }
            let (said, failed) = offered_and_done(&w, &source);
            assert_eq!(said, expected, "{held}, folder {is_folder}");
            assert_eq!(failed, expected.is_some(), "{held}, folder {is_folder}");
            assert_eq!(read(&w.outside.join("far/keep.md")), "far");
        }
    }

    #[test]
    fn copy_clashes_name_a_workspace_folder_and_one_that_holds_it() {
        for (inside, expected) in [
            ("holder/inner", ReplaceRefusal::HoldsWorkspaceFolder),
            ("holder", ReplaceRefusal::WorkspaceFolder),
        ] {
            let w = nested(inside);
            write(&w.outside.join("holder/new.md"), "new");
            let (said, failed) = offered_and_done(&w, &w.outside.join("holder"));
            assert_eq!(said, Some(expected), "{inside}");
            assert!(failed, "{inside}");
        }
    }

    #[test]
    fn copy_clashes_reach_the_page_in_the_shape_it_reads() {
        let sent = [
            Clash {
                name: "a.md".into(),
                refusal: None,
            },
            Clash {
                name: "taken".into(),
                refusal: Some(ReplaceRefusal::FolderOntoLink),
            },
        ];
        let kinds = [
            ReplaceRefusal::FileOntoFolder,
            ReplaceRefusal::FolderOntoFile,
            ReplaceRefusal::FolderOntoLink,
            ReplaceRefusal::WorkspaceFolder,
            ReplaceRefusal::HoldsWorkspaceFolder,
        ];
        assert_eq!(
            serde_json::to_string(&sent).expect("json"),
            r#"[{"name":"a.md"},{"name":"taken","refusal":"folder-onto-link"}]"#
        );
        assert_eq!(
            serde_json::to_string(&kinds).expect("json"),
            r#"["file-onto-folder","folder-onto-file","folder-onto-link","workspace-folder","holds-workspace-folder"]"#
        );
    }

    #[test]
    fn delete_entry_removes_a_link_and_leaves_what_it_leads_to() {
        let w = workspace();
        write(&w.root.join("real/keep.md"), "keep me");
        write(&w.outside.join("far/keep.md"), "me too");
        platform::make_folder_link(&w.root.join("real"), &w.root.join("near-link")).expect("link");
        platform::make_folder_link(&w.outside.join("far"), &w.root.join("far-link")).expect("link");
        delete_all(&w, &[w.root.join("near-link")]).expect("ran");
        delete_all(&w, &[w.root.join("far-link")]).expect("ran");
        assert_eq!(
            w.os.trashed(),
            [w.root.join("near-link"), w.root.join("far-link")]
        );
        assert_eq!(read(&w.root.join("real/keep.md")), "keep me");
        assert_eq!(read(&w.outside.join("far/keep.md")), "me too");
    }

    #[test]
    fn delete_many_marks_only_what_a_cancel_kept() {
        assert!(KeptEntry::of("a".into(), &Kept::Cancelled).cancelled);
        assert!(!KeptEntry::of("a".into(), &Kept::TooBig).cancelled);
    }

    #[test]
    fn delete_many_moves_files_and_folders_and_names_what_each_became() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        write(&w.root.join("dir/b.md"), "b");
        let gone = w.root.join("gone.md");
        let done =
            delete_all(&w, &[w.root.join("a.md"), w.root.join("dir"), gone.clone()]).expect("ran");
        assert_eq!(
            done.deleted,
            [as_text(&w.root.join("a.md")), as_text(&w.root.join("dir"))]
        );
        assert_eq!(done.kept.len(), 1);
        assert_eq!(done.kept[0].path, as_text(&gone));
        assert!(done.destroyed.is_empty() && !done.cancelled);
        assert!(!w.root.join("a.md").exists() && !w.root.join("dir").exists());
    }

    #[test]
    fn delete_many_refuses_all_of_them_for_one_path_outside_the_roots() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        write(&w.outside.join("o.md"), "o");
        for stranger in [w.outside.join("o.md"), w.root.clone()] {
            assert!(delete_all(&w, &[w.root.join("a.md"), stranger]).is_err());
        }
        assert!(w.os.trashed().is_empty() && w.root.join("a.md").exists());
    }

    #[test]
    fn delete_many_runs_one_at_a_time_and_frees_the_turn_afterwards() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        let turn = w.state.begin_delete().expect("the turn");
        let refused = delete_all(&w, &[w.root.join("a.md")]).expect_err("busy");
        assert_eq!(refused.kind(), "invalid");
        w.state.cancel_delete();
        assert!(turn.cancel.load(std::sync::atomic::Ordering::SeqCst));
        drop(turn);
        // A Cancel that came for the last delete does not stop the next one.
        let done = delete_all(&w, &[w.root.join("a.md")]).expect("ran");
        assert_eq!(done.deleted.len(), 1);
    }

    #[test]
    fn delete_cancel_on_close_waits_for_the_delete_to_end() {
        use std::sync::atomic::Ordering;
        use std::time::Duration;
        let w = workspace();
        // With no delete there is nothing to wait for.
        w.state.stop_delete_and_wait();
        let turn = w.state.begin_delete().expect("the turn");
        std::thread::scope(|scope| {
            let closing = scope.spawn(|| w.state.stop_delete_and_wait());
            for _ in 0..500 {
                if turn.cancel.load(Ordering::SeqCst) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            assert!(turn.cancel.load(Ordering::SeqCst), "asked to stop");
            std::thread::sleep(Duration::from_millis(150));
            assert!(!closing.is_finished(), "the delete is still running");
            drop(turn);
        });
    }

    /// Runs a permanent delete, with nothing listening to the progress.
    fn destroy(w: &Workspace, paths: &[PathBuf]) -> Result<Deleted, AppError> {
        delete_permanently(&w.state, &w.os, paths, &|_| {})
    }

    #[test]
    fn delete_permanent_removes_without_the_bin_and_reports_it_as_deleted() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        write(&w.root.join("dir/b.md"), "b");
        let done = destroy(&w, &[w.root.join("a.md"), w.root.join("dir")]).expect("ran");
        assert_eq!(
            done.deleted,
            [as_text(&w.root.join("a.md")), as_text(&w.root.join("dir"))]
        );
        assert!(done.kept.is_empty() && done.destroyed.is_empty() && !done.cancelled);
        assert!(!w.root.join("a.md").exists() && !w.root.join("dir").exists());
        assert!(w.os.trashed().is_empty(), "nothing went to the bin");
    }

    #[test]
    fn delete_permanent_takes_the_same_turn_as_a_delete_to_the_bin() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        let turn = w.state.begin_delete().expect("the turn");
        assert!(destroy(&w, &[w.root.join("a.md")]).is_err());
        assert!(w.root.join("a.md").exists());
        drop(turn);
        destroy(&w, &[w.root.join("a.md")]).expect("ran");
    }

    #[test]
    fn permanent_refuses_roots_and_whatever_lies_outside_them() {
        let w = workspace();
        write(&w.root.join("a.md"), "a");
        write(&w.root.join("holder/inner/in.md"), "in");
        write(&w.outside.join("o.md"), "o");
        w.state
            .access()
            .grant_root(&w.root.join("holder/inner"))
            .expect("granted");
        platform::make_folder_link(&w.outside, &w.root.join("way-out")).expect("link");
        for stranger in [
            w.root.clone(),
            w.root.join("holder/inner"),
            w.root.join("holder"),
            w.outside.join("o.md"),
            w.outside.clone(),
            w.root.join("way-out/o.md"),
        ] {
            let refused = destroy(&w, &[w.root.join("a.md"), stranger.clone()]);
            assert!(refused.is_err(), "{} was not refused", stranger.display());
        }
        assert!(w.root.join("a.md").exists());
        assert!(w.root.join("holder/inner/in.md").exists());
        assert_eq!(read(&w.outside.join("o.md")), "o");
        // The link itself is an entry of the workspace: it goes, and what it leads to stays.
        destroy(&w, &[w.root.join("way-out")]).expect("ran");
        assert!(!is_taken(&w.root.join("way-out")));
        assert_eq!(read(&w.outside.join("o.md")), "o");
    }

    #[test]
    fn show_folder_opens_a_folder_of_the_workspace_and_a_root() {
        let w = workspace();
        fs::create_dir_all(w.root.join("sub")).expect("sub");
        show_folder(&w.state, &w.os, &w.root.join("sub")).expect("a folder");
        show_folder(&w.state, &w.os, &w.root).expect("the root");
        assert_eq!(
            w.os.opened.lock().expect("lock").clone(),
            [w.root.join("sub"), w.root.clone()]
        );
    }

    #[test]
    fn show_folder_refuses_a_file_and_a_path_outside_the_roots() {
        let w = workspace();
        write(&w.root.join("a.md"), "x");
        write(&w.outside.join("o.md"), "x");
        let refused = show_folder(&w.state, &w.os, &w.root.join("a.md")).expect_err("a file");
        assert_eq!(refused.kind(), "invalid");
        let refused = show_folder(&w.state, &w.os, &w.outside).expect_err("outside");
        assert_eq!(refused.kind(), "not-allowed");
        let refused = show_folder(&w.state, &w.os, &w.root.join("missing")).expect_err("missing");
        assert!(refused.kind() == "not-found" || refused.kind() == "not-allowed");
        assert!(w.os.opened.lock().expect("lock").is_empty());
    }

    // ---- open documents follow ----

    #[test]
    fn open_documents_follow_a_rename_so_a_save_writes_the_new_path() {
        let w = workspace();
        let old = w.root.join("a.md");
        write(&old, "one\n");
        let frame = open_document(&w.state, &old).expect("opened");
        assert!(!frame.is_empty());
        let id = w
            .state
            .documents()
            .entries()
            .next()
            .map(|(id, _)| id)
            .expect("open");
        let moved = rename_entry(&w.state, &old, "b.md").expect("renamed");
        assert_eq!(
            moved.documents,
            [MovedDocument {
                id,
                path: as_text(&w.root.join("b.md"))
            }]
        );
        save_document(&w.state, id, &edit_frame("changed\n")).expect("saved");
        assert_eq!(read(&w.root.join("b.md")), "changed\n");
        assert!(!old.exists(), "the old path must not come back");
    }

    #[test]
    fn open_documents_follow_a_move() {
        let w = workspace();
        write(&w.root.join("a.md"), "one\n");
        fs::create_dir_all(w.root.join("into")).expect("into");
        open_document(&w.state, &w.root.join("a.md")).expect("opened");
        let id = w.state.documents().entries().next().expect("open").0;
        move_entry(&w.state, &w.root.join("a.md"), &w.root.join("into")).expect("moved");
        save_document(&w.state, id, &edit_frame("moved\n")).expect("saved");
        assert_eq!(read(&w.root.join("into/a.md")), "moved\n");
        assert!(!w.root.join("a.md").exists());
    }

    #[test]
    fn open_documents_follow_a_folder_that_is_renamed_or_moved() {
        let w = workspace();
        write(&w.root.join("dir/sub/deep.md"), "deep\n");
        write(&w.root.join("dir/top.md"), "top\n");
        write(&w.root.join("other.md"), "other\n");
        for name in ["dir/sub/deep.md", "dir/top.md", "other.md"] {
            open_document(&w.state, &w.root.join(name)).expect("opened");
        }
        let id_of = |name: &str| {
            let wanted = w
                .state
                .access()
                .resolve(&w.root.join(name))
                .expect("exists")
                .key;
            w.state
                .documents()
                .entries()
                .find(|(_, entry)| entry.key == wanted)
                .map(|(id, _)| id)
                .expect("open")
        };
        let (deep, top, other) = (
            id_of("dir/sub/deep.md"),
            id_of("dir/top.md"),
            id_of("other.md"),
        );
        let moved = rename_entry(&w.state, &w.root.join("dir"), "renamed").expect("renamed");
        assert_eq!(
            moved.documents.len(),
            2,
            "the file outside the folder stays"
        );
        fs::create_dir_all(w.root.join("up")).expect("up");
        let moved =
            move_entry(&w.state, &w.root.join("renamed"), &w.root.join("up")).expect("moved");
        assert_eq!(moved.documents.len(), 2);
        for (id, name, text) in [
            (deep, "up/renamed/sub/deep.md", "deep2\n"),
            (top, "up/renamed/top.md", "top2\n"),
            (other, "other.md", "other2\n"),
        ] {
            save_document(&w.state, id, &edit_frame(text)).expect("saved");
            assert_eq!(read(&w.root.join(name)), text, "{name}");
        }
        assert!(!w.root.join("dir").exists() && !w.root.join("renamed").exists());
    }

    #[test]
    fn open_documents_follow_a_case_only_rename() {
        if !platform::current().paths_ignore_case() {
            return;
        }
        let w = workspace();
        write(&w.root.join("a.md"), "one\n");
        open_document(&w.state, &w.root.join("a.md")).expect("opened");
        let id = w.state.documents().entries().next().expect("open").0;
        rename_entry(&w.state, &w.root.join("a.md"), "A.md").expect("renamed");
        save_document(&w.state, id, &edit_frame("two\n")).expect("saved");
        let names: Vec<String> = fs::read_dir(&w.root)
            .expect("dir")
            .map(|entry| entry.expect("entry").file_name().to_string_lossy().into())
            .collect();
        assert_eq!(names, ["A.md"]);
        assert_eq!(read(&w.root.join("A.md")), "two\n");
    }

    #[test]
    fn a_deleted_open_document_keeps_its_entry_and_a_save_recreates_the_file() {
        let w = workspace();
        write(&w.root.join("a.md"), "one\n");
        open_document(&w.state, &w.root.join("a.md")).expect("opened");
        let id = w.state.documents().entries().next().expect("open").0;
        delete_all(&w, &[w.root.join("a.md")]).expect("deleted");
        save_document(&w.state, id, &edit_frame("again\n")).expect("saved");
        assert_eq!(read(&w.root.join("a.md")), "again\n");
    }

    // ---- copy ----

    fn dropped(w: &Workspace, paths: &[&Path]) -> Vec<String> {
        let owned: Vec<PathBuf> = paths.iter().map(|path| path.to_path_buf()).collect();
        w.state.drops().record(&owned);
        paths.iter().map(|path| as_text(path)).collect()
    }

    #[test]
    fn copy_into_folder_copies_files_and_leaves_the_sources_alone() {
        let w = workspace();
        write(&w.outside.join("one.md"), "1");
        write(&w.outside.join("two.txt"), "2");
        fs::create_dir_all(w.root.join("dest")).expect("dest");
        let paths = dropped(&w, &[&w.outside.join("one.md"), &w.outside.join("two.txt")]);
        let report = copy_into(&w.state, &w.os, &w.root.join("dest"), &paths, &[]).expect("copied");
        assert_eq!(report.copied.len(), 2);
        assert!(report.failed.is_empty() && report.skipped.is_empty());
        assert_eq!(read(&w.root.join("dest/one.md")), "1");
        assert_eq!(read(&w.root.join("dest/two.txt")), "2");
        assert_eq!(read(&w.outside.join("one.md")), "1");
        assert_eq!(read(&w.outside.join("two.txt")), "2");
    }

    #[test]
    fn copy_folder_whole_copies_every_file_at_every_depth() {
        let w = workspace();
        write(&w.outside.join("tree/a.md"), "a");
        write(&w.outside.join("tree/deep/er/b.md"), "b");
        write(&w.outside.join("tree/deep/c.png"), "c");
        fs::create_dir_all(w.outside.join("tree/empty")).expect("empty");
        let paths = dropped(&w, &[&w.outside.join("tree")]);
        let report = copy_into(&w.state, &w.os, &w.root, &paths, &[]).expect("copied");
        assert_eq!(report.copied, [as_text(&w.root.join("tree"))]);
        assert_eq!(read(&w.root.join("tree/a.md")), "a");
        assert_eq!(read(&w.root.join("tree/deep/er/b.md")), "b");
        assert_eq!(read(&w.root.join("tree/deep/c.png")), "c");
        assert!(w.root.join("tree/empty").is_dir());
        assert_eq!(read(&w.outside.join("tree/deep/er/b.md")), "b");
        let leftovers: Vec<_> = fs::read_dir(w.root.join("tree"))
            .expect("dir")
            .map(|entry| name_of(&entry.expect("entry").path()))
            .filter(|name| name.ends_with(".mdmate-copy"))
            .collect();
        assert!(leftovers.is_empty(), "no temporary files remain");
    }

    #[test]
    fn a_copy_names_the_clashes_and_changes_nothing_while_asking() {
        let w = workspace();
        write(&w.outside.join("a.md"), "new a");
        write(&w.outside.join("b.md"), "new b");
        write(&w.root.join("a.md"), "old a");
        let paths = dropped(&w, &[&w.outside.join("a.md"), &w.outside.join("b.md")]);
        let clash = Clash {
            name: "a.md".into(),
            refusal: None,
        };
        assert_eq!(
            copy_clashes(&w.state, &w.root, &paths).expect("planned"),
            [clash]
        );
        assert_eq!(read(&w.root.join("a.md")), "old a");
        assert!(!w.root.join("b.md").exists());
    }

    #[test]
    fn each_clash_answer_does_what_it_says() {
        let w = workspace();
        for name in ["rep.md", "keep.md", "skip.md", "none.md"] {
            write(&w.outside.join(name), "new");
            write(&w.root.join(name), "old");
        }
        let paths = dropped(
            &w,
            &[
                &w.outside.join("rep.md"),
                &w.outside.join("keep.md"),
                &w.outside.join("skip.md"),
                &w.outside.join("none.md"),
            ],
        );
        let answers = [
            ClashAnswer {
                name: "rep.md".into(),
                answer: Answer::Replace,
            },
            ClashAnswer {
                name: "keep.md".into(),
                answer: Answer::KeepBoth,
            },
            ClashAnswer {
                name: "skip.md".into(),
                answer: Answer::Skip,
            },
        ];
        let report = copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("copied");
        assert_eq!(read(&w.root.join("rep.md")), "new");
        assert_eq!(read(&w.root.join("keep.md")), "old");
        assert_eq!(read(&w.root.join("keep (2).md")), "new");
        assert_eq!(read(&w.root.join("skip.md")), "old");
        assert_eq!(
            read(&w.root.join("none.md")),
            "old",
            "no answer means no change"
        );
        assert_eq!(report.skipped, ["skip.md", "none.md"]);
        assert_eq!(report.copied.len(), 2);
    }

    #[test]
    fn replace_sends_the_old_file_to_the_bin_before_the_copy() {
        let w = workspace();
        write(&w.outside.join("a.md"), "new");
        write(&w.root.join("a.md"), "old");
        let paths = dropped(&w, &[&w.outside.join("a.md")]);
        let answers = [ClashAnswer {
            name: "a.md".into(),
            answer: Answer::Replace,
        }];
        copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("copied");
        assert_eq!(w.os.trashed(), [w.root.join("a.md")]);
        let in_bin: Vec<String> = fs::read_dir(&w.os.bin)
            .expect("bin")
            .map(|entry| read(&entry.expect("entry").path()))
            .collect();
        assert_eq!(in_bin, ["old"], "the old content can be got back");
        assert_eq!(read(&w.root.join("a.md")), "new");
    }

    #[test]
    fn replace_that_cannot_recycle_keeps_the_old_file_and_copies_nothing() {
        let mut w = workspace();
        w.os.full = true;
        write(&w.outside.join("a.md"), "new");
        write(&w.root.join("a.md"), "old");
        let paths = dropped(&w, &[&w.outside.join("a.md")]);
        let answers = [ClashAnswer {
            name: "a.md".into(),
            answer: Answer::Replace,
        }];
        let report = copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("report");
        assert_eq!(report.failed.len(), 1);
        assert!(report.copied.is_empty());
        assert_eq!(read(&w.root.join("a.md")), "old");
    }

    #[test]
    fn keep_both_numbers_files_before_the_extension_and_folders_and_dotfiles_at_the_end() {
        let w = workspace();
        write(&w.root.join("note.md"), "0");
        write(&w.root.join("note (2).md"), "0");
        write(&w.root.join(".env"), "0");
        write(&w.root.join("v1.2/x"), "0");
        for name in ["note.md", ".env"] {
            write(&w.outside.join(name), "new");
        }
        write(&w.outside.join("v1.2/y"), "new");
        let paths = dropped(
            &w,
            &[
                &w.outside.join("note.md"),
                &w.outside.join(".env"),
                &w.outside.join("v1.2"),
            ],
        );
        let answers: Vec<ClashAnswer> = ["note.md", ".env", "v1.2"]
            .iter()
            .map(|name| ClashAnswer {
                name: (*name).into(),
                answer: Answer::KeepBoth,
            })
            .collect();
        copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("copied");
        assert_eq!(read(&w.root.join("note (3).md")), "new");
        assert_eq!(read(&w.root.join(".env (2)")), "new");
        assert_eq!(read(&w.root.join("v1.2 (2)/y")), "new");
    }

    #[test]
    fn copying_a_file_onto_itself_never_replaces_it() {
        let w = workspace();
        write(&w.root.join("a.md"), "mine");
        let paths = dropped(&w, &[&w.root.join("a.md")]);
        let answers = [ClashAnswer {
            name: "a.md".into(),
            answer: Answer::Replace,
        }];
        copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("copied");
        assert_eq!(read(&w.root.join("a.md")), "mine");
        assert_eq!(read(&w.root.join("a (2).md")), "mine");
        assert!(w.os.trashed().is_empty());
    }

    #[test]
    fn a_folder_cannot_be_copied_into_itself() {
        let w = workspace();
        write(&w.root.join("dir/a.md"), "a");
        let paths = dropped(&w, &[&w.root.join("dir")]);
        let report = copy_into(&w.state, &w.os, &w.root.join("dir"), &paths, &[]).expect("report");
        assert_eq!(report.failed.len(), 1);
        assert!(report.copied.is_empty());
        assert_eq!(fs::read_dir(w.root.join("dir")).expect("dir").count(), 1);
    }

    #[test]
    fn a_file_and_a_folder_cannot_replace_each_other() {
        let w = workspace();
        write(&w.outside.join("x"), "file");
        fs::create_dir_all(w.root.join("x")).expect("folder x");
        write(&w.root.join("x/inside.md"), "inside");
        let paths = dropped(&w, &[&w.outside.join("x")]);
        let answers = [ClashAnswer {
            name: "x".into(),
            answer: Answer::Replace,
        }];
        let report = copy_into(&w.state, &w.os, &w.root, &paths, &answers).expect("report");
        assert_eq!(report.failed.len(), 1);
        assert!(w.os.trashed().is_empty());
        assert_eq!(read(&w.root.join("x/inside.md")), "inside");
    }

    #[test]
    fn links_are_left_out_of_a_copy_and_never_followed() {
        let w = workspace();
        write(&w.outside.join("tree/a.md"), "a");
        write(&w.outside.join("elsewhere/secret.md"), "s");
        platform::make_folder_link(&w.outside.join("elsewhere"), &w.outside.join("tree/link"))
            .expect("a link");
        let paths = dropped(&w, &[&w.outside.join("tree")]);
        let report = copy_into(&w.state, &w.os, &w.root, &paths, &[]).expect("copied");
        assert_eq!(report.links_left, 1);
        assert_eq!(read(&w.root.join("tree/a.md")), "a");
        assert!(!w.root.join("tree/link").exists());
        assert!(!w.root.join("tree/link/secret.md").exists());
    }

    #[test]
    fn drop_paths_only_a_path_no_drop_delivered_is_refused_for_every_copy_call() {
        let w = workspace();
        write(&w.outside.join("a.md"), "a");
        write(&w.outside.join("b.md"), "b");
        let delivered = dropped(&w, &[&w.outside.join("a.md")]);
        let never = vec![as_text(&w.outside.join("b.md"))];
        assert_eq!(
            copy_clashes(&w.state, &w.root, &never)
                .expect_err("never")
                .kind(),
            "not-allowed"
        );
        assert_eq!(
            copy_into(&w.state, &w.os, &w.root, &never, &[])
                .expect_err("never")
                .kind(),
            "not-allowed"
        );
        let mixed = [delivered[0].clone(), never[0].clone()].to_vec();
        assert!(copy_into(&w.state, &w.os, &w.root, &mixed, &[]).is_err());
        assert!(
            !w.root.join("a.md").exists(),
            "a refused request copies nothing at all"
        );
    }

    #[test]
    fn a_copy_into_a_folder_outside_the_roots_is_refused() {
        let w = workspace();
        write(&w.outside.join("a.md"), "a");
        let paths = dropped(&w, &[&w.outside.join("a.md")]);
        let other = w.outside.join("other");
        fs::create_dir_all(&other).expect("other");
        assert_eq!(
            copy_into(&w.state, &w.os, &other, &paths, &[])
                .expect_err("outside")
                .kind(),
            "not-allowed"
        );
        assert!(!other.join("a.md").exists());
    }

    #[test]
    fn a_failed_copy_reports_what_was_copied_before_it_stopped() {
        let w = workspace();
        write(&w.outside.join("tree/a.md"), "a");
        write(&w.outside.join("tree/z.md"), "z");
        // A file another program holds open without sharing cannot be read, so its copy fails.
        let Some(_held) = platform::hold_exclusively(&w.outside.join("tree/z.md")) else {
            return;
        };
        let paths = dropped(&w, &[&w.outside.join("tree")]);
        let report = copy_into(&w.state, &w.os, &w.root, &paths, &[]).expect("report");
        assert!(report.copied.is_empty());
        assert_eq!(report.failed.len(), 1);
        assert!(
            report.failed[0]
                .message
                .contains("copied before it stopped"),
            "{}",
            report.failed[0].message
        );
        assert_eq!(
            read(&w.outside.join("tree/a.md")),
            "a",
            "the source is untouched"
        );
    }
}
