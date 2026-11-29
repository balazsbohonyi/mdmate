/**
 * What the minimap draws, worked out from the text alone: its width, which rows of which lines it
 * shows, and the colored runs of one row. Nothing here touches the page.
 *
 * A position in the file is counted in lines, not pixels (`12.5` is half way down the thirteenth
 * line), because the editor only estimates the height of lines it has not drawn. Rows are found by
 * walking from the top visible line, back and forth until the canvas is full, so drawing reads only
 * the lines it shows, however long the file is.
 */

/** A pane narrower than this has no minimap. */
export const MINIMAP_PANE_MIN = 400
/** The most letters of a line one row shows. */
export const MINIMAP_COLUMNS = 120
/** The fewest columns the minimap is drawn with. */
const COLUMNS_MIN = 20
/** Room between the text and the first column, in CSS pixels. */
export const MINIMAP_PAD = 4
/** A tab moves to the next multiple of this many columns. */
const TAB = 4

export interface MinimapSize {
  /** Letters per row. */
  readonly columns: number
  /** One column in device pixels; a row is twice as tall. */
  readonly unit: number
  /** The width on the page in CSS pixels, with the room before the first column. */
  readonly width: number
}

/**
 * The size in a pane of this width, or null for a pane too narrow to have one. The columns are in
 * the same proportion to the pane as one column is to a letter of the text, up to
 * `MINIMAP_COLUMNS`. A column is a whole number of device pixels, so the blocks stay sharp.
 */
export function minimapSize(
  paneWidth: number,
  charWidth: number,
  pixelRatio: number,
): MinimapSize | null {
  if (paneWidth < MINIMAP_PANE_MIN) return null
  const unit = Math.max(1, Math.round(pixelRatio))
  const columnWidth = unit / pixelRatio
  const share = Math.floor(paneWidth / ((Math.max(1, charWidth) + 1) * columnWidth))
  const columns = Math.min(MINIMAP_COLUMNS, Math.max(COLUMNS_MIN, share))
  return { columns, unit, width: columns * columnWidth + MINIMAP_PAD }
}

/** The part of CodeMirror's `Text` that the layout reads. */
export interface Lines {
  readonly lines: number
  line(n: number): { readonly from: number; readonly length: number }
}

/** One row of the canvas: the stretch of the document it shows. */
export interface MinimapRow {
  /** The line it is part of, from 1. */
  readonly line: number
  readonly from: number
  readonly to: number
}

export interface MinimapView {
  /** The position at the top of what is on screen, in lines from 0. */
  readonly top: number
  /** The position at its bottom, at most the number of lines. */
  readonly bottom: number
  readonly columns: number
  /** Whether a long line takes several rows. */
  readonly wrap: boolean
  /** How many rows the canvas holds. */
  readonly capacity: number
}

export interface MinimapLayout {
  readonly rows: readonly MinimapRow[]
  /** The first row that is on screen in the editor, and how many rows are. */
  readonly shownFrom: number
  readonly shownRows: number
  /** Whether the rows are the whole file, from its first to its last. */
  readonly whole: boolean
}

/**
 * The rows of the canvas. In a file with more rows than the canvas, the top of the screen moves
 * down the canvas as the file is scrolled: at the top of the file the canvas starts at the first
 * line, and at the bottom it ends with the last, so what is on screen is always on it.
 */
export function layoutMinimap(doc: Lines, view: MinimapView): MinimapLayout {
  const { columns, wrap, capacity } = view
  if (capacity <= 0) return { rows: [], shownFrom: 0, shownRows: 0, whole: false }
  const read = new Map<number, { from: number; length: number; rows: number }>()
  const lineOf = (n: number): { from: number; length: number; rows: number } => {
    let held = read.get(n)
    if (held === undefined) {
      const { from, length } = doc.line(n)
      held = { from, length, rows: wrap ? Math.max(1, Math.ceil(length / columns)) : 1 }
      read.set(n, held)
    }
    return held
  }
  const rowAt = (line: number, row: number): MinimapRow => {
    const held = lineOf(line)
    const from = held.from + row * columns
    return { line, from, to: Math.min(held.from + held.length, from + columns) }
  }
  /** The line a position is in and the row of that line; `up` takes a row that is only begun. */
  const place = (at: number, up: boolean): { line: number; row: number } => {
    const whole = Math.min(doc.lines - 1, Math.max(0, up ? Math.ceil(at) - 1 : Math.floor(at)))
    const part = Math.min(1, Math.max(0, at - whole))
    const rows = lineOf(whole + 1).rows
    const row = up ? Math.ceil(part * rows) : Math.min(rows - 1, Math.floor(part * rows))
    return { line: whole + 1, row }
  }

  const first = place(view.top, false)
  const last = place(view.bottom, true)
  let shown = 0
  for (let line = first.line; line <= last.line && shown < capacity; line++) {
    const from = line === first.line ? first.row : 0
    const to = line === last.line ? last.row : lineOf(line).rows
    shown += Math.max(0, to - from)
  }
  shown = Math.min(capacity, shown)

  // How far through the file the screen is, by line: 0 at the top, 1 at the bottom.
  const room = doc.lines - (view.bottom - view.top)
  const progress = room > 0 ? Math.min(1, Math.max(0, view.top / room)) : 0

  const above: MinimapRow[] = []
  let back = { ...first }
  /** Takes rows from before the first one until there are `wanted`, or the file begins. */
  const walkBack = (wanted: number): void => {
    while (above.length < wanted) {
      if (back.row === 0) {
        if (back.line === 1) return
        back = { line: back.line - 1, row: lineOf(back.line - 1).rows }
      }
      back = { line: back.line, row: back.row - 1 }
      above.push(rowAt(back.line, back.row))
    }
  }
  walkBack(Math.round(progress * (capacity - shown)))

  const below: MinimapRow[] = []
  for (let line = first.line; line <= doc.lines && above.length + below.length < capacity; line++) {
    const rows = lineOf(line).rows
    for (let row = line === first.line ? first.row : 0; row < rows; row++) {
      if (above.length + below.length >= capacity) break
      below.push(rowAt(line, row))
    }
  }
  // The file ended before the canvas did: the room goes to rows from above.
  walkBack(capacity - below.length)

  const rows = [...above.reverse(), ...below]
  const end = rows.at(-1)
  const whole =
    back.line === 1 &&
    back.row === 0 &&
    end?.line === doc.lines &&
    end.from === rowAt(doc.lines, lineOf(doc.lines).rows - 1).from
  return { rows, shownFrom: above.length, shownRows: shown, whole }
}

/**
 * The position, in lines, that the top of the screen goes to when the top of the shade is dragged
 * to `row` of the canvas, or 'end' for the bottom of the file. The way back of `layoutMinimap`: a
 * whole file lies still under the shade, and a longer one moves with it, so the shade covers the
 * canvas from top to bottom as the text goes from its start to its end.
 */
export function positionForShade(
  doc: Lines,
  view: MinimapView,
  layout: MinimapLayout,
  row: number,
): number | 'end' {
  const room = doc.lines - (view.bottom - view.top)
  if (room <= 0 || row <= 0) return 0
  if (!layout.whole) {
    const share = row / Math.max(1, view.capacity - layout.shownRows)
    return share >= 1 ? 'end' : share * room
  }
  const under = layout.rows[Math.floor(row)]
  if (under === undefined) return 'end'
  const first = layout.rows.findIndex((other) => other.line === under.line)
  let count = 0
  while (layout.rows[first + count]?.line === under.line) count++
  const position = under.line - 1 + (row - first) / count
  return position >= room ? 'end' : position
}

/** Columns of a row. */
export interface Columns {
  readonly column: number
  readonly length: number
}

/**
 * The columns that marked stretches take in a row. The stretches are offsets into the row's text,
 * with tabs as wide as they are drawn; the offset past the text is the line break, one column wide.
 */
export function markRuns(
  text: string,
  marks: readonly { readonly from: number; readonly to: number }[],
  columns: number,
): Columns[] {
  /** The column each offset starts at, up to the one past the line break. */
  const stops = [0]
  for (let at = 0, column = 0; at < text.length; at++) {
    column += text.charCodeAt(at) === 9 ? TAB - (column % TAB) : 1
    stops.push(column)
  }
  stops.push((stops[text.length] ?? 0) + 1)
  const stop = (at: number): number =>
    Math.min(columns, stops[Math.min(text.length + 1, Math.max(0, at))] ?? columns)
  return marks.flatMap((mark) => {
    const column = stop(mark.from)
    const length = stop(mark.to) - column
    return length > 0 ? [{ column, length }] : []
  })
}

/** A stretch of a row drawn in one color. `token` is a theme token, or null for the text color. */
export interface Run {
  readonly column: number
  readonly length: number
  readonly token: string | null
}

/** A colored stretch of a row's text, as offsets into it. */
export interface Span {
  readonly from: number
  readonly to: number
  readonly token: string
}

/**
 * The blocks of one row: a block for each stretch of letters that are not blank and share a color,
 * cut at `columns`. `spans` are in order and do not overlap.
 */
export function rowRuns(text: string, spans: readonly Span[], columns: number): Run[] {
  const runs: { column: number; length: number; token: string | null }[] = []
  let column = 0
  let next = 0
  for (let at = 0; at < text.length && column < columns; at++) {
    const code = text.charCodeAt(at)
    if (code === 9) {
      column += TAB - (column % TAB)
      continue
    }
    if (code === 32 || code === 160) {
      column++
      continue
    }
    while (next < spans.length && (spans[next]?.to ?? 0) <= at) next++
    const span = spans[next]
    const token = span !== undefined && span.from <= at ? span.token : null
    const last = runs.at(-1)
    if (last?.token === token && last.column + last.length === column) last.length++
    else runs.push({ column, length: 1, token })
    column++
  }
  return runs
}
