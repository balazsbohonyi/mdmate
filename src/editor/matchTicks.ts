import {
  Prec,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type Text,
} from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { lowerBound } from './findScan'
import { MatchFollow } from './matchFollow'
import { revealedRange, revealMarkEffect } from './revealMark'
import { searchMarksField, searchMarksOf, searchMarksVisible } from './searchMarks'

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

/** An edit moves the places with the text, so a mark keeps covering its match. */
function moved(places: readonly SearchHitRange[], changes: ChangeDesc): readonly SearchHitRange[] {
  return places.map((hit) => ({
    from: changes.mapPos(hit.from, 1),
    to: changes.mapPos(hit.to, -1),
  }))
}

/** A hit as the search read it: a line from 1, and UTF-16 units into that line. */
export interface FoundHit {
  readonly line: number
  readonly column: number
  readonly length: number
}

function placeIn(text: Text, hit: FoundHit): SearchHitRange {
  const line = text.line(Math.min(Math.max(hit.line, 1), text.lines))
  const from = line.from + Math.min(hit.column, line.length)
  return { from, to: Math.min(from + hit.length, line.to) }
}

/**
 * Takes a file's list of hits into the state that owns its text. The list may have grown since it
 * was last given; the places already made stay where the edits have taken them.
 */
export const placeSearchHits = StateEffect.define<readonly FoundHit[]>()

/** A list of hits and where each of them is now. */
export const placedHitsField = StateField.define<{
  readonly list: readonly FoundHit[]
  readonly places: readonly SearchHitRange[]
} | null>({
  create: () => null,
  update(value, tr) {
    const held =
      value !== null && tr.docChanged
        ? { list: value.list, places: moved(value.places, tr.changes) }
        : value
    for (const effect of tr.effects) {
      if (!effect.is(placeSearchHits)) continue
      const list = effect.value
      const kept = held?.list === list ? held.places : []
      const added = list.slice(kept.length).map((hit) => placeIn(tr.state.doc, hit))
      return { list, places: [...kept, ...added] }
    }
    return held
  },
})

const NONE: readonly SearchHitRange[] = []

const hitsField = StateField.define<readonly SearchHitRange[]>({
  create: () => NONE,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchHits)) return effect.value
    }
    return tr.docChanged && value.length > 0 ? moved(value, tr.changes) : value
  },
  // Every hit shows in the text in the muted Find color; the one a click opened is drawn over it.
  provide: (field) =>
    EditorView.decorations.compute([field, searchMarksField], (state) =>
      Decoration.set(
        searchHitsOf(state)
          .filter((hit) => hit.to > hit.from)
          .map((hit) => hitMark.range(hit.from, hit.to)),
        true,
      ),
    ),
})
const hitMark = Decoration.mark({ class: 'cm-md-hit' })

/** The places set by `setSearchHits`, mapped through every edit since, shown or not. */
export function heldSearchHits(state: EditorState): readonly SearchHitRange[] {
  return state.field(hitsField, false) ?? NONE
}

/** The places that show: all that are held, or none while the app hides the search's marks. */
export function searchHitsOf(state: EditorState): readonly SearchHitRange[] {
  return searchMarksVisible(state) ? heldSearchHits(state) : NONE
}

/**
 * Escape dismisses the search's marks. It comes after every other use of the key in the editor, and
 * takes the key only when there is a mark to remove.
 */
const dismissKey = Prec.low(
  keymap.of([
    {
      key: 'Escape',
      run: (view) => {
        const marks = searchMarksOf(view.state)
        const jumped = revealedRange(view.state)?.search === true
        if (marks?.shown !== true) return false
        if (!jumped && heldSearchHits(view.state).length === 0) return false
        if (jumped) view.dispatch({ effects: revealMarkEffect.of(null) })
        marks.dismiss()
        return true
      },
    },
  ]),
)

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

const ticks = ViewPlugin.fromClass(
  class {
    readonly #view: EditorView
    #overlay: HTMLElement | null = null
    readonly #matches: MatchFollow
    /** A measure queued before a tab switch still runs after it; it must not draw for a gone plugin. */
    #gone = false

    constructor(view: EditorView) {
      this.#view = view
      this.#matches = new MatchFollow(view, () => {
        this.#measure()
      })
      this.#measure()
    }

    update(update: ViewUpdate): void {
      if (
        this.#matches.update(update) ||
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
      this.#matches.destroy()
      this.#overlay?.remove()
      this.#overlay = null
    }

    #measure(): void {
      this.#view.requestMeasure<Measured | null>({
        key: this,
        read: (view) => {
          const drawn = this.#matches.drawn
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
  return [hitsField, searchMarksField, dismissKey, ticks, ticksTheme]
}
