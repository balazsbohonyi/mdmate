import { computed, shallowRef } from 'vue'
import { describe, documentOfTab, followerOfTab, openInActivePane } from '@/documents/store'
import { dirtyBuffers } from '@/features/links/rewrite'
import { includeForFolder, scopeText } from './folderFilter'
import { pathKey, samePath, workspaceRoots } from '@/features/tree/store'
import {
  getHost,
  type SearchBatch,
  type SearchHit,
  type SearchRequest,
  type SearchSummary,
} from '@/platform'
import { focusActiveEditor, holdingEditorFocus } from '@/workbench/focus'
import { seedQueryFromEditor } from '@/workbench/find'
import { showSidebar, sidebarPanel, sidebarVisible } from '@/workbench/sidebar'
import { reportError } from '@/shell/toasts'

/**
 * Search in folders (Ctrl+Shift+F). The search is Rust's: it reads every text file in the open
 * folders and the text of open documents with unsaved edits, and streams hits back. This keeps the
 * query, the options and the list for the panel, and opens a hit at its match.
 */

/** The query and what to match; they stay when the panel is hidden. */
export interface SearchOptions {
  readonly query: string
  readonly caseSensitive: boolean
  readonly wholeWord: boolean
  readonly regexp: boolean
  /** "files to include": comma-separated globs as VS Code reads them; empty means every file. */
  readonly include: string
  /** "files to exclude": comma-separated globs; empty removes nothing. */
  readonly exclude: string
}

const NO_OPTIONS: SearchOptions = {
  query: '',
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  include: '',
  exclude: '',
}

export const searchOptions = shallowRef<SearchOptions>(NO_OPTIONS)

/** The two pattern boxes are shown (behind the `...` button). Opens by itself when one has text. */
export const filtersOpen = shallowRef(false)

/** A row of the list: a file's name, or one match in it. */
export type SearchRow =
  | { readonly kind: 'file'; readonly path: string; count: number }
  | { readonly kind: 'hit'; readonly hit: SearchHit; readonly index: number }

/** Where a search is. */
export type SearchPhase = 'idle' | 'searching' | 'done' | 'failed'

export interface SearchState {
  readonly phase: SearchPhase
  /** Text files read so far, or in the end. */
  readonly scanned: number
  /** How a finished search ended; null while it runs or when it failed to start. */
  readonly summary: SearchSummary | null
  /** The words for why a search could not run. */
  readonly message: string | null
  /** Which pattern box the message is about, or null for the search text and for no message. */
  readonly errorField: 'include' | 'exclude' | null
  /** The include and exclude text this search ran with, in words (`in ./docs`); empty for none. */
  readonly scope: string
}

const IDLE: SearchState = {
  phase: 'idle',
  scanned: 0,
  summary: null,
  message: null,
  errorField: null,
  scope: '',
}

export const searchState = shallowRef<SearchState>(IDLE)

/**
 * The list, file rows and hit rows in the order Rust found them. One array grows in place, so ten
 * thousand hits are never copied once per batch. `rowsVersion` changes whenever it does; a
 * computed that reads the list through the functions below must read `rowsVersion` too, because
 * the array itself is the same object every time and Vue cannot see it change.
 */
const rowList: SearchRow[] = []
/** The row each hit is on, by the hit's number. */
const hitRows: number[] = []
export const rowsVersion = shallowRef(0)

/** How many rows the list has. */
export function rowCount(): number {
  return rowList.length
}

/** The rows from `start` up to `end`. */
export function rowSlice(start: number, end: number): SearchRow[] {
  return rowList.slice(start, end)
}

/** The row hit `index` is on, or -1. */
export function rowOfHit(index: number): number {
  return hitRows[index] ?? -1
}

/** The hits alone, in list order, for the arrow keys. */
const hitList: SearchHit[] = []
/** The same hits by file, for the ticks along the scrollbar of the file being shown. */
const hitsByFile = new Map<string, SearchHit[]>()
let currentFile: (SearchRow & { kind: 'file' }) | null = null

/** The number of the selected hit, from 0, or -1. */
export const selectedHit = shallowRef(-1)

// ---- the marks in the editors ----

/** Escape in an editor took the marks away; a new search or an opened result brings them back. */
const dismissed = shallowRef(false)

export const searchMarksDismissed = computed(() => dismissed.value)

/** Whether editors show the search's marks: only beside its list, and until dismissed. */
export const searchMarksShown = computed(
  () => !dismissed.value && sidebarVisible.value && sidebarPanel.value === 'search',
)

export function dismissSearchMarks(): void {
  dismissed.value = true
}

/** Numbers the searches, so a slow one that was replaced cannot overwrite the newer answer. */
let latest = 0

function clearRows(): void {
  rowList.length = 0
  hitList.length = 0
  hitsByFile.clear()
  hitRows.length = 0
  currentFile = null
  selectedHit.value = -1
  rowsVersion.value += 1
}

function addHits(batch: SearchBatch): void {
  for (const hit of batch.hits) {
    if (currentFile?.path !== hit.path) {
      currentFile = { kind: 'file', path: hit.path, count: 0 }
      rowList.push(currentFile)
    }
    currentFile.count += 1
    hitRows.push(rowList.length)
    rowList.push({ kind: 'hit', hit, index: hitList.length })
    hitList.push(hit)
    const key = pathKey(hit.path)
    const ofFile = hitsByFile.get(key)
    if (ofFile === undefined) hitsByFile.set(key, [hit])
    else ofFile.push(hit)
  }
  if (batch.hits.length > 0) rowsVersion.value += 1
}

/**
 * Changes the query or an option. A change of option runs the search again when one was made, and
 * so does an emptied query, which clears the list and its marks at once.
 */
export function setSearchOptions(patch: Partial<SearchOptions>): void {
  searchOptions.value = { ...searchOptions.value, ...patch }
  const optionChanged =
    patch.caseSensitive !== undefined || patch.wholeWord !== undefined || patch.regexp !== undefined
  if ((optionChanged || patch.query === '') && searchState.value.phase !== 'idle') {
    void runSearch()
  }
}

/**
 * Searches the open folders for the query. Starting a search stops the one running; an empty
 * query clears the list instead.
 */
export async function runSearch(): Promise<void> {
  const mine = ++latest
  const options = searchOptions.value
  dismissed.value = false
  clearRows()
  if (options.query === '') {
    searchState.value = IDLE
    await cancelRunning()
    return
  }
  if (workspaceRoots.value.length === 0) {
    searchState.value = {
      phase: 'failed',
      scanned: 0,
      summary: null,
      message: 'Open a folder to search its files.',
      errorField: null,
      scope: '',
    }
    return
  }
  const scope = scopeText(options.include, options.exclude)
  searchState.value = { ...IDLE, phase: 'searching', scope }
  const request: SearchRequest = { id: mine, ...options }
  try {
    const host = await getHost()
    const summary = await host.searchFolders(request, dirtyBuffers(), (batch) => {
      if (batch.id !== latest) return
      addHits(batch)
      searchState.value = { ...searchState.value, scanned: batch.scanned }
    })
    if (mine !== latest) return
    searchState.value = {
      phase: summary.error === null ? 'done' : 'failed',
      scanned: summary.scanned,
      summary,
      message: summary.error,
      errorField: summary.error === null ? null : summary.errorField,
      scope,
    }
  } catch (error) {
    if (mine === latest) {
      searchState.value = { ...IDLE, phase: 'failed', message: describe(error) }
    }
  }
}

async function cancelRunning(): Promise<void> {
  try {
    await (await getHost()).searchCancel()
  } catch {
    // Nothing to stop, or a host that cannot; the next search names itself anyway.
  }
}

/** Stops a running search. What was found so far stays in the list, and the summary says so. */
export async function cancelSearch(): Promise<void> {
  if (searchState.value.phase !== 'searching') return
  await cancelRunning()
}

/** Forgets the query and the list. */
export function clearSearch(): void {
  latest += 1
  clearRows()
  searchState.value = IDLE
  searchOptions.value = { ...searchOptions.value, query: '' }
  void cancelRunning()
}

// ---- focus ----

/** Counts the requests to put the caret in the query box. */
export const searchFocusRequest = shallowRef(0)
let focusTaken = 0

/** True once for each request made since the last call, so a box drawn later hears one made before. */
export function takeSearchFocusRequest(): boolean {
  if (searchFocusRequest.value === focusTaken) return false
  focusTaken = searchFocusRequest.value
  return true
}

/**
 * Find in Folder: shows the Search panel with "files to include" holding the folder, as VS Code
 * writes it (see `folderFilter.ts`). The query and "files to exclude" stay as they are, and no
 * search runs until Enter.
 */
export function findInFolder(path: string, root: string): void {
  const include = includeForFolder(path, root, workspaceRoots.value, samePath)
  searchOptions.value = { ...searchOptions.value, include }
  if (include !== '') filtersOpen.value = true
  showSidebar('search')
  searchFocusRequest.value += 1
}

/**
 * Shows the Search panel with the caret in the query box. The selected line of the active editor
 * becomes the query, as Find does; the search runs when Enter is pressed.
 */
export function showSearch(): void {
  const options = searchOptions.value
  const seeded = seedQueryFromEditor(options.query, options.regexp)
  if (seeded !== options.query) searchOptions.value = { ...options, query: seeded }
  showSidebar('search')
  searchFocusRequest.value += 1
}

// ---- opening a hit ----

/** Puts the caret on the match in its file. */
async function reveal(hit: SearchHit): Promise<void> {
  const tab = await openInActivePane(hit.path)
  const follower = followerOfTab(tab)
  if (follower === undefined) return
  // Where the document has the hit now, which an edit since the search may have moved.
  const list = hitsOfFile(hit.path)
  const at = list.indexOf(hit)
  const place = at < 0 ? undefined : documentOfTab(tab)?.searchPlaces(list)[at]
  if (place !== undefined) {
    follower.reveal(place.from, place.to - place.from)
    return
  }
  // A hit that a newer search has taken off the list.
  const doc = follower.state.doc
  const line = doc.line(Math.min(Math.max(hit.line, 1), doc.lines))
  follower.reveal(line.from + Math.min(hit.column, line.length), hit.length)
}

/** One open at a time, so two quick clicks show their files in order. */
let opening: Promise<void> = Promise.resolve()

/**
 * Shows a hit in the active pane. By default focus stays in the list, as it does in the tree;
 * `focusEditor` is for Enter and a double click, which mean "take me there".
 */
export function openHit(hit: SearchHit, how: { focusEditor?: boolean } = {}): Promise<void> {
  dismissed.value = false
  opening = opening.then(async () => {
    try {
      if (how.focusEditor === true) {
        await reveal(hit)
        focusActiveEditor()
      } else {
        await holdingEditorFocus(() => reveal(hit))
      }
    } catch (error) {
      reportError(`Could not open ${hit.path}: ${describe(error)}`)
    }
  })
  return opening
}

/** The hits of one file, in list order; empty when the search found none there. */
export function hitsOfFile(path: string): readonly SearchHit[] {
  return hitsByFile.get(pathKey(path)) ?? []
}

/** The hit a row stands for, or undefined for a file row. */
export function hitAt(index: number): SearchHit | undefined {
  return hitList[index]
}

/** How many hits the list holds. */
export function hitTotal(): number {
  return hitList.length
}

/** Puts the module back as it starts. For tests. */
export function resetSearch(): void {
  latest += 1
  clearRows()
  dismissed.value = false
  searchState.value = IDLE
  searchOptions.value = NO_OPTIONS
  filtersOpen.value = false
  searchFocusRequest.value = 0
  focusTaken = 0
  opening = Promise.resolve()
}
