import type { Endings } from '@/lib/endings'
import type { LinksOnRename } from '@/lib/settings'
import type { FollowedLink, LinkInfo, LinkProblem } from './links'
import type { IndexStatus } from './indexStatus'
import type { FileBranch, GitReport } from './git'
import type { QuickOpenAnswer } from './quickOpen'
import type { HeadingRenamePlan, HeadingRenameReport } from './headingRename'
import type { ReferencesFound } from './references'
import type { RewriteBuffer, RewriteChange, RewriteDone, RewritePlanned } from './rewrite'
import type { OutlineAnswer, OutlineRequest, WorkspaceHeadingsAnswer } from './outline'
import type { SearchBatch, SearchRequest, SearchSummary } from './search'
import type { WindowGeometry } from './windowGeometry'
import type {
  ClashAnswer,
  CopyClash,
  CopyReport,
  DeleteProgress,
  DeleteReport,
  DroppedItem,
  LaunchedItem,
  FileDragEvent,
  FileKind,
  ImageInfo,
  Moved,
  TreeEntry,
} from './workspace'

/** What the perf harness asked this run to do. Mirrors the Rust `PerfConfig`. */
export interface PerfConfig {
  scenario: string
  fixturesDir: string
  /** JSON text from the harness. */
  params: string
  /** Wall-clock ms when Rust first ran. */
  rustStartedMs: number
}

/** A file drag over the window, as the OS reports it. Positions are what Tauri hands over. */
export interface PerfDragDrop {
  type: 'enter' | 'over' | 'drop' | 'leave'
  position?: { x: number; y: number }
  paths?: string[]
}

/** The bridge to the harness. Only perf builds have one. */
export interface PerfHost {
  config(): Promise<PerfConfig>
  /** Hands the result to the harness, which quits the app. */
  report(json: string): Promise<void>
  /** Hands a result to the harness and keeps running, so the harness can kill the app where it stands. */
  ready(json: string): Promise<void>
  /** Lets the page open a file without the native dialog. */
  grantFile(path: string): Promise<void>
  /** Makes a folder a workspace root without the native dialog, so a scan can read it. */
  grantRoot(path: string): Promise<void>
  /** Waits until the workspace index has nothing left to read; says how many files it holds. */
  indexIdle(): Promise<{ files: number; waitedMs: number }>
  /** How many files the index holds right now, and whether it is reading. Does not wait. */
  indexState(): Promise<{
    files: number
    indexing: boolean
    /** Walks finished so far, and the milliseconds Rust has spent walking, the running walk included. */
    walks: number
    walkingMs: number
  }>
  /** Starts reading a root again, as the reconcile at start does. Use `indexIdle` to wait for it. */
  indexReconcile(path: string): Promise<void>
  /** Writes the index's cache files now, so the next launch finds them. */
  indexFlush(): Promise<void>
  /** P0 lab: the URL that serves a local file through the asset protocol. */
  assetUrl(path: string): string
  /** P0 lab: grows the asset protocol scope while the app runs. */
  allowAssetDirectory(path: string): Promise<void>
  /** P0 lab: maximizes or restores the window. */
  toggleMaximize(): Promise<void>
  /** P0 lab: starts an OS window drag from the page's own title bar. */
  startDragging(): Promise<void>
  /** P0 lab: file drag events from the OS. Returns the function that stops listening. */
  onDragDrop(handler: (event: PerfDragDrop) => void): Promise<() => void>
}

/** The caption buttons of the custom title bar. The window has no native frame. */
export interface WindowControls {
  minimize(): Promise<void>
  /** Maximizes the window, or restores it when it is already maximized. */
  toggleMaximize(): Promise<void>
  close(): Promise<void>
  isMaximized(): Promise<boolean>
  /** Enters or leaves OS fullscreen mode. */
  setFullscreen(fullscreen: boolean): Promise<void>
  isFullscreen(): Promise<boolean>
  /** Tells the handler each time the window is maximized or restored. Returns the stop function. */
  onMaximizedChange(handler: (maximized: boolean) => void): Promise<() => void>
  /** Tells the handler each time the window is moved or resized. Returns the stop function. */
  onGeometryChange(handler: () => void): Promise<() => void>
}

/** Why a document cannot be saved. Mirrors the Rust `ReadOnlyReason`. */
export type ReadOnlyReason = 'unsupported-encoding' | 'not-round-trippable'

/** An open document as Rust sees its file now, without loading it. */
export interface HeldDocument {
  readonly id: number
  /** Hash of the bytes now on disk. */
  readonly hash: string
  /** Why that content cannot be loaded, or null when it can. */
  readonly refused: string | null
}

/** A file as Rust opened it: decoded text with a plain newline as its only break, and the ending of every break. */
export interface OpenedFile {
  /** Rust's id for the open document. Saves and closes name the document by it. */
  readonly id: number
  /** The path as people read it, with symlinks resolved. */
  readonly path: string
  readonly name: string
  readonly encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'unsupported'
  readonly bom: boolean
  readonly readOnly: ReadOnlyReason | null
  /** The size on disk, in bytes. */
  readonly size: number
  /** Hash of the bytes as read, 32 hex digits. */
  readonly hash: string
  readonly text: string
  readonly endings: Endings
  /** How the file opens: Markdown in the live editor, anything else as plain source. */
  readonly kind: FileKind
}

/** What a save wrote. */
export interface SavedFile {
  /** Hash of the bytes now on disk. */
  readonly hash: string
  readonly size: number
}

/** An image that changed name on its way from a draft folder to the saved file's folder. */
export interface RenamedImage {
  readonly from: string
  readonly to: string
}

/** What a new untitled tab gets from the host. */
export interface NewUntitled {
  readonly id: number
  /** Where its images go: its own folder under the app's data folder, made with the first image. */
  readonly draftFolder: string
}

/** What Save As wrote: the file the document now has. */
export interface SavedAs {
  /** The path as people read it, with symlinks resolved. */
  readonly path: string
  readonly name: string
  /** Hash of the bytes now on disk, 32 hex digits. */
  readonly hash: string
  readonly size: number
  readonly kind: 'markdown' | 'text' | 'image'
  readonly encoding: 'utf-8' | 'utf-16le' | 'utf-16be'
  readonly bom: boolean
  /**
   * Draft images that got another name beside the file because theirs was taken there. The text
   * that was written already links to the new names; the page makes the same change to its own.
   */
  readonly renamedImages: readonly RenamedImage[]
  /**
   * The folder those images are in beside the file: `assets`, or what `images.pasteFolder` said
   * when the file was saved. Their links in the written text point there already.
   */
  readonly imagesFolder: string
}

/**
 * The settings Rust acts on by itself. The page sends them after it has validated the file, and
 * Rust checks them again before it uses one.
 */
export interface AppliedSettings {
  /** Where a pasted or copied image goes, relative to its document's folder. */
  readonly pasteFolder: string
  readonly recentFiles: number
  readonly recentFolders: number
  /** The folder names the workspace index skips, in place of the built-in list. */
  readonly excludedFolders: readonly string[]
  /** Whether Rust may run git to read the status of the files under a workspace folder. */
  readonly gitEnabled: boolean
  /** The full path of the git program, or empty to find it. */
  readonly gitPath: string
  /** Whether the developer tools may open: Toggle Developer Tools (F12) turns it on first. */
  readonly devtools: boolean
}

/** One file of the themes folder: its name without `.json`, and its text or why it has none. */
export interface ThemeFileEntry {
  readonly name: string
  readonly text: string | null
  readonly error: string | null
}

/** One file of the font-presets folder: its name without `.json`, and its text or why it has none. */
export type FontPresetFileEntry = ThemeFileEntry

/** What the page suggests the save dialog shows. */
export interface SaveAsHint {
  /** The file name to suggest. */
  readonly name: string
  /** The folder to start in, or null to leave it to the system. */
  readonly folder: string | null
}

/** What a dropped picture came to. */
export interface DroppedImage {
  /** The path to write in the document, relative to its folder, with `/` as the separator. */
  readonly link: string
  /** True when the file was copied into the images folder, false when it is linked where it lies. */
  readonly copied: boolean
}

/** An image Rust saved for a document. */
export interface PastedImage {
  /** The file's name inside the images folder. */
  readonly name: string
  /** The path to write in the document, relative to its folder, with `/` as the separator. */
  readonly link: string
}

/** The Open Recent lists, newest first. */
export interface RecentLists {
  readonly files: readonly string[]
  readonly folders: readonly string[]
}

/**
 * A change another program made to the file of an open document. Never raised for the app's own
 * saves: Rust compares the content on disk with what the document last read or wrote.
 */
export interface DiskChange {
  /** Rust's id for the document. */
  readonly id: number
  /** Hash of the content now on disk, 32 hex digits. */
  readonly hash: string
}

/** Everything the UI needs from the machine. Implemented once per runtime. */
export interface Host {
  readonly kind: 'tauri' | 'browser'
  /** The OS name, as reported by the platform layer. */
  platformName(): Promise<string>
  /** Shows the window. It starts hidden so launch never flashes a blank frame. */
  showWindow(): Promise<void>
  /**
   * The window's normal bounds and whether it is maximised now, or null before the window has
   * reported any. A maximised window gives the bounds it returns to, not the whole screen.
   */
  windowGeometry(): Promise<WindowGeometry | null>
  /**
   * Puts the window where a saved geometry says, fitted to the monitors there are now (one that
   * lies on none is centred on a monitor, one too big is reduced, none goes below the minimum
   * size). Call it before `showWindow`.
   */
  restoreWindow(geometry: WindowGeometry): Promise<void>
  /**
   * Scales the whole window to `percent` (100 is the normal size). The web view does it, so text
   * measuring and pointer positions stay right at any level.
   */
  setZoom(percent: number): Promise<void>
  readonly windowControls: WindowControls
  /** A file's bytes, untouched. They cross as raw binary, never as JSON. */
  readFile(path: string): Promise<ArrayBuffer>
  /**
   * Shows the open dialog and returns the files chosen, which is also what lets Rust open them.
   * Empty when the user cancels.
   */
  pickFiles(): Promise<string[]>
  /**
   * Shows the open dialog for a program (the Git program in Settings) and returns the path chosen,
   * or null when the user cancels. It grants no access to the file: the path is only text.
   */
  pickExecutable(): Promise<string | null>
  /**
   * Opens a file the user chose. Opening the same file again returns the same document id.
   * `remember` puts the file on the Open Recent list, for a file the user chose to open; a
   * restored session does not pass it. Rejects with `binary-file` or `too-large` for a file that is
   * not opened as text.
   */
  openFile(path: string, remember?: boolean): Promise<OpenedFile>
  /**
   * The open document that has this file, or null when none has: for a file `openFile` refused, which
   * may be open from before it grew or turned binary. Records nothing.
   */
  heldDocument(path: string): Promise<HeldDocument | null>
  /**
   * Gives a new untitled tab its document id and its draft folder. The document has no file until
   * `saveAs`. `number` is the one in its name (`Untitled-3`), which keys the folder: a restored tab
   * brings its number back and finds its images. Rejects with `invalid` for a number that another
   * open untitled document has.
   */
  newUntitled(number: number): Promise<NewUntitled>
  /**
   * Removes the draft folders that no untitled tab holds: the numbers in `keep` and those of every
   * untitled document open now stay. Call it once the last session is back, never before. Resolves
   * to how many folders went.
   */
  sweepDrafts(keep: readonly number[]): Promise<number>
  /**
   * Shows the save dialog and writes the document into the file the user chooses: the first save of
   * an untitled document, or Save As. Granting the chosen file happens in the host, never on the
   * page's say-so. The document then has that file; the original of a Save As is not touched, and a
   * file in an encoding Flitmark cannot write is written as UTF-8. Resolves to null when the user
   * cancels. The images of an untitled document are copied beside the file first, so its links
   * resolve at once; a name taken there is not overwritten, and `renamedImages` says which links
   * the written text already has changed. Rejects with `invalid` for a file open in another tab or
   * inside the app's draft folder, `exists` for a name the dialog
   * could not have asked about, and `read-only` when asked to replace an unwritable original.
   */
  saveAs(id: number, text: string, endings: Endings, hint: SaveAsHint): Promise<SavedAs | null>
  /** Whether the file of an open document is still on disk. */
  documentExists(id: number): Promise<boolean>
  /** The Open Recent lists: files and folders the user opened, with those that are gone dropped. */
  recentList(): Promise<RecentLists>
  /** Empties the Open Recent lists. */
  recentClear(): Promise<void>
  /** Lets the page open a file on the Open Recent list. Rejects with `not-allowed` for any other path. */
  recentOpenFile(path: string): Promise<string>
  /** Makes a folder on the Open Recent list a workspace root again. Rejects with `not-allowed` for any other path. */
  recentOpenFolder(path: string): Promise<string>
  /** Writes the text and endings into an open document, by its id. */
  saveFile(id: number, text: string, endings: Endings): Promise<SavedFile>
  /** Tells Rust the document has no tab left. */
  closeDocument(id: number): Promise<void>
  /**
   * Reads an open document's file again. Rust then counts the document as in step with what it
   * read, so the page decides what to do with it: show it, or only remember it as the disk's.
   * Rejects as `openFile` does for a file that can no longer be loaded.
   */
  reloadDocument(id: number): Promise<OpenedFile>
  /**
   * Counts a file that cannot be loaded as the one an open document is in step with, so that the
   * next save replaces it. Resolves to its hash; rejects with `invalid` for a file that can be loaded.
   */
  keepOverDisk(id: number): Promise<string>
  /**
   * Calls `onChange` for each change another program makes to the file of an open document.
   * Returns the function that stops listening. Only one listener is live at a time.
   */
  watchChanges(onChange: (change: DiskChange) => void): Promise<() => void>
  /** The last run's session snapshot as the JSON text the page wrote, or null on a first start. Grants the files that run had open. */
  loadSession(): Promise<string | null>
  /** Replaces the session snapshot on disk. Resolves once it is safely written. */
  writeSession(json: string): Promise<void>
  /**
   * Keeps text that could not be put back in a tab, in a file of its own. Resolves to where it went.
   * For the text of an untitled document, `untitled` is its number: the images its text links to
   * are kept beside the file, since its draft folder goes when the document is closed.
   */
  recoverBuffer(name: string, text: string, untitled?: number): Promise<string>
  /**
   * Calls `onClose` when the user closes the window, instead of the window closing. The page then
   * writes the session and calls `quitApp`. Only one listener is live at a time.
   */
  watchClose(onClose: () => void): Promise<void>
  /** Ends the app. */
  quitApp(): Promise<void>
  /**
   * The address the webview loads a file on disk from, for an image next to a document. Rust must
   * have allowed the file's folder first, which it does when it opens the document.
   */
  assetUrl(path: string): string
  /**
   * Where a link written in a document leads, from Rust's link guard. Opens and grants nothing.
   * `href` is the target exactly as written; the folder comes from Rust's record of the document.
   */
  describeLink(id: number, href: string): Promise<LinkInfo>
  /**
   * Follows a link written in a document. Web and mail links and images open at once; a Markdown
   * file becomes openable and its path comes back; any other file opens in its default app only
   * with `confirmed`, and rejects with kind `needs-confirmation` without it. A refused target
   * rejects with kind `link-refused`, a missing one with `not-found`.
   */
  followLink(id: number, href: string, confirmed: boolean): Promise<FollowedLink>
  /**
   * For each target written in a document, whether it is a relative path to a file that is not
   * there. At most 500 targets per call. Opens and grants nothing.
   */
  checkLinks(id: number, hrefs: readonly string[]): Promise<boolean[]>
  /**
   * For each target written in a document, returns whether its file is missing or its cross-file
   * `#anchor` heading does not exist in the target Markdown file (respecting unsaved open buffers).
   */
  checkLinkProblems(
    id: number,
    hrefs: readonly string[],
    buffers: readonly RewriteBuffer[],
  ): Promise<(LinkProblem | null)[]>
  /**
   * Returns the resolved display path if `href` is a missing relative Markdown link strictly inside
   * an open workspace root, or null otherwise.
   */
  canCreateMissingLink(id: number, href: string): Promise<string | null>
  /**
   * Creates a missing relative Markdown link target inside an open workspace root (including any
   * missing parent folders inside that root), grants it, and returns its display path.
   */
  createMissingLink(id: number, href: string): Promise<string>
  /**
   * Shows the system's folder dialog and makes the chosen folder a workspace root, which is also
   * what lets Rust list and open files inside it. Resolves to the folder, or null when cancelled.
   */
  openFolder(): Promise<string | null>
  /**
   * The workspace roots the last run left, in order, granted again. Rust keeps this list itself,
   * so a session snapshot cannot add a root. Called once at startup.
   */
  loadWorkspace(): Promise<string[]>
  /** Takes a folder out of the workspace and revokes the page's access to it. */
  removeRoot(path: string): Promise<void>
  /** Lists one folder inside a workspace root: folders first, then files, each in name order. */
  listDir(path: string): Promise<TreeEntry[]>
  /**
   * Calls `onChange` with a folder each time its listing went out of date. Rust watches only the
   * folders `watchFolders` last named. Returns the function that stops listening; one listener is
   * live at a time.
   */
  watchTree(onChange: (folder: string) => void): Promise<() => void>
  /** Says which folders the sidebar has open, so only those are watched. Replaces the last set. */
  watchFolders(paths: readonly string[]): Promise<void>
  /**
   * Calls `onStatus` with how the workspace index is doing, straight away with where it stands and
   * then at each change: reading a folder (and how far along), and which folders hit the file
   * limit. Returns the function that stops listening; one listener is live at a time.
   */
  watchIndex(onStatus: (status: IndexStatus) => void): Promise<() => void>
  /**
   * Calls `handler` for each step of a file drag from the OS over the window, with positions in
   * page pixels. Returns the function that stops listening.
   */
  onFileDrag(handler: (event: FileDragEvent) => void): Promise<() => void>
  /** Says what each dropped path is. Rejects with `not-allowed` unless a native drop delivered every path. */
  describeDrop(paths: readonly string[]): Promise<DroppedItem[]>
  /**
   * Lets the page open the files of a native drop, and says what each is. Rejects with
   * `not-allowed`, granting nothing, unless a native drop delivered every path.
   */
  openDropped(paths: readonly string[]): Promise<DroppedItem[]>
  /** What a file the page may read opens as. Rejects with `not-allowed` for any other path. */
  fileKind(path: string): Promise<FileKind>
  /**
   * Checks that an image may be shown, lets the image protocol serve that one file, and says how
   * big it is. Rejects with `not-allowed` for a path the page was never given, and `invalid` for
   * a file that is not an image.
   */
  imageInfo(path: string): Promise<ImageInfo>
  /** Says that no tab shows this image any more, so the next session does not grant it again. */
  imageClosed(path: string): Promise<void>
  /**
   * Saves an image pasted into an open document, in the `assets` folder next to its file, and says
   * where it went. The page names no path: `stamp` is its local time (`YYYYMMDD-HHMMSS`) for the
   * file name, a taken name gets `-2`, `-3`, and the type comes from the bytes. Rejects with
   * `invalid` for bytes that are not a PNG, JPEG, GIF or WebP image and for a document with no file,
   * `read-only` for a document that cannot be edited, and `not-open` for an id Rust does not have.
   */
  savePastedImage(id: number, bytes: ArrayBuffer, stamp: string): Promise<PastedImage>
  /**
   * Handles a picture dropped onto the text of an open document: `path` must be one a native drop
   * delivered. Rust links a file inside the document's workspace folder where it lies, and copies
   * any other into `assets` (named like a paste, from `stamp`) and links the copy. Rejects with
   * `not-allowed` for a path no drop delivered, `invalid` for a file that is not an image and for a
   * document with no file, and `read-only` and `not-open` as `savePastedImage` does.
   */
  dropImage(id: number, path: string, stamp: string): Promise<DroppedImage>
  /**
   * The same for a picture dragged from the sidebar: `path` is a file the page may already read, in
   * place of one a native drop delivered.
   */
  linkImage(id: number, path: string, stamp: string): Promise<DroppedImage>
  /**
   * The files and folders the app was launched with since the last call, by the command line or by
   * Explorer, each handed over once. Rust has granted them; the page cannot name one.
   */
  takeLaunches(): Promise<LaunchedItem[]>
  /**
   * Calls `onLaunch` each time a launch brought something to take, and at once when some already
   * waits. One listener is live at a time.
   */
  watchLaunches(onLaunch: () => void): Promise<void>
  /** Makes a dropped folder a workspace root. Rejects with `not-allowed` for a path no drop delivered. */
  addDroppedRoot(path: string): Promise<string>
  /**
   * Makes an empty file in a folder of the workspace and resolves to its path. Rejects with kind
   * `exists` when the name is taken and `invalid` when it cannot be a name.
   */
  createFile(parent: string, name: string): Promise<string>
  /** Like `createFile`, for a folder. */
  createFolder(parent: string, name: string): Promise<string>
  /**
   * Renames a file or folder of the workspace. Open documents under it follow the file: the answer
   * lists them, and a later save by id writes the new path. Never touches a workspace root, and
   * rejects for a folder that holds one.
   */
  renameEntry(path: string, newName: string): Promise<Moved>
  /**
   * Moves a file or folder into another folder of the workspace; a folder never into itself, and
   * not one that holds a workspace folder.
   */
  moveEntry(path: string, into: string): Promise<Moved>
  /**
   * Checks a rename or move the way the move itself will, without reading any file for links:
   * resolves to true when something would move, false for the same name or folder. Rejects for the
   * reasons `renameEntry` and `moveEntry` do.
   */
  rewriteCheck(path: string, change: RewriteChange): Promise<boolean>
  /**
   * What the environment (`FLITMARK_LINKS_ON_RENAME`) says a rename or move does about links, or null
   * when it says nothing the page can use. A launch-time override: while it is set it wins over
   * `settings.json`, and the Links row of the settings screen shows it read-only.
   */
  linksOnRenameOverride(): Promise<LinksOnRename | null>
  /**
   * The text of `settings.json` in the app's data folder, or null when there is no file yet. The
   * file is always that one: the page names no path, so nothing in an opened folder can stand in
   * for it. Rejects with `invalid` for a file that is not UTF-8 text or is over 1 MB.
   */
  settingsRead(): Promise<string | null>
  /** Replaces `settings.json` with the text, atomically: the old file stays whole until the new one is written. */
  settingsWrite(text: string): Promise<void>
  /**
   * Calls `onChange` each time `settings.json` changes on disk, whoever changed it, this page's own
   * writes included. Returns the function that stops listening; one listener is live at a time.
   */
  watchSettings(onChange: () => void): Promise<() => void>
  /**
   * Makes `settings.json` when it is missing, lets the page open it as a tab, and resolves to its
   * path. It grants that one file and nothing else.
   */
  settingsFile(): Promise<string>
  /**
   * Tells Rust the settings it acts on itself (`AppliedSettings`). Rejects with `invalid`, and
   * applies none of them, if Rust disagrees with the page about one. A changed exclusion list
   * makes the open folders' indexes walk again.
   */
  settingsApply(values: AppliedSettings): Promise<void>
  /**
   * `keybindings.json`, the way `settings.json` is kept: its text in the app's data folder (null
   * when there is no file yet), replaced atomically, heard when it changes, and made and granted so
   * it can open as a tab. The page names no path for any of them.
   */
  keybindingsRead(): Promise<string | null>
  keybindingsWrite(text: string): Promise<void>
  watchKeybindings(onChange: () => void): Promise<() => void>
  keybindingsFile(): Promise<string>
  /**
   * The user theme files, `themes/<name>.json` in the app's data folder, by name: each with its
   * text, or the reason it has none (too big, not UTF-8, a name that is not allowed). The page names
   * no folder, so a workspace cannot supply a theme. A missing folder is an empty list.
   */
  themesRead(): Promise<ThemeFileEntry[]>
  /** The text of one theme file, or null when it is not there. Rejects with `invalid` for a name that is not allowed. */
  themeRead(name: string): Promise<string | null>
  /**
   * Writes one theme file, atomically. With `create` it makes a new file and rejects with `exists`
   * rather than replace one; without it, it replaces a file that is there and never makes one.
   */
  themeWrite(name: string, text: string, create: boolean): Promise<void>
  /**
   * Gives a theme file another name. Rejects with `exists` when the new name is taken (nothing is
   * replaced), `not-found` when the old file is gone and `invalid` for a name that is not allowed.
   */
  themeRename(from: string, to: string): Promise<void>
  /**
   * Moves a theme file to the Recycle Bin. It never deletes for good: with no bin it rejects and the
   * file stays. `not-found` when the file is gone.
   */
  themeDelete(name: string): Promise<void>
  /** Calls `onChange` each time a theme file is added, changed or removed, whoever did it. */
  watchThemes(onChange: () => void): Promise<() => void>
  /** Makes the themes folder when it is missing and shows it in the file manager. */
  themesFolderOpen(): Promise<void>
  /** Every user font preset file in `font-presets/<name>.json` of the app data folder. */
  fontPresetsRead(): Promise<FontPresetFileEntry[]>
  /** The text of one font preset file, or null when missing. */
  fontPresetRead(name: string): Promise<string | null>
  /** Writes one font preset file atomically (`create` refuses to overwrite). */
  fontPresetWrite(name: string, text: string, create: boolean): Promise<void>
  /** Renames a font preset file without replacing another file. */
  fontPresetRename(from: string, to: string): Promise<void>
  /** Moves a font preset file to the Recycle Bin. */
  fontPresetDelete(name: string): Promise<void>
  /** Calls `onChange` each time a font preset file is added, changed or removed. */
  watchFontPresets(onChange: () => void): Promise<() => void>
  /** Makes the font-presets folder when missing and shows it in the file manager. */
  fontPresetsFolderOpen(): Promise<void>
  /**
   * Opens the developer tools. Rejects with `not-allowed` while the `devtools` setting is off.
   * Turning the setting off through `settingsApply` closes them.
   */
  devtoolsOpen(): Promise<void>
  /** Closes the developer tools window of this app, if there is one. */
  devtoolsClose(): Promise<void>
  /** Whether the developer tools window is open now, however it was opened or closed. */
  devtoolsShown(): Promise<boolean>
  /**
   * Checks a rename or move and reads the workspace for the links it would change, without
   * changing anything. `onProgress` hears how many files were read so far. `buffers` are the open
   * documents with unsaved edits: their text is read instead of the file's. Rejects for the
   * reasons `renameEntry` and `moveEntry` do, before reading anything.
   */
  rewritePlan(
    path: string,
    change: RewriteChange,
    buffers: readonly RewriteBuffer[],
    onProgress: (scanned: number) => void,
  ): Promise<RewritePlanned>
  /**
   * Does the rename or move a plan was made for and rewrites the links. Open documents are not
   * written: `buffers` carries the text of every one the page holds edits in now, and the answer
   * says what to change in each and which to reload. Rejects with `invalid` for a plan that is
   * out of date.
   */
  rewriteMove(token: number, buffers: readonly RewriteBuffer[]): Promise<RewriteDone>
  /** Stops a scan that `rewritePlan` is running; it then answers `cancelled`. */
  rewriteCancel(): Promise<void>
  /** Forgets a plan the user said no to. */
  rewriteDiscard(token: number): Promise<void>
  /**
   * The best `limit` files of the open folders for what was typed in Ctrl+P, from the workspace
   * index Rust keeps up to date. Nothing is read from the disk to answer.
   */
  quickOpenQuery(query: string, limit: number): Promise<QuickOpenAnswer>
  /**
   * Sends several files and folders of the workspace to the Recycle Bin as one operation.
   * `onProgress` hears each phase. What stayed, and anything removed for good, is in the answer.
   * Rejects with nothing deleted for a path outside the workspace, a workspace folder or a folder
   * that holds one, or while another delete runs.
   */
  deleteEntries(
    paths: readonly string[],
    onProgress: (progress: DeleteProgress) => void,
  ): Promise<DeleteReport>
  /**
   * Removes files and folders of the workspace for good, without the Recycle Bin. A link goes
   * itself and what it leads to stays. `deleted` in the answer is what is gone. Rejects as
   * `deleteEntries` does.
   */
  deletePermanently(
    paths: readonly string[],
    onProgress: (progress: DeleteProgress) => void,
  ): Promise<DeleteReport>
  /** Stops the delete that is running, if it has not started to move anything. */
  deleteCancel(): Promise<void>
  /** Shows a file or folder in the system's file manager, selected. */
  revealEntry(path: string): Promise<void>
  /**
   * The installed font families, each once and sorted, for the font fields in Settings. Reading the
   * system's font folders takes a moment, so ask when a field first opens and keep the answer.
   */
  listFontFamilies(): Promise<readonly string[]>
  /**
   * What git says about the files under a workspace root, for the colors of the tree: the
   * repositories found and one entry per new, changed or ignored path. `folders` are the folders the
   * tree has open, whose children are also checked for a repository. Resolves to an empty report
   * when git is off, missing or fails, or the root is in no repository; rejects only for a path
   * that is not an open root.
   */
  gitStatus(root: string, folders: readonly string[]): Promise<GitReport>
  /**
   * The repository that holds the file of an open document, with its branch (the short commit id
   * for a detached HEAD) read from HEAD alone. A repository in `known`, whose status the page has,
   * is only named, and nothing is started for it. Null for a document with no file, a file in no
   * repository, and while git is off or missing. Gives no access to anything.
   */
  gitBranch(id: number, known: readonly string[]): Promise<FileBranch | null>
  /** Opens a folder itself in the system's file manager. A file is refused. */
  showFolder(path: string): Promise<void>
  /**
   * Starts a native drag of files and folders of the workspace out of the window, as copies, and
   * answers when it ends: true when they were dropped somewhere, false when it was cancelled. The
   * paths must all lie inside a workspace folder, or nothing starts.
   */
  dragOut(paths: readonly string[]): Promise<boolean>
  /**
   * Every link in the open folders that leads to `path`, by file and line, read with the rule a
   * rename uses. `buffers` are the open documents with unsaved edits: their text is read instead of
   * the file's.
   */
  findReferences(path: string, buffers: readonly RewriteBuffer[]): Promise<ReferencesFound>
  /** Counts `#slug` links pointing at the heading on `line` (1-based) in document `id`. */
  planHeadingRename(
    id: number,
    line: number,
    buffers: readonly RewriteBuffer[],
  ): Promise<HeadingRenamePlan>
  /**
   * Rewrites `#slug` links pointing at the renamed heading across open buffers (returning UTF-16
   * edits) and closed workspace files (atomically preserving encoding and line endings).
   */
  applyHeadingRename(
    id: number,
    line: number,
    afterActiveText: string,
    buffers: readonly RewriteBuffer[],
  ): Promise<HeadingRenameReport>
  /**
   * Searches the text of every file in the open folders. Hits arrive through `onBatch`, at most
   * every 50 ms, and the answer says how the search ended. A search with a higher id stops the one
   * running; so does `searchCancel`. `buffers` are the open documents with unsaved edits: their
   * text is read instead of the file's.
   */
  searchFolders(
    request: SearchRequest,
    buffers: readonly RewriteBuffer[],
    onBatch: (batch: SearchBatch) => void,
  ): Promise<SearchSummary>
  /** Stops the folder search that is running, if any; it still answers, with `stopped`. */
  searchCancel(): Promise<void>
  /**
   * The headings of one document for the outline panel: of `request.text` when the document has
   * edits not yet saved, otherwise of the file at `request.path`. Rejects for a path the user did
   * not open.
   */
  outlineScan(request: OutlineRequest): Promise<OutlineAnswer>
  /** Searches headings across all Markdown files in open workspace folders (issue #75). */
  workspaceHeadingsQuery(
    query: string,
    buffers: readonly RewriteBuffer[],
    limit: number,
  ): Promise<WorkspaceHeadingsAnswer>
  /** Puts text on the system clipboard. */
  writeClipboard(text: string): Promise<void>
  /**
   * The text on the system clipboard, or null when it holds none (an image, files, nothing). The
   * page cannot read it itself: the web view refuses `navigator.clipboard.readText()`, so Paste from
   * the menu and the palette asks the host. Ctrl+V does not come this way.
   */
  readClipboardText(): Promise<string | null>
  /**
   * Shows the folder that holds `settings.json` in the system's file manager, making the file first
   * when it does not exist yet, so the folder is never empty or missing.
   */
  openConfigFolder(): Promise<void>
  /** The version of the running app, as its package says. */
  appVersion(): Promise<string>
  /**
   * Opens Flitmark's own project page in the default browser. It takes no address: the one address
   * is fixed in the host, so the page cannot be made to open anything else through it.
   */
  openProjectPage(): Promise<void>
  /** Opens the project's releases page in the default browser. Its address is fixed in the host too. */
  openReleaseNotes(): Promise<void>
  /**
   * Opens an address of the Licenses dialog in the default browser. The host opens it only when
   * that exact `https` address is in the list built into the app, and rejects with `not-allowed`
   * for any other text, so the page cannot be made to open anything it did not ship with.
   */
  openLicenseLink(url: string): Promise<void>
  /**
   * Which names of a drop already exist in a folder, so the page can ask what to do about them,
   * each with why Replace would be refused where it would. Changes nothing. Rejects with
   * `not-allowed` unless a native drop delivered every path.
   */
  copyClashes(into: string, paths: readonly string[]): Promise<CopyClash[]>
  /**
   * Copies the paths of a native drop into a folder of the workspace. A name that is taken is
   * handled by its answer, and skipped when there is none: nothing is replaced unasked. A folder
   * that is or holds a workspace folder is not replaced, and is listed as failed.
   */
  copyDropped(
    into: string,
    paths: readonly string[],
    answers: readonly ClashAnswer[],
  ): Promise<CopyReport>
  /** Present only where the harness can drive the app. */
  readonly perf?: PerfHost
}
