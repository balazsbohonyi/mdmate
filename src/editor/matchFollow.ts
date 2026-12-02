import { getSearchQuery } from '@codemirror/search'
import type { ChangeDesc } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { followScan, reaching, sameMatches, type FindScan, type Stretch } from './findScan'

/**
 * Follows the search for a view's find query through its edits, for what draws the matches: the
 * marks along the scrollbar and the minimap. Each holds one of these, and both read one search
 * (`findScan.ts`).
 */

/** While a search runs, its matches are drawn again this often at most. */
const PARTIAL_MS = 100

/** How long after an edit the changed text is searched. */
const EDIT_MS = 250

/** A search whose matches are drawn, and the edits made to its text since. */
export interface Followed {
  readonly scan: FindScan
  readonly since: ChangeDesc | null
}

export class MatchFollow {
  readonly #view: EditorView
  readonly #changed: () => void
  /** The matches that are drawn. After an edit they stay until the new search is done. */
  #drawn: Followed | null = null
  /** The search of the text as it is now. */
  #followed: ReturnType<typeof followScan> | null = null
  #timer: ReturnType<typeof setTimeout> | undefined
  #drawnAt = 0

  /** `changed` says there are matches to draw again. */
  constructor(view: EditorView, changed: () => void) {
    this.#view = view
    this.#changed = changed
    if (getSearchQuery(view.state).valid) this.#search(0)
  }

  get drawn(): Followed | null {
    return this.#drawn
  }

  /** Takes in an update of the view. True when the query changed, so what is drawn is out. */
  update(update: ViewUpdate): boolean {
    const query = getSearchQuery(update.state)
    if (!sameMatches(query, getSearchQuery(update.startState))) {
      this.#drawn = null
      this.destroy()
      if (query.valid) this.#search(0)
      return true
    }
    if (update.docChanged && query.valid) {
      const drawn = this.#drawn
      if (drawn !== null) {
        const since = drawn.since?.composeDesc(update.changes.desc) ?? update.changes.desc
        this.#drawn = { scan: drawn.scan, since }
      }
      this.#search(EDIT_MS)
    }
    return false
  }

  /** The drawn matches that reach into `from`..`to` of the text as it is now. */
  within(from: number, to: number): Stretch[] {
    const drawn = this.#drawn
    if (drawn === null) return []
    const since = drawn.since
    // The matches are places in the text that was searched, so the stretch is taken back to it.
    const back = since?.invertedDesc
    // `to` may stand one past the end of the text, for a last line's break.
    const end = Math.min(to, this.#view.state.doc.length)
    const found = reaching(
      drawn.scan.starts(),
      drawn.scan.ends(),
      back?.mapPos(from, -1) ?? from,
      back?.mapPos(end, 1) ?? end,
    )
    if (since === null) return found
    return found.map((match) => ({
      from: since.mapPos(match.from, 1),
      to: since.mapPos(match.to, -1),
    }))
  }

  destroy(): void {
    clearTimeout(this.#timer)
    this.#followed?.release()
    this.#followed = null
  }

  /** Looks for the matches later, never inside a dispatch. */
  #search(delay: number): void {
    this.destroy()
    this.#timer = setTimeout(() => {
      if (!this.#view.dom.isConnected) return
      this.#followed = followScan(this.#view.state, () => {
        this.#progress()
      })
      if (this.#followed.scan.slices > 0) this.#progress()
    }, delay)
  }

  /**
   * Takes up the running search: at once when nothing complete is drawn, so the marks appear as
   * the text is searched, and otherwise when it is done, so they do not vanish and come back.
   */
  #progress(): void {
    const scan = this.#followed?.scan
    if (scan === undefined) return
    const old = this.#drawn
    if (!scan.done && old !== null && old.scan !== scan && old.scan.done) return
    this.#drawn = { scan, since: null }
    const now = performance.now()
    if (!scan.done && now - this.#drawnAt < PARTIAL_MS) return
    this.#drawnAt = now
    this.#changed()
  }
}
