/**
 * The rules of the preview minimap that need no page: where its window and shade are over a page
 * drawn small, how a line of shown text wraps into rows, where a mark lands in them, and the
 * columns of a table. `minimapPreview.ts` reads the editor and paints.
 *
 * Heights are the page's CSS pixels. `scale` is the minimap's pixels for one pixel of the page.
 */

/** A tab moves to the next multiple of this many columns. */
const TAB = 4

/** Stands in the shown text for each column of a box, so no row breaks at it. */
const BOX = '\u0001'

export interface PageScreen {
  /** How far the top of the screen is below the top of the document. */
  readonly above: number
  /** The height of the screen. */
  readonly height: number
  /** The height of the document. */
  readonly total: number
}

const within = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value))

/**
 * The height of the page at the top of a canvas `canvas` pixels tall. A page that fits starts at
 * its top. A longer one moves with the screen: at its start the canvas starts there, and at its end
 * the canvas ends there, so what is on screen is always on it.
 */
export function pageTop(screen: PageScreen, scale: number, canvas: number): number {
  const span = canvas / scale
  if (screen.total <= span) return 0
  const room = screen.total - screen.height
  return (room > 0 ? within(screen.above / room, 0, 1) : 0) * (screen.total - span)
}

/** Where the shade over the part on screen lies on the minimap, never above its top. */
export function shadeOf(
  screen: PageScreen,
  scale: number,
  top: number,
): { readonly top: number; readonly height: number } {
  // The room above the first line has no place on the minimap.
  return { top: Math.max(0, (screen.above - top) * scale), height: screen.height * scale }
}

/** The height of the page pressed at `at` on the minimap. */
export function pressedPlace(screen: PageScreen, scale: number, top: number, at: number): number {
  return within(top + at / scale, 0, screen.total)
}

/** Where the screen's top goes when the shade's top is dragged to `at`: `pageTop` the other way. */
export function draggedPlace(
  screen: PageScreen,
  scale: number,
  canvas: number,
  at: number,
): number | 'end' {
  const room = screen.total - screen.height
  if (room <= 0 || at <= 0) return 0
  const span = canvas / scale
  const above =
    screen.total <= span || span <= screen.height
      ? at / scale
      : ((at / scale) * room) / (span - screen.height)
  return above >= room ? 'end' : above
}

/** A stretch of the text a line shows: its letters, or a box such as a picture inside the text. */
export type Part =
  | {
      readonly from: number
      /** The same as `from` for text the page adds, which no mark reaches. */
      readonly to: number
      readonly text: string
      /** A theme token, or null for the text color. */
      readonly token: string | null
    }
  | {
      readonly from: number
      readonly to: number
      readonly box: { readonly columns: number; readonly height: number; readonly id: string }
    }

interface Segment {
  /** Where it starts in the shown text, and how many columns it takes there. */
  readonly at: number
  readonly length: number
  readonly from: number
  readonly to: number
  readonly token: string | null
  readonly box: { readonly height: number; readonly id: string } | null
}

export interface FlowRow {
  /** The stretch of the shown text it holds. */
  readonly from: number
  readonly to: number
  /** The height of the tallest box in it, 0 for none. */
  readonly box: number
}

export interface Flow {
  readonly shown: string
  readonly segments: readonly Segment[]
  readonly rows: readonly FlowRow[]
  readonly boxes: readonly {
    readonly row: number
    readonly column: number
    readonly columns: number
    readonly height: number
    readonly id: string
  }[]
}

/**
 * A line as the page shows it, in rows of `columns`. With `wrap` a row ends after a blank where it
 * can, as the page breaks a line; without it a line is one row, cut at the width.
 */
export function flowLine(parts: readonly Part[], columns: number, wrap: boolean): Flow {
  let shown = ''
  const segments: Segment[] = []
  const add = (text: string, from: number, to: number, token: string | null): void => {
    if (text === '') return
    segments.push({ at: shown.length, length: text.length, from, to, token, box: null })
    shown += text
  }
  for (const part of parts) {
    if ('box' in part) {
      const length = within(Math.round(part.box.columns), 1, columns)
      segments.push({
        at: shown.length,
        length,
        from: part.from,
        to: part.to,
        token: null,
        box: part.box,
      })
      shown += BOX.repeat(length)
      continue
    }
    const added = part.from === part.to
    let done = 0
    while (done < part.text.length) {
      const tab = part.text.indexOf('\t', done)
      const end = tab < 0 ? part.text.length : tab
      const from = added ? part.from : part.from + done
      add(part.text.slice(done, end), from, added ? from : part.from + end, part.token)
      if (tab < 0) break
      const at = added ? part.from : part.from + tab
      add(' '.repeat(TAB - (shown.length % TAB)), at, added ? at : at + 1, part.token)
      done = tab + 1
    }
  }

  const boxes = segments.filter((segment) => segment.box !== null)
  const rows: FlowRow[] = []
  const placed: Flow['boxes'][number][] = []
  let next = 0
  let start = 0
  do {
    let end = shown.length
    if (end - start > columns) {
      const blank = wrap ? shown.lastIndexOf(' ', start + columns) : -1
      end = blank >= start ? blank + 1 : start + columns
      // A box is not cut: it moves to the next row, or, first in this one, ends it. A line that
      // does not wrap has no next row.
      const cut = wrap ? boxes.find((box) => box.at < end && box.at + box.length > end) : undefined
      if (cut !== undefined) end = cut.at > start ? cut.at : cut.at + cut.length
    }
    let tall = 0
    for (let box = boxes[next]; box !== undefined && box.at < end; box = boxes[++next]) {
      const held = box.box
      if (held === null) continue
      tall = Math.max(tall, held.height)
      placed.push({
        row: rows.length,
        column: box.at - start,
        columns: box.length,
        height: held.height,
        id: held.id,
      })
    }
    rows.push({ from: start, to: end, box: tall })
    start = end
  } while (wrap && start < shown.length)
  return { shown, segments, rows, boxes: placed }
}

export interface RowRun {
  readonly column: number
  readonly length: number
  readonly token: string | null
}

/** The blocks of a row: each stretch of letters that are not blank and share a token. */
export function runsOf(flow: Flow, row: number): RowRun[] {
  const held = flow.rows[row]
  if (held === undefined) return []
  const runs: { column: number; length: number; token: string | null }[] = []
  for (const segment of flow.segments) {
    if (segment.at >= held.to) break
    if (segment.box !== null || segment.at + segment.length <= held.from) continue
    const end = Math.min(held.to, segment.at + segment.length)
    for (let at = Math.max(held.from, segment.at); at < end; at++) {
      const code = flow.shown.charCodeAt(at)
      if (code === 32 || code === 160) continue
      const column = at - held.from
      const last = runs.at(-1)
      if (last?.token === segment.token && last.column + last.length === column) last.length++
      else runs.push({ column, length: 1, token: segment.token })
    }
  }
  return runs
}

export interface RowMark {
  readonly row: number
  readonly column: number
  /** 0 when what is marked is not shown: the row is marked, and no word in it. */
  readonly length: number
}

/**
 * Where the stretch `from` to `to` of the document is among the rows. A stretch that goes past
 * `lineEnd` has the line break, one column past the text.
 */
export function marksIn(flow: Flow, from: number, to: number, lineEnd: number): RowMark[] {
  const marks: { row: number; column: number; length: number }[] = []
  const rowOf = (at: number): number => {
    const found = flow.rows.findIndex((row) => at < row.to)
    return found < 0 ? flow.rows.length - 1 : found
  }
  for (const segment of flow.segments) {
    if (segment.from >= to || segment.to <= from) continue
    // Letter for letter where the shown text is the document's; else all of the segment.
    const linear = segment.to - segment.from === segment.length
    let at = segment.at + (linear ? Math.max(0, from - segment.from) : 0)
    const end = segment.at + (linear ? Math.min(segment.length, to - segment.from) : segment.length)
    while (at < end) {
      const row = rowOf(at)
      const held = flow.rows[row]
      if (held === undefined) break
      const stop = row === flow.rows.length - 1 ? end : Math.min(end, held.to)
      if (stop <= at) break
      const last = marks.at(-1)
      if (last?.row === row && last.column + last.length === at - held.from) {
        last.length += stop - at
      } else marks.push({ row, column: at - held.from, length: stop - at })
      at = stop
    }
  }
  const lastRow = flow.rows.length - 1
  if (to > lineEnd) {
    const start = flow.rows[lastRow]?.from ?? 0
    marks.push({ row: lastRow, column: flow.shown.length - start, length: 1 })
  }
  if (marks.length > 0) return marks
  const after = flow.segments.find((segment) => segment.to > from)
  const at = after?.at ?? flow.shown.length
  const row = after === undefined ? lastRow : rowOf(at)
  return [{ row, column: at - (flow.rows[row]?.from ?? 0), length: 0 }]
}

/**
 * The widths of a table's columns, in columns of the minimap, from the longest text of each. A
 * table narrower than the page keeps the width of its text; a wider one shares the page's.
 */
export function tableShares(longest: readonly number[], columns: number): number[] {
  const wanted = longest.map((letters) => letters + 2)
  const sum = wanted.reduce((total, width) => total + width, 0)
  if (sum <= columns) return wanted
  return wanted.map((width) => Math.max(1, Math.floor((width * columns) / sum)))
}

/** The size of a picture shown no larger than it is and no larger than the room it has. */
export function fitted(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, maxWidth / width, maxHeight / height)
  return { width: width * scale, height: height * scale }
}
