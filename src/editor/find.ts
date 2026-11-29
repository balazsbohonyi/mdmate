import {
  SearchQuery,
  findNext as cmFindNext,
  findPrevious as cmFindPrevious,
  getSearchQuery,
  replaceAll as cmReplaceAll,
  replaceNext as cmReplaceNext,
  search,
  setSearchQuery,
} from '@codemirror/search'
import {
  RangeSetBuilder,
  type EditorState,
  type Extension,
  type StateEffect,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type Command,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { followScan, sameMatches } from './findScan'

/**
 * Find and replace in one file (P7-T1). CodeMirror's search does the matching, the stepping and
 * the replacing; the panel is not CodeMirror's. It is a bar the pane draws (`FindBar.vue`), because
 * a panel in the editor's own DOM cannot hold the app's components and would be closed by every
 * `setState`, which is what a tab switch does. So the query is set on the state with an effect,
 * the matches are marked here, and the commands below refuse to run without a usable query,
 * since CodeMirror would answer by opening its own panel.
 */

/** What the bar holds: the query, what to put in its place, and the three switches. */
export interface FindSpec {
  readonly search: string
  readonly replace: string
  readonly caseSensitive: boolean
  readonly regexp: boolean
  readonly wholeWord: boolean
}

export const EMPTY_FIND: FindSpec = {
  search: '',
  replace: '',
  caseSensitive: false,
  regexp: false,
  wholeWord: false,
}

/**
 * The query CodeMirror searches with. Plain text is literal, so a backslash in it is a backslash;
 * a pattern reads `\n` and `\t` in the replacement, and `$1`, as other editors do.
 */
export function queryOf(spec: FindSpec): SearchQuery {
  return new SearchQuery({
    search: spec.search,
    replace: spec.replace,
    caseSensitive: spec.caseSensitive,
    regexp: spec.regexp,
    wholeWord: spec.wholeWord,
    literal: !spec.regexp,
  })
}

/** True when the query can match something: it is not empty and, as a pattern, it compiles. */
export function isValidFind(spec: FindSpec): boolean {
  return queryOf(spec).valid
}

/** Why a pattern cannot be used, or null when it can (or is not a pattern). */
export function regexpProblem(spec: FindSpec): string | null {
  if (!spec.regexp || spec.search === '') return null
  try {
    new RegExp(spec.search)
    return null
  } catch {
    return 'This is not a valid regular expression.'
  }
}

/** Sets the query on a state, or an empty one to clear it. */
export function findEffect(spec: FindSpec): StateEffect<SearchQuery> {
  return setSearchQuery.of(queryOf(spec))
}

/** Runs a search command only when there is a query to run it with. */
function withQuery(command: Command): Command {
  return (view) => getSearchQuery(view.state).valid && command(view)
}

/** Selects the next match after the selection, wrapping round at the end. */
export const findNext: Command = withQuery(cmFindNext)
/** Selects the previous match before the selection, wrapping round at the start. */
export const findPrevious: Command = withQuery(cmFindPrevious)
/** Replaces the match at the selection and selects the next one. Off in a read-only document. */
export const replaceOne: Command = withQuery(cmReplaceNext)
/** Replaces every match, as one change. Off in a read-only document. */
export const replaceEvery: Command = withQuery(cmReplaceAll)

const SEED_MAX = 200
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The spec to open the bar with: a selected piece of one line becomes the query, as in other
 * editors. A caret, a selection over several lines or a very long one keeps the old query.
 */
export function seedFromSelection(state: EditorState, spec: FindSpec): FindSpec {
  const { from, to } = state.selection.main
  if (from === to || to - from > SEED_MAX) return spec
  const picked = state.sliceDoc(from, to)
  if (picked.includes('\n')) return spec
  return { ...spec, search: spec.regexp ? escapeRegExp(picked) : picked }
}

/** How many matches there are, and which one is selected. */
export interface FindCount {
  /** The matches found so far, and all of them once the count is no longer running. */
  readonly total: number
  /** Number of the match the selection is exactly on, from 1; 0 when it is on none (yet). */
  readonly current: number
  /** The count is still running, so `total` is the number so far. */
  readonly counting: boolean
}

const matchMark = Decoration.mark({ class: 'cm-md-find' })
const currentMark = Decoration.mark({ class: 'cm-md-find cm-md-find-active' })

/** Most marks drawn at once, so a one-letter query in a long file stays cheap. */
const MAX_MARKS = 1500

function markMatches(view: EditorView): DecorationSet {
  const query = getSearchQuery(view.state)
  if (!query.valid) return Decoration.none
  const { from: selFrom, to: selTo } = view.state.selection.main
  const builder = new RangeSetBuilder<Decoration>()
  let drawn = 0
  let end = -1
  for (const range of view.visibleRanges) {
    const cursor = query.getCursor(view.state, range.from, range.to)
    for (let step = cursor.next(); !step.done; step = cursor.next()) {
      const { from, to } = step.value
      if (from === to || from < end) continue
      builder.add(from, to, from === selFrom && to === selTo ? currentMark : matchMark)
      end = to
      drawn += 1
      if (drawn >= MAX_MARKS) return builder.finish()
    }
  }
  return builder.finish()
}

/** The query became one that matches other places; a new replacement text is not that. */
function queryChanged(update: ViewUpdate): boolean {
  return !sameMatches(getSearchQuery(update.startState), getSearchQuery(update.state))
}

/** Marks the matches in the viewport, and the one the selection is on. */
const matchMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = markMatches(view)
    }
    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        queryChanged(update)
      ) {
        this.decorations = markMatches(update.view)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

/** The event a view sends up the page with its match count; the pane's bar listens for it. */
export const FIND_COUNT_EVENT = 'mdmate:find-count'

/**
 * Counts in the background and tells the page, after each slice of a running count. A change of
 * query is counted at once (on a later turn of the event loop, never inside the dispatch), an edit
 * waits for typing to pause, and a change of selection only says which match it is on now. A view
 * with no query does nothing, so the count costs a document without a search nothing.
 */
const countReporter = ViewPlugin.fromClass(
  class {
    #followed: ReturnType<typeof followScan> | null = null
    #timer: ReturnType<typeof setTimeout> | undefined
    readonly #view: EditorView
    constructor(view: EditorView) {
      this.#view = view
      if (getSearchQuery(view.state).valid) this.#restart(0)
    }
    update(update: ViewUpdate): void {
      if (!getSearchQuery(update.state).valid) this.#stop()
      else if (update.docChanged) this.#restart(250)
      else if (queryChanged(update)) this.#restart(0)
      else if (update.selectionSet) {
        if (this.#followed === null) this.#restart(0)
        else {
          clearTimeout(this.#timer)
          this.#timer = setTimeout(() => {
            this.#report()
          }, 0)
        }
      }
    }
    destroy(): void {
      this.#stop()
    }
    #stop(): void {
      clearTimeout(this.#timer)
      this.#followed?.release()
      this.#followed = null
    }
    /** Leaves the old count at once, so it takes no more time, and starts the new one later. */
    #restart(delay: number): void {
      this.#stop()
      this.#timer = setTimeout(() => {
        const view = this.#view
        if (!view.dom.isConnected) return
        this.#followed = followScan(view.state, () => {
          this.#report()
        })
        if (this.#followed.scan.slices > 0) this.#report()
      }, delay)
    }
    #report(): void {
      const view = this.#view
      const scan = this.#followed?.scan
      // A count with no slice behind it knows nothing yet.
      if (scan === undefined || scan.slices === 0 || !view.dom.isConnected) return
      const { from, to } = view.state.selection.main
      view.dom.dispatchEvent(
        new CustomEvent<FindCount>(FIND_COUNT_EVENT, {
          bubbles: true,
          detail: { total: scan.count, current: scan.numberOf(from, to), counting: !scan.done },
        }),
      )
    }
  },
)

const findTheme = EditorView.baseTheme({
  '.cm-md-find': { backgroundColor: 'var(--find-match)', borderRadius: '2px' },
  '.cm-md-find-active': { backgroundColor: 'var(--find-match-active)' },
})

/** What every editor state gets to be searchable: the search state, the marks and the count. */
export function findSupport(): Extension {
  return [search(), matchMarks, countReporter, findTheme]
}
