import { watch } from 'vue'
import type { Text } from '@codemirror/state'
import { endingsOf } from '@/editor/lineEndings'
import { panelRect, restorePanelRect } from '@/features/diagramPanel/rect'
import { expandedFolderPaths, expandedPlaces, restoreWorkspace } from '@/features/tree/store'
import {
  currentWindowWidth,
  isSidebarPanel,
  restoreSidebar,
  setSidebarWidth,
  sidebarPanel,
  sidebarVisible,
  sidebarWidth,
  type SidebarPanel,
} from '@/workbench/sidebar'
import {
  refreshWindowShape,
  resetWindowShape,
  watchWindowShape,
  windowShape,
} from '@/workbench/windowShape'
import { parseWindowGeometry } from '@/platform/windowGeometry'
import type { WindowGeometry } from '@/platform'
import { endingsEqual, joinWithEndings, readEndings, type Endings } from '@/lib/endings'
import {
  DEFAULT_SETTINGS_CATEGORY,
  readSettingsCategory,
  type SettingsCategory,
} from '@/lib/settingsCategories'
import { getHost, type ImageInfo, type OpenedFile } from '@/platform'
import {
  allTabs,
  closeTab,
  createLayout,
  deserialize,
  serialize,
  type Layout,
  type TabId,
} from '@/workbench/splitTree'
import {
  openTabFor,
  restoreWorkbench,
  setTabParsing,
  tabRecord,
  tabRecordsVersion,
  tabsOfDocument,
  workbenchLayout,
} from '@/workbench/store'
import { clearLinks, linksVersion, linkTabs, partnerOf } from '@/workbench/tabLinks'
import { docIdOf, type TabRecord } from '@/workbench/tabs'
import type { Caret, Document } from './document'
import { patchDocMeta } from './meta'
import { isRefusal } from './refusal'
import {
  allDocuments,
  createUntitled,
  describe,
  discardUnused,
  documentById,
  onDocumentsTouched,
  openDocument,
} from './store'
import { noteUntitledNumber } from './untitled'
import { watchRenders } from './follower'
import { reportError, reportWarning } from '@/shell/toasts'

/**
 * Hot exit, page side. The session is one JSON snapshot: the layout, each tab's file and caret, and
 * every unsaved buffer. It is written to the data folder a short while after anything changes, and
 * once more when the window is asked to close, and read back before the first paint of the next
 * run. Rust writes the file atomically; this module decides what goes in it and when.
 */

/**
 * How long the session waits after the last change before it is written. A change that nothing
 * follows is on disk this long after it. Measured in P2-T6; see the Phase 2 decisions.
 */
export const JOURNAL_INTERVAL_MS = 1000

/**
 * The most the session waits when changes keep coming (typing without a pause of a full interval).
 * A write of a 1 MB buffer holds the page for several milliseconds; one a second during typing
 * moved the p95 work per key in a 1 MB file from 7 to 15 ms (measured in P7 with
 * `typing-outline-open-trusted`, journal on and off). It is also the most a force-kill can lose
 * while someone types without a pause.
 */
export const JOURNAL_MAX_WAIT_MS = 5000

const VERSION = 1

interface SnapshotTab {
  readonly id: TabId
  readonly path: string
  readonly caret: Caret
  /**
   * Present for a tab that is not a file: an image, which has no document and no caret, a new file,
   * or the Settings screen. A tab with no kind is a file.
   */
  readonly kind?: 'image' | 'untitled' | 'settings'
  /** For a new file's tab: the number in its name. */
  readonly untitled?: number
  /** For the Settings tab: the group of settings it shows. */
  readonly category?: SettingsCategory
  /**
   * For a tab of a file above the size limit: it is drawn rendered, and the parse that took was
   * seen to the end. A render under way is left out, so one the app dies in is not begun again.
   */
  readonly rendered?: true
  /**
   * For a Markdown file's tab, and a new file's, that is in raw source or in reading view; left out
   * for live preview, so a session from before views opens every tab in live (P9.2-T33).
   */
  readonly view?: 'source' | 'reading'
  /** The id of the tab this one is linked to, written on both of the pair. */
  readonly link?: TabId
}

/** Unsaved text, with the disk hash it was typed on top of. */
interface SnapshotBuffer {
  readonly path: string
  readonly base: string
  readonly text: string
  readonly endings: Endings
  /** For the text of a new file, which has no path: the number in its name. */
  readonly untitled?: number
}

// ---- writing -----------------------------------------------------------------------------------

/**
 * The JSON of one document's buffer, kept while its text, endings and base stay as they are. Text
 * is immutable, so the cache key is the text itself: a caret move or a layout change rebuilds the
 * small parts and reuses the large one.
 */
const bufferJson = new WeakMap<
  Text,
  { doc: Document; endings: Endings; base: string; json: string }
>()

function bufferOf(doc: Document): string {
  const master = doc.master
  const endings = endingsOf(master)
  const cached = bufferJson.get(master.doc)
  if (
    cached?.doc === doc &&
    cached.base === doc.diskHash &&
    endingsEqual(cached.endings, endings)
  ) {
    return cached.json
  }
  const buffer: SnapshotBuffer = {
    path: doc.path,
    base: doc.diskHash,
    text: master.doc.toString(),
    endings,
    ...(doc.untitledNumber === null ? {} : { untitled: doc.untitledNumber }),
  }
  const json = JSON.stringify(buffer)
  bufferJson.set(master.doc, { doc, endings, base: doc.diskHash, json })
  return json
}

/** The snapshot of the workbench as it is now, as JSON text. */
export function buildSnapshot(): string {
  // The Theme preview is a view of the Settings screen and is never brought back, so the layout is
  // written without it, and without the pane it was alone in (ISC-515).
  let layout = workbenchLayout.value
  for (const id of allTabs(layout)) {
    if (tabRecord(id)?.kind === 'themePreview') layout = closeTab(layout, id)
  }
  const tabs: SnapshotTab[] = []
  for (const id of allTabs(layout)) {
    const record = tabRecord(id)
    if (record?.kind === 'image') {
      tabs.push({ id, path: record.path, caret: { anchor: 0, head: 0 }, kind: 'image' })
      continue
    }
    if (record?.kind === 'settings') {
      tabs.push({
        id,
        path: '',
        caret: { anchor: 0, head: 0 },
        kind: 'settings',
        category: record.category,
      })
      continue
    }
    const docId = docIdOf(record)
    const doc = docId === undefined ? undefined : documentById(docId)
    if (doc === undefined) continue
    const caret = doc.caretOf(id)
    const rendered =
      record?.kind === 'markdown' && record.rendered === true && record.parsing !== true
    // Reading is only written where it can be drawn: not for a file above the size limit whose
    // render is not done, which would come back as read-only plain source.
    const view =
      record?.kind === 'markdown' && record.view !== undefined
        ? record.view === 'reading' && doc.renderable && !rendered
          ? undefined
          : record.view
        : undefined
    const partner = partnerOf(id)
    const extras = {
      ...(view === undefined ? {} : { view }),
      ...(partner === undefined ? {} : { link: partner }),
    }
    tabs.push(
      doc.untitledNumber === null
        ? { id, path: doc.path, caret, ...(rendered ? { rendered } : {}), ...extras }
        : { id, path: '', caret, kind: 'untitled', untitled: doc.untitledNumber, ...extras },
    )
  }
  const buffers = allDocuments()
    .filter((doc) => doc.dirty && doc.readOnly === null)
    .map(bufferOf)
  // Which folders are open is the page's to remember. Which folders are roots is not: Rust keeps
  // that list itself, so a snapshot can never add one.
  const workspace = JSON.stringify({
    expanded: expandedFolderPaths.value,
    expandedPlaces: expandedPlaces.value,
    ...(sidebarWidth.value === null ? {} : { sidebarWidth: sidebarWidth.value }),
    // Left out while they are what a start gives: shown, with the folders (P9.1-T18). The
    // References list is a result that is not kept, so it is written as the folders.
    ...(sidebarVisible.value ? {} : { sidebarVisible: false }),
    ...(sidebarPanel.value === 'folders' || sidebarPanel.value === 'references'
      ? {}
      : { sidebarPanel: sidebarPanel.value }),
    // Where the preview panel was left (P9.2-T9); left out until it has been placed.
    ...(panelRect.value === null ? {} : { diagramPanel: panelRect.value }),
  })
  // Where the window was, to open it there again (P9.1-T17). Left out until the host has said.
  const shape = windowShape.value === null ? '' : `,"window":${JSON.stringify(windowShape.value)}`
  return `{"version":${String(VERSION)},"layout":${JSON.stringify(serialize(layout))},"tabs":${JSON.stringify(tabs)},"buffers":[${buffers.join(',')}],"workspace":${workspace}${shape}}`
}

/** What the journal has done, for the perf scenarios and the tests. */
export const journalStats = {
  writes: 0,
  skipped: 0,
  errors: 0,
  lastError: null as string | null,
  /** Main-thread time to build the last snapshot, in ms. */
  lastBuildMs: 0,
  /** Time from handing the snapshot to the host to its confirmation, in ms. */
  lastWriteMs: 0,
  lastBytes: 0,
}

let started = false
let intervalMs = JOURNAL_INTERVAL_MS
let maxWaitMs = JOURNAL_MAX_WAIT_MS
/** When the first change since the last write was noted; the wait is counted from it. */
let firstChangeAt: number | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let inFlight: Promise<void> | null = null
let wanted = false
let lastWritten: string | null = null
let stopLayoutWatch: (() => void) | undefined
let stopTreeWatch: (() => void) | undefined
let stopSidebarWatch: (() => void) | undefined
let stopRecordsWatch: (() => void) | undefined
let stopLinksWatch: (() => void) | undefined
let stopShapeWatch: (() => void) | undefined
let stopWindowEvents: (() => void) | undefined

async function writeOnce(): Promise<void> {
  const began = performance.now()
  const json = buildSnapshot()
  journalStats.lastBuildMs = performance.now() - began
  if (json === lastWritten) {
    journalStats.skipped++
    return
  }
  try {
    const host = await getHost()
    const handedOver = performance.now()
    await host.writeSession(json)
    journalStats.lastWriteMs = performance.now() - handedOver
    journalStats.lastBytes = json.length
    journalStats.writes++
    journalStats.lastError = null
    lastWritten = json
  } catch (error) {
    // Typing must never fail because the journal could not be written. Try again later.
    journalStats.errors++
    journalStats.lastError = error instanceof Error ? error.message : JSON.stringify(error)
    console.error('Could not write the session', error)
    touch()
  }
}

/**
 * Writes the session now, after any write already under way. Resolves once the newest state is on
 * disk (or could not be written). One write runs at a time: two in flight could land out of order
 * and leave the older snapshot as the file.
 */
export function flushSession(): Promise<void> {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
  firstChangeAt = undefined
  wanted = true
  inFlight ??= (async () => {
    try {
      while (wanted) {
        wanted = false
        await writeOnce()
      }
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

/**
 * Notes that the session changed. The write is one interval after the last change, so typing is
 * written when it pauses, and never later than the longest wait after the first change, so typing
 * that does not pause still is.
 */
function touch(): void {
  if (!started) return
  const now = Date.now()
  firstChangeAt ??= now
  if (timer !== undefined) clearTimeout(timer)
  const wait = Math.min(intervalMs, Math.max(0, firstChangeAt + maxWaitMs - now))
  timer = setTimeout(() => {
    timer = undefined
    void flushSession()
  }, wait)
}

const quitHolds = new Set<() => Promise<void>>()

/**
 * Has a window close wait for `settle` before the app ends, for work that must not be cut off.
 * Returns the function that takes it back.
 */
export function holdQuit(settle: () => Promise<void>): () => void {
  quitHolds.add(settle)
  return () => {
    quitHolds.delete(settle)
  }
}

/** The window was asked to close: write the newest state, then end the app. No prompt. */
async function closeRequested(): Promise<void> {
  // The window as it is at the very end, which a debounced write may not have caught.
  await refreshWindowShape()
  // Written before any wait: Rust gives a page only so long before it ends the app.
  await flushSession()
  await Promise.allSettled([...quitHolds].map((settle) => settle()))
  // Again, for what the work that was waited for has changed.
  await flushSession()
  const host = await getHost()
  await host.quitApp()
}

export interface JournalOptions {
  /** Overrides the write interval, for the perf harness. */
  readonly intervalMs?: number
  /** Overrides the longest wait, for the tests. Never shorter than the interval. */
  readonly maxWaitMs?: number
}

// A render is off the disk before its parse begins, whether or not the journal runs yet: a start
// draws the restored tabs before it. A finished one is written like any other change.
watchRenders({
  started: (tab) => {
    setTabParsing(tab, true)
    return flushSession()
  },
  finished: (tab) => {
    setTabParsing(tab, false)
  },
})

/** Starts writing the session as the workbench changes, and flushes when the window closes. */
export async function startJournal(options: JournalOptions = {}): Promise<void> {
  stopJournal()
  started = true
  intervalMs = options.intervalMs ?? JOURNAL_INTERVAL_MS
  maxWaitMs = Math.max(options.maxWaitMs ?? JOURNAL_MAX_WAIT_MS, intervalMs)
  firstChangeAt = undefined
  onDocumentsTouched(touch)
  stopLayoutWatch = watch(workbenchLayout, touch)
  stopTreeWatch = watch(expandedPlaces, touch)
  stopSidebarWatch = watch([sidebarWidth, sidebarVisible, sidebarPanel, panelRect], touch)
  stopRecordsWatch = watch(tabRecordsVersion, touch)
  stopLinksWatch = watch(linksVersion, touch)
  stopShapeWatch = watch(windowShape, touch)
  try {
    stopWindowEvents = await watchWindowShape()
    await refreshWindowShape()
  } catch (error) {
    // Without it the window opens at its default size next time. Nothing else is lost.
    console.error('Could not watch the window geometry', error)
  }
  try {
    const host = await getHost()
    await host.watchClose(() => {
      closeRequested().catch((error: unknown) => {
        console.error('Could not close cleanly', error)
      })
    })
  } catch (error) {
    // Without it a close still works, but only the last interval's edits are kept.
    reportError(
      `Could not watch for the window closing: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
    )
  }
}

/** Stops scheduling writes. A write already under way finishes. */
export function stopJournal(): void {
  started = false
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  firstChangeAt = undefined
  onDocumentsTouched(undefined)
  stopLayoutWatch?.()
  stopLayoutWatch = undefined
  stopTreeWatch?.()
  stopTreeWatch = undefined
  stopSidebarWatch?.()
  stopSidebarWatch = undefined
  stopRecordsWatch?.()
  stopRecordsWatch = undefined
  stopLinksWatch?.()
  stopLinksWatch = undefined
  stopShapeWatch?.()
  stopShapeWatch = undefined
  stopWindowEvents?.()
  stopWindowEvents = undefined
}

/** True when the session on disk is the one the workbench would write right now. */
export function journalIsCurrent(): boolean {
  return lastWritten !== null && lastWritten === buildSnapshot()
}

/** Forgets what was written and zeroes the counters. Tests use it. */
export function resetSession(): void {
  stopJournal()
  resetWindowShape()
  wanted = false
  lastWritten = null
  Object.assign(journalStats, {
    writes: 0,
    skipped: 0,
    errors: 0,
    lastError: null,
    lastBuildMs: 0,
    lastWriteMs: 0,
    lastBytes: 0,
  })
}

// ---- reading -----------------------------------------------------------------------------------

interface RawBuffer {
  readonly path: string
  readonly base: string
  readonly text: string
  readonly endings: unknown
  readonly untitled: number | null
}

interface Snapshot {
  readonly layout: string
  readonly tabs: readonly SnapshotTab[]
  readonly buffers: readonly RawBuffer[]
  /** The folders that were open in the sidebar. A snapshot from before Phase 6 has none. */
  readonly expanded: readonly string[]
  /**
   * The same folders by place: which root each was open under. A snapshot from before nested
   * roots was told apart has none, and then `expanded` opens a path under every root holding it.
   */
  readonly places: readonly { readonly root: string; readonly path: string }[] | null
  /** How wide the sidebar was dragged, in px, or null for the default. */
  readonly sidebarWidth: number | null
  /** False when the sidebar was hidden. A session from before has no value, and it is shown. */
  readonly sidebarVisible: boolean
  /** The panel the sidebar showed. A session from before has none, and it shows the folders. */
  readonly sidebarPanel: SidebarPanel
  /** Where the window was, or null for a session from before it was kept. */
  readonly window: WindowGeometry | null
  /** Where the preview panel was left, or null for a session from before it was kept. */
  readonly diagramPanel: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A whole number of at least 1, as the numbers in `Untitled-N` are, or null. */
function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null
}

function readCaret(value: unknown): Caret | null {
  if (!isRecord(value)) return null
  const { anchor, head } = value
  if (typeof anchor !== 'number' || typeof head !== 'number') return null
  if (!Number.isFinite(anchor) || !Number.isFinite(head)) return null
  return { anchor, head }
}

/** Reads a snapshot written by an earlier run. The file is untrusted until it passes. */
/** The view and the link a file's or a new file's tab was written with, if they are well formed. */
function readViewAndLink(tab: Record<string, unknown>): Pick<SnapshotTab, 'view' | 'link'> {
  return {
    ...(tab.view === 'source' || tab.view === 'reading' ? { view: tab.view } : {}),
    ...(typeof tab.link === 'string' ? { link: tab.link } : {}),
  }
}

function readSnapshot(text: string): Snapshot | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(value) || value.version !== VERSION || typeof value.layout !== 'string') return null
  const tabs: SnapshotTab[] = []
  for (const tab of Array.isArray(value.tabs) ? (value.tabs as unknown[]) : []) {
    if (!isRecord(tab) || typeof tab.id !== 'string' || typeof tab.path !== 'string') continue
    const caret = readCaret(tab.caret) ?? { anchor: 0, head: 0 }
    if (tab.kind === 'image') {
      tabs.push({ id: tab.id, path: tab.path, caret, kind: 'image' })
    } else if (tab.kind === 'untitled') {
      const number = readNumber(tab.untitled)
      if (number !== null)
        tabs.push({
          id: tab.id,
          path: '',
          caret,
          kind: 'untitled',
          untitled: number,
          ...readViewAndLink(tab),
        })
    } else if (tab.kind === 'settings') {
      tabs.push({
        id: tab.id,
        path: '',
        caret,
        kind: 'settings',
        category: readSettingsCategory(tab.category),
      })
    } else if (tab.kind === undefined) {
      const rendered = tab.rendered === true ? ({ rendered: true } as const) : {}
      tabs.push({ id: tab.id, path: tab.path, caret, ...rendered, ...readViewAndLink(tab) })
    }
    // Any other kind was written by a version that knows more than this one. Its path is not a file
    // to open, so the tab is left out; the layout loop below then closes its place (ISC-387).
  }
  const buffers: RawBuffer[] = []
  for (const buffer of Array.isArray(value.buffers) ? (value.buffers as unknown[]) : []) {
    if (!isRecord(buffer)) continue
    const { path, base, text: bufferText, endings } = buffer
    if (typeof path !== 'string' || typeof bufferText !== 'string') continue
    buffers.push({
      path,
      base: typeof base === 'string' ? base : '',
      text: bufferText,
      endings,
      untitled: readNumber(buffer.untitled),
    })
  }
  const expanded: string[] = []
  const workspace = isRecord(value.workspace) ? value.workspace : {}
  for (const path of Array.isArray(workspace.expanded) ? (workspace.expanded as unknown[]) : []) {
    if (typeof path === 'string') expanded.push(path)
  }
  let places: { root: string; path: string }[] | null = null
  if (Array.isArray(workspace.expandedPlaces)) {
    places = []
    for (const place of workspace.expandedPlaces as unknown[]) {
      if (isRecord(place) && typeof place.root === 'string' && typeof place.path === 'string') {
        places.push({ root: place.root, path: place.path })
      }
    }
  }
  return {
    layout: value.layout,
    tabs,
    buffers,
    expanded,
    places,
    sidebarWidth: readNumber(workspace.sidebarWidth),
    sidebarVisible: workspace.sidebarVisible !== false,
    sidebarPanel: isSidebarPanel(workspace.sidebarPanel) ? workspace.sidebarPanel : 'folders',
    window: parseWindowGeometry(value.window),
    diagramPanel: workspace.diagramPanel,
  }
}

function countBreaks(text: string): number {
  let count = 0
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++
  return count
}

function bufferName(buffer: RawBuffer): string {
  return buffer.untitled === null ? fileName(buffer.path) : `Untitled-${String(buffer.untitled)}`
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

export interface RestoreReport {
  /** Tabs put back. */
  readonly tabs: number
  /** Unsaved buffers put back in their tabs. */
  readonly buffers: number
  /** One line per thing that could not be put back, saying where its text went. */
  readonly notices: readonly string[]
}

/**
 * Puts the workbench back as the last run left it: tabs, layout, carets and unsaved edits. Text
 * that cannot go back in a tab (its file is gone, or its record is damaged) goes to a file in the
 * data folder instead, and the notice says where. Returns null on a first start.
 */
export async function restoreSession(): Promise<RestoreReport | null> {
  const host = await getHost()
  const text = await host.loadSession()
  const snapshot = text === null ? null : readSnapshot(text)
  // The roots come from Rust's own list, so they come back even when the snapshot is damaged or
  // missing. A failure here costs the sidebar, never the tabs.
  // The window goes where it was before it is shown (App.vue shows it after this returns). A
  // geometry Rust cannot use costs the position, never the start.
  if (snapshot?.window != null) {
    // Kept for a write that comes before the window is watched, as a restored render makes one.
    windowShape.value = snapshot.window
    await host.restoreWindow(snapshot.window).catch((error: unknown) => {
      console.error('Could not restore the window geometry', error)
    })
  }
  setSidebarWidth(snapshot?.sidebarWidth ?? null, currentWindowWidth())
  restoreSidebar(snapshot?.sidebarVisible ?? true, snapshot?.sidebarPanel ?? 'folders')
  restorePanelRect(snapshot?.diagramPanel)
  await restoreWorkspace(snapshot?.expanded ?? [], snapshot?.places ?? undefined).catch(
    (error: unknown) => {
      reportError(
        `Could not restore the workspace: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      )
    },
  )
  if (text === null) return null
  const notices: string[] = []

  if (snapshot === null) {
    const kept = await host.recoverBuffer('session', text)
    return {
      tabs: 0,
      buffers: 0,
      notices: [`The saved session could not be read. A copy is in ${kept}.`],
    }
  }

  // Open every file the session names, in parallel. Images are not documents: Rust checks each
  // again and says how big it is now.
  const imagePaths = [
    ...new Set(snapshot.tabs.filter((tab) => tab.kind === 'image').map((tab) => tab.path)),
  ]
  const paths = [
    ...new Set(
      [
        ...snapshot.tabs.filter((tab) => tab.kind === undefined),
        ...snapshot.buffers.filter((buffer) => buffer.untitled === null),
      ].map((entry) => entry.path),
    ),
  ]
  /** Saves text that cannot go back in a tab to a file in the data folder, and says where. */
  async function recover(buffer: RawBuffer, why: string): Promise<void> {
    const endings = readEndings(buffer.endings, countBreaks(buffer.text))
    const raw = endings === null ? buffer.text : joinWithEndings(buffer.text, endings)
    const name = bufferName(buffer)
    try {
      const kept = await host.recoverBuffer(name, raw, buffer.untitled ?? undefined)
      notices.push(`${why}: the unsaved text of ${name} is in ${kept}.`)
    } catch (error) {
      notices.push(
        `${why}, and its unsaved text could not be kept: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      )
    }
  }
  const opened = new Map<string, { doc: Document; file: OpenedFile }>()
  const images = new Map<string, ImageInfo>()
  /** Why a file did not open: the reason it was refused for, or only that it could not be. */
  const unopened = new Map<string, string>()
  const whyNot = (path: string): string =>
    unopened.get(path) ?? `${fileName(path)} could not be opened`
  /** Files already named in a notice, with their unsaved text: their tabs have nothing to add. */
  const named = new Set<string>()
  await Promise.all([
    ...paths.map(async (path) => {
      try {
        const { doc, opened: file } = await openDocument(path)
        opened.set(path, { doc, file })
      } catch (error) {
        // Reported below, once for the file: with its unsaved text, or for its tab.
        if (isRefusal(error)) unopened.set(path, describe(error))
      }
    }),
    ...imagePaths.map(async (path) => {
      try {
        images.set(path, await host.imageInfo(path))
      } catch {
        // Reported below, with the tabs.
      }
    }),
  ])

  // New files have no file to come back from: the snapshot holds all they were. Each gets a fresh
  // document with its old number, and its text goes in as an edit, so it counts as unsaved.
  const untitledDocs = new Map<number, Document>()
  const untitledNumbers = new Set<number>([
    ...snapshot.tabs.flatMap((tab) => (tab.untitled === undefined ? [] : [tab.untitled])),
    ...snapshot.buffers.flatMap((buffer) => (buffer.untitled === null ? [] : [buffer.untitled])),
  ])
  await Promise.all(
    [...untitledNumbers].map(async (number) => {
      const buffer = snapshot.buffers.find((candidate) => candidate.untitled === number)
      const endings =
        buffer === undefined ? null : readEndings(buffer.endings, countBreaks(buffer.text))
      try {
        const doc = await createUntitled(
          number,
          buffer === undefined || endings === null ? undefined : { text: buffer.text, endings },
        )
        untitledDocs.set(number, doc)
        noteUntitledNumber(number)
        if (buffer !== undefined && endings === null) {
          await recover(buffer, `The saved line endings of Untitled-${String(number)} are damaged`)
        }
      } catch (error) {
        notices.push(
          `Untitled-${String(number)} could not be brought back: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
        )
        if (buffer !== undefined) await recover(buffer, `Untitled-${String(number)}`)
      }
    }),
  )

  // Unsaved text goes back first, so a tab never shows the disk's version of it for a moment.
  const restored = new Set<number>()
  let buffers = 0

  for (const buffer of snapshot.buffers) {
    if (buffer.untitled !== null) {
      if (untitledDocs.has(buffer.untitled)) buffers++
      continue
    }
    const entry = opened.get(buffer.path)
    if (entry === undefined) {
      await recover(buffer, whyNot(buffer.path))
      named.add(buffer.path)
      continue
    }
    const { doc, file } = entry
    const endings = readEndings(buffer.endings, countBreaks(buffer.text))
    if (endings === null) {
      await recover(buffer, `The saved line endings of ${fileName(buffer.path)} are damaged`)
    } else if (
      doc.readOnly !== null ||
      file.readOnly !== null ||
      doc.dirty ||
      restored.has(doc.id)
    ) {
      await recover(buffer, `${fileName(buffer.path)} can no longer take the saved edits`)
    } else {
      doc.restoreBuffer(file, { text: buffer.text, endings })
      restored.add(doc.id)
      buffers++
      // The file changed since the edits were typed: both versions are the user's to choose from.
      if (doc.dirty && file.hash !== buffer.base) patchDocMeta(doc.id, { conflict: 'disk' })
    }
  }

  const unnamed = paths.filter((path) => !opened.has(path) && !named.has(path))
  notices.push(...unnamed.map((path) => `${whyNot(path)}.`))
  const tabs = restoreTabs(snapshot, opened, untitledDocs, images, notices)
  // A new file whose tab did not come back (a damaged layout) must not keep its text only in memory.
  for (const [number, doc] of untitledDocs) {
    if (tabsOfDocument(doc.id).length > 0) continue
    const buffer = snapshot.buffers.find((candidate) => candidate.untitled === number)
    if (buffer !== undefined && buffer.text !== '') {
      await recover(buffer, `Untitled-${String(number)} had no tab to come back to`)
    }
    discardUnused(doc.id)
  }
  if (notices.length > 0) await flushSession() // what was recovered no longer needs the snapshot
  return { tabs, buffers, notices }
}

/** Rebuilds the layout and the tabs in it. Returns how many tabs came back. */
function restoreTabs(
  snapshot: Snapshot,
  opened: ReadonlyMap<string, { doc: Document }>,
  untitledDocs: ReadonlyMap<number, Document>,
  images: ReadonlyMap<string, ImageInfo>,
  notices: string[],
): number {
  const byId = new Map(snapshot.tabs.map((tab) => [tab.id, tab]))
  const records = new Map<TabId, TabRecord>()
  for (const tab of snapshot.tabs) {
    if (tab.kind === 'image') {
      const image = images.get(tab.path)
      if (image === undefined) notices.push(`${fileName(tab.path)} could not be opened.`)
      else records.set(tab.id, { kind: 'image', path: image.path, size: image.size })
      continue
    }
    if (tab.kind === 'untitled') {
      const doc = tab.untitled === undefined ? undefined : untitledDocs.get(tab.untitled)
      if (doc !== undefined) {
        records.set(tab.id, {
          kind: doc.kind,
          docId: doc.id,
          ...(doc.kind === 'markdown' && tab.view !== undefined ? { view: tab.view } : {}),
        })
      }
      continue
    }
    if (tab.kind === 'settings') {
      // There is one Settings tab: a session that names two keeps the first in the layout's order,
      // and the code below leaves the other out (ISC-388).
      records.set(tab.id, { kind: 'settings', category: tab.category ?? DEFAULT_SETTINGS_CATEGORY })
      continue
    }
    const entry = opened.get(tab.path)
    if (entry === undefined) continue // said above
    // A file that has shrunk below the limit meanwhile is an ordinary tab again.
    const rendered = tab.rendered === true && entry.doc.renderable
    // Reading needs the render of a file above the size limit; without it the tab opens live.
    const view =
      entry.doc.kind === 'markdown' &&
      tab.view !== undefined &&
      !(tab.view === 'reading' && entry.doc.renderable && !rendered)
        ? { view: tab.view }
        : {}
    records.set(
      tab.id,
      rendered
        ? { kind: 'markdown', docId: entry.doc.id, rendered: true, ...view }
        : { kind: entry.doc.kind, docId: entry.doc.id, ...view },
    )
  }

  const parsed = deserialize(snapshot.layout)
  let layout: Layout | null = parsed.ok ? parsed.layout : null
  if (layout !== null) {
    // Tabs the layout holds but that cannot come back leave it; tabs it forgot stay out. So does a
    // second Settings tab.
    let settingsSeen = false
    for (const id of allTabs(layout)) {
      const isSettings = records.get(id)?.kind === 'settings'
      if (!records.has(id) || !byId.has(id) || (isSettings && settingsSeen)) {
        layout = closeTab(layout, id)
      } else if (isSettings) {
        settingsSeen = true
      }
    }
    const kept = new Set(allTabs(layout))
    for (const id of [...records.keys()]) if (!kept.has(id)) records.delete(id)
    restoreWorkbench(layout, records)
    clearLinks()
    // A pair is back only when both tabs are, each naming the other.
    for (const tab of snapshot.tabs) {
      const partner = tab.link === undefined ? undefined : byId.get(tab.link)
      if (
        tab.link !== undefined &&
        partner?.link === tab.id &&
        records.has(tab.id) &&
        records.has(tab.link)
      ) {
        linkTabs(tab.id, tab.link)
      }
    }
    for (const [id, record] of records) {
      const docId = docIdOf(record)
      if (docId !== undefined) {
        documentById(docId)?.seedCaret(id, byId.get(id)?.caret ?? { anchor: 0, head: 0 })
      }
    }
    return records.size
  }

  // A layout that cannot be read still leaves the tabs: put them side by side in one pane.
  notices.push('The saved window layout could not be read, so the tabs are in one pane.')
  restoreWorkbench(createLayout(), new Map())
  let settingsOpened = false
  for (const [oldId, record] of records) {
    if (record.kind === 'settings') {
      if (settingsOpened) continue
      settingsOpened = true
    }
    const id = openTabFor(record)
    const docId = docIdOf(record)
    if (docId !== undefined) {
      documentById(docId)?.seedCaret(id, byId.get(oldId)?.caret ?? { anchor: 0, head: 0 })
    }
  }
  return records.size
}

// ---- startup -----------------------------------------------------------------------------------

let markReady: (report: RestoreReport | null) => void = () => undefined

/** Settles once the last session is back and the journal is running. The perf scenarios wait for it. */
export const sessionReady = new Promise<RestoreReport | null>((resolve) => {
  markReady = resolve
})

/**
 * Removes the draft folders of untitled tabs that are gone, once the session is back and nothing
 * about it went wrong: a damaged or partly restored session may still name a draft whose tab did
 * not come back, and that folder is the only copy of its images. The numbers of the tabs that are
 * open are kept by the host. A first start has nothing to sweep, and a failure here costs only disk.
 */
async function sweepDraftsAfter(report: RestoreReport | null): Promise<void> {
  if (report === null || report.notices.length > 0) return
  try {
    await (await getHost()).sweepDrafts([])
  } catch {
    // Left for the next start.
  }
}

/** Restores the last session before the first paint. It never fails startup: a problem becomes a toast. */
export async function restoreOnStart(): Promise<RestoreReport | null> {
  performance.mark('restore-start')
  try {
    const report = await restoreSession()
    performance.mark('restore-end')
    if (report !== null && report.notices.length > 0) reportWarning(report.notices.join(' '))
    await sweepDraftsAfter(report)
    return report
  } catch (error) {
    reportError(
      `Could not restore the last session: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
    )
    return null
  }
}

/** Starts the journal once the window is up, then announces that the session is ready. */
export async function beginJournal(report: RestoreReport | null): Promise<void> {
  await startJournal()
  markReady(report)
}
