import { getSearchQuery } from '@codemirror/search'
import {
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
} from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { followScan, lowerBound, sameMatches, type FindScan } from './findScan'

/**
 * Where the matches are, drawn along the scrollbar (P7-T6): a small tick for every place in the file
 * the Find bar's query matches, and for every place the folder search found a hit, so the whole
 * file shows at a glance and a tick points to where the thumb must go. The ticks sit in a strip
 * behind the scrollbar, so the thumb (a translucent one) passes over them, and a tick is one pixel
 * row per few pixels of track however many matches share it, so ten thousand matches draw a few
 * hundred small boxes.
 */

/** A place the folder search found in this file. */
export interface SearchHitRange {
  readonly from: number
  readonly to: number
}

/** The places the folder search found in this file; an empty list takes the marks away. */
export const setSearchHits = StateEffect.define<readonly SearchHitRange[]>()

const hitsField = StateField.define<readonly SearchHitRange[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchHits)) return effect.value
    }
    // An edit moves the places with the text, so a mark keeps covering its match.
    return tr.docChanged && value.length > 0
      ? value.map((hit) => ({
          from: tr.changes.mapPos(hit.from, 1),
          to: tr.changes.mapPos(hit.to, -1),
        }))
      : value
  },
  // Every hit shows in the text in the muted Find color; the one a click opened is drawn over it.
  provide: (field) =>
    EditorView.decorations.from(field, (hits) =>
      Decoration.set(
        hits.filter((hit) => hit.to > hit.from).map((hit) => hitMark.range(hit.from, hit.to)),
        true,
      ),
    ),
})
const hitMark = Decoration.mark({ class: 'cm-md-hit' })

/** The places set by `setSearchHits`, mapped through every edit since. */
export function searchHitsOf(state: EditorState): readonly SearchHitRange[] {
  return state.field(hitsField, false) ?? []
}

/** A tick is this many pixels tall, and ticks never sit closer than this. */
export const TICK_STEP = 3

/**
 * The rows that hold a place, in order. Row n covers the positions from `starts[n]` up to
 * `starts[n + 1]`, the last one to the end; each list of places is in order. One look per row and
 * list, however many places there are.
 */
export function rowsHolding(
  starts: readonly number[],
  lists: readonly ArrayLike<number>[],
): number[] {
  return starts.flatMap((from, row) => {
    const to = starts[row + 1] ?? Infinity
    const held = lists.some((list) => (list[lowerBound(list, from)] ?? Infinity) < to)
    return held ? [row] : []
  })
}

/**
 * The first position of each row of the track: the start of the first line that begins in the
 * row's stretch of the document's height, or further down. The editor is asked once per row.
 */
function rowStarts(view: EditorView, track: number, height: number): number[] {
  const rows = Math.max(1, Math.floor(track / TICK_STEP))
  const above = view.documentPadding.top
  const length = view.state.doc.length
  return Array.from({ length: rows }, (_, row) => {
    const y = (row * TICK_STEP * height) / track - above
    if (y <= 0) return 0
    const block = view.lineBlockAtHeight(y)
    const start = block.top >= y ? block.from : block.to + 1
    return start > length ? Infinity : start
  })
}

/** While a search runs, its marks are drawn again this often at most. */
const PARTIAL_MS = 100

const ticksTheme = EditorView.baseTheme({
  '.cm-md-hit': { backgroundColor: 'var(--find-match)', borderRadius: '2px' },
  '.cm-md-ticks': {
    position: 'absolute',
    top: '0',
    bottom: '0',
    right: '0',
    pointerEvents: 'none',
    // Under the scroller, which comes after it: the translucent thumb passes over the ticks.
    zIndex: '0',
  },
  '.cm-md-tick': {
    position: 'absolute',
    right: '2px',
    width: '6px',
    height: `${String(TICK_STEP)}px`,
    borderRadius: '1px',
    backgroundColor: 'var(--find-match-active)',
  },
})

interface Measured {
  readonly rows: readonly number[]
  readonly barWidth: number
}

/** A search whose matches are drawn, and the edits made to its text since. */
interface Drawn {
  readonly scan: FindScan
  readonly since: ChangeDesc | null
}

const ticks = ViewPlugin.fromClass(
  class {
    readonly #view: EditorView
    #overlay: HTMLElement | null = null
    /** The matches that are drawn. After an edit they stay until the new search is done. */
    #drawn: Drawn | null = null
    /** The search of the text as it is now. */
    #followed: ReturnType<typeof followScan> | null = null
    #timer: ReturnType<typeof setTimeout> | undefined
    #drawnAt = 0
    /** A measure queued before a tab switch still runs after it; it must not draw for a gone plugin. */
    #gone = false

    constructor(view: EditorView) {
      this.#view = view
      if (getSearchQuery(view.state).valid) this.#search(0)
      this.#measure()
    }

    update(update: ViewUpdate): void {
      const query = getSearchQuery(update.state)
      if (!sameMatches(query, getSearchQuery(update.startState))) {
        this.#drawn = null
        this.#leave()
        if (query.valid) this.#search(0)
        this.#measure()
      } else if (update.docChanged && query.valid) {
        const drawn = this.#drawn
        if (drawn !== null) {
          const since = drawn.since?.composeDesc(update.changes.desc) ?? update.changes.desc
          this.#drawn = { scan: drawn.scan, since }
        }
        this.#search(250)
      }
      if (
        update.docChanged ||
        update.geometryChanged ||
        update.viewportChanged ||
        update.heightChanged ||
        searchHitsOf(update.state) !== searchHitsOf(update.startState)
      ) {
        this.#measure()
      }
    }

    destroy(): void {
      this.#gone = true
      this.#leave()
      this.#overlay?.remove()
      this.#overlay = null
    }

    #leave(): void {
      clearTimeout(this.#timer)
      this.#followed?.release()
      this.#followed = null
    }

    /** Looks for the matches later, never inside a dispatch. */
    #search(delay: number): void {
      this.#leave()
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
      this.#measure()
    }

    #measure(): void {
      this.#view.requestMeasure<Measured | null>({
        key: this,
        read: (view) => {
          const drawn = this.#drawn
          const found = drawn?.scan.starts() ?? []
          const hits = searchHitsOf(view.state)
            .map((hit) => hit.from)
            .sort((a, b) => a - b)
          if (found.length === 0 && hits.length === 0) return null
          const scroller = view.scrollDOM
          const height = scroller.scrollHeight
          const track = scroller.clientHeight
          if (height <= 0 || track <= 0) return { rows: [], barWidth: 0 }
          const starts = rowStarts(view, track, height)
          // The matches are places in the text that was searched: the rows are taken back to it,
          // which costs one step per row where moving every match forward would cost one per match.
          const back = drawn?.since?.invertedDesc
          const searched =
            back === undefined
              ? starts
              : starts.map((at) => (at === Infinity ? at : back.mapPos(at, -1)))
          const rows = new Set([...rowsHolding(searched, [found]), ...rowsHolding(starts, [hits])])
          return {
            rows: [...rows].sort((a, b) => a - b),
            barWidth: scroller.offsetWidth - scroller.clientWidth,
          }
        },
        write: (measured, view) => {
          if (this.#gone) return
          if (measured === null || measured.rows.length === 0) {
            this.#overlay?.remove()
            this.#overlay = null
            return
          }
          if (this.#overlay === null) {
            const overlay = document.createElement('div')
            overlay.className = 'cm-md-ticks'
            overlay.setAttribute('aria-hidden', 'true')
            overlay.dataset.scrollTicks = ''
            view.dom.insertBefore(overlay, view.scrollDOM)
            this.#overlay = overlay
          }
          this.#overlay.style.width = `${String(Math.max(measured.barWidth, 10))}px`
          const boxes = measured.rows.map((row) => {
            const tick = document.createElement('div')
            tick.className = 'cm-md-tick'
            tick.style.top = `${String(row * TICK_STEP)}px`
            return tick
          })
          this.#overlay.replaceChildren(...boxes)
        },
      })
    }
  },
)

/** The ticks along the scrollbar for the find query's matches and for the folder search's hits. */
export function matchTicks(): Extension {
  return [hitsField, ticks, ticksTheme]
}
