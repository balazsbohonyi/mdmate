/**
 * The minimap of a live preview tab: a picture of the page, painted from the editor's heights and
 * the preview's own rules, since only the lines near the view are in the page. The text column is
 * scaled to the minimap's width, and each line or block takes the height it has on the page. What
 * the page hides is left out, headings are body size in their color and heavier, tables are grids,
 * and pictures are thumbnails.
 *
 * `readPage` asks the editor for the lines and blocks the canvas shows, in a measure's read.
 * `paintPage` paints them. A line's wrapping is worked out from its text, so a row can differ from
 * the page's where letters are not all one width; the line keeps its height.
 */
import { syntaxTree } from '@codemirror/language'
import { Facet, type EditorState } from '@codemirror/state'
import type { BlockInfo, EditorView } from '@codemirror/view'
import { highlightTree, type Highlighter } from '@lezer/highlight'
import type { Stretch } from './findScan'
import { blockField } from './livePreview/blocks/field'
import { imageSizeOf } from './livePreview/blocks/image'
import type { Inline, TableModel } from './livePreview/blocks/scan'
import { MermaidWidget } from './livePreview/blocks/diagramWidget'
import {
  FrontmatterWidget,
  ImageWidget,
  MathBlockWidget,
  shownSize,
  TableWidget,
  type BlockWidget,
} from './livePreview/blocks/widgets'
import { classes, scanPreview, type PreviewItem } from './livePreview/scan'
import { flowchartRects, sigmaRects, type GlyphRect } from './minimapGlyphs'
import { rowRuns } from './minimapModel'
import {
  fitted,
  flowLine,
  marksIn,
  pageTop,
  runsOf,
  tableShares,
  type PageScreen,
  type Part,
} from './minimapPage'
import { thumbnailOf } from './minimapPictures'

/** Keeps the minimap of the text, whatever the tab draws: for a file above the size limit. */
export const minimapOfText = Facet.define<boolean, boolean>({
  combine: (values) => values.includes(true),
})

/** True while `state` draws live preview and its minimap is to paint that page. */
export const drawsPreview = (state: EditorState): boolean =>
  state.field(blockField, false) !== undefined && !state.facet(minimapOfText)

/** A line longer than this is read only where the canvas shows it. */
const LONG = 4000
/** The part of a line's height a letter's block takes. */
const GLYPH = 0.55
/** The padding above and below a block picture, as in its theme. */
const PICTURE_PADDING = 14
/** The room above and below a display formula: 0.5em of the 16 px body size (`.cm-md-math-block`, blocks/theme.ts). */
const MATH_PADDING = 8
/** The part of its column a display formula's box takes, in the middle of it: formulas are narrow. */
const MATH_SHARE = 0.5
/** The side of the mark in the box of a formula or a diagram, in the page's pixels (it does not scale with the page). */
const MARK_SIZE = 18
/** The room a mark leaves around itself in its box, in the page's pixels, below which the box has none. */
const MARK_ROOM = 2
/** The room above and below a table, as in its theme. */
const TABLE_PADDING = 8
/** What stands for a picture inside text whose size is not known, in the page's pixels. */
const INLINE_BOX = 20

export interface PageRead {
  readonly screen: PageScreen
  /** The minimap's CSS pixels for one pixel of the page. */
  readonly scale: number
  /** The height of the page at the top of the canvas. */
  readonly top: number
  readonly textWidth: number
  /** The width of the page's content, which no picture is wider than. */
  readonly column: number
  readonly charWidth: number
  readonly lineHeight: number
  /** The lines and blocks the canvas shows, in order. */
  readonly blocks: readonly BlockInfo[]
}

/**
 * The width of the page's text column. With word wrap off the content is as wide as its longest
 * line, which changes as lines come into view, so it is the part of the column that is in view.
 */
function columnWidth(view: EditorView): number {
  const content = view.contentDOM
  if (view.lineWrapping) return content.clientWidth
  const scroller = view.scrollDOM
  const start =
    content.getBoundingClientRect().left -
    scroller.getBoundingClientRect().left +
    scroller.scrollLeft
  const end = Number.parseFloat(getComputedStyle(scroller).paddingInlineEnd) || 0
  return Math.min(content.clientWidth, scroller.clientWidth - start - end)
}

/** The room a line keeps at its sides, as CodeMirror's base theme has it. */
const LINE_PADDING = 8

/** What the canvas of `across` by `down` CSS pixels shows. Reads layout: for a measure's read. */
export function readPage(view: EditorView, across: number, down: number): PageRead {
  const doc = view.state.doc
  const textWidth = Math.max(1, columnWidth(view))
  const scale = across / textWidth
  const screen: PageScreen = {
    above: view.scrollDOM.scrollTop - view.documentPadding.top,
    height: view.scrollDOM.clientHeight,
    total: view.lineBlockAt(doc.length).bottom,
  }
  const top = pageTop(screen, scale, down)
  const end = top + down / scale
  const blocks: BlockInfo[] = []
  let block = view.lineBlockAtHeight(top)
  for (;;) {
    blocks.push(block)
    if (block.bottom >= end || block.to >= doc.length) break
    block = view.lineBlockAt(block.to + 1)
  }
  return {
    screen,
    scale,
    top,
    textWidth,
    column: view.contentDOM.clientWidth,
    charWidth: Math.max(1, view.defaultCharacterWidth),
    lineHeight: Math.max(1, view.defaultLineHeight),
    blocks,
  }
}

/** What paints on the canvas, in its own pixels. */
export interface Brush {
  fill(token: string, x: number, y: number, width: number, height: number): void
  /** A faint fill, under what marks a whole row. */
  tint(token: string, y: number, width: number, height: number): void
  picture(image: ImageBitmap, x: number, y: number, width: number, height: number): void
}

/** The marks of one color, and the stretches of them that reach into a part of the text. */
export interface Marking {
  readonly token: string
  readonly within: (from: number, to: number) => readonly Stretch[]
}

export interface PageCanvas {
  readonly across: number
  readonly down: number
  /** The canvas's pixels for one CSS pixel. */
  readonly ratio: number
  readonly wrap: boolean
  readonly highlighter: Highlighter
  /** The marks under the text, then the ones over it. */
  readonly under: Marking
  readonly over: Marking
}

/** The stretch of a line that is read: all of it, or of a long one what the canvas shows. */
interface Read {
  readonly block: BlockInfo
  readonly from: number
  readonly to: number
  /** The end of the line itself, past `to` in a long line read in part. */
  readonly end: number
  /** The part of the block's height the stretch takes, from its top. */
  readonly top: number
  readonly height: number
}

type Drawn = BlockWidget | undefined

/** The block widget that stands for the whole of `block`, and the pictures inside its text. */
function widgetsIn(
  state: EditorState,
  block: BlockInfo,
): { whole: Drawn; inline: { from: number; to: number; widget: ImageWidget }[] } {
  let whole: Drawn
  const inline: { from: number; to: number; widget: ImageWidget }[] = []
  state.field(blockField, false)?.set.between(block.from, block.to, (from, to, decoration) => {
    const widget = (decoration.spec as { widget: BlockWidget }).widget
    if (widget instanceof ImageWidget && !widget.block) {
      if (from >= block.from && to <= block.to) inline.push({ from, to, widget })
    } else if (from === block.from && to === block.to) whole = widget
  })
  return { whole, inline }
}

/** The items of `list`, which are in any order, that reach into each of the stretches. */
function perStretch<T>(
  stretches: readonly Read[],
  list: readonly T[],
  range: (item: T) => readonly [number, number],
): T[][] {
  const found: T[][] = stretches.map(() => [])
  for (const item of list) {
    const [from, to] = range(item)
    let low = 0
    let high = stretches.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((stretches[middle]?.to ?? 0) < from) low = middle + 1
      else high = middle
    }
    for (let at = low; (stretches[at]?.from ?? Infinity) <= to; at++) found[at]?.push(item)
  }
  return found
}

const rangeOf = (item: PreviewItem): readonly [number, number] => {
  if (
    item.type === 'swatch' ||
    item.type === 'copy' ||
    item.type === 'diagramPreview' ||
    item.type === 'diagramRendered'
  )
    return [item.at, item.at]
  if (item.type === 'line' || item.type === 'indent') return [item.from, item.from]
  return [item.from, item.to]
}

/** The tokens the preview's own marks give their letters, over the syntax colors. */
const MARK_TOKENS: Readonly<Record<string, string>> = {
  [classes.link]: 'syntax-link',
  [classes.code]: 'syntax-code',
  [classes.codeSelected]: 'foreground',
  [classes.listMark]: 'syntax-marker',
}

interface Span {
  readonly from: number
  readonly to: number
  readonly token: string
}

/** The letters a line shows, and the pictures among them, with their colors. */
function partsOf(
  text: string,
  read: Read,
  items: readonly PreviewItem[],
  spans: readonly Span[],
  lineTokens: { heading: boolean; quote: boolean },
  boxes: ReadonlyMap<number, Part>,
): Part[] {
  const { from, to } = read
  const length = to - from
  const tokens = new Array<string | null>(length).fill(null)
  const hidden = new Uint8Array(length)
  const paint = (start: number, end: number, token: string): void => {
    tokens.fill(token, Math.max(0, start - from), Math.max(0, Math.min(length, end - from)))
  }
  for (const span of spans) paint(span.from, span.to, span.token)
  /** Text the page puts in the line, and pieces that stand for stretches of it. */
  const added = new Map<number, Part>(boxes)
  for (const item of items) {
    if (item.type === 'mark') {
      const token = MARK_TOKENS[item.class]
      if (token !== undefined) paint(item.from, item.to, token)
    } else if (item.type === 'hide') {
      hidden.fill(1, Math.max(0, item.from - from), Math.max(0, Math.min(length, item.to - from)))
    } else if (item.type === 'bullet') {
      added.set(item.from, { from: item.from, to: item.to, text: '-', token: 'syntax-marker' })
    } else if (item.type === 'checkbox') {
      added.set(item.from, { from: item.from, to: item.to, text: 'xx', token: 'syntax-marker' })
    }
  }
  if (lineTokens.heading) tokens.fill('syntax-heading')
  else if (lineTokens.quote) {
    for (let at = 0; at < length; at++) tokens[at] ??= 'syntax-quote'
  }
  const indents = new Map(
    items.flatMap((item) => (item.type === 'indent' ? [[item.from, item.text] as const] : [])),
  )

  const parts: Part[] = []
  let start = -1
  const flush = (end: number): void => {
    if (start < 0) return
    parts.push({
      from: from + start,
      to: from + end,
      text: text.slice(start, end),
      token: tokens[start] ?? null,
    })
    start = -1
  }
  for (let at = 0; at < length; at++) {
    const here = from + at
    const indent = indents.get(here)
    if (indent !== undefined) {
      flush(at)
      parts.push({ from: here, to: here, text: indent, token: null })
    }
    const piece = added.get(here)
    if (piece !== undefined) {
      flush(at)
      parts.push(piece)
      at += Math.max(1, piece.to - piece.from) - 1
      continue
    }
    if (hidden[at] === 1) {
      flush(at)
      continue
    }
    if (start >= 0 && tokens[at] !== tokens[start]) flush(at)
    if (start < 0) start = at
  }
  flush(length)
  return parts
}

/** The letters of a table cell, for the length of its blocks. */
const plain = (runs: readonly Inline[]): string =>
  runs
    .map((run) => ('text' in run ? run.text : run.type === 'math' ? run.tex : plain(run.children)))
    .join('')

interface Cells {
  /** The text of each cell, row by row, the head first. */
  readonly rows: readonly (readonly string[])[]
  /** The longest text of each column. */
  readonly longest: readonly number[]
}

const tables = new WeakMap<TableModel, Cells>()

function cellsOf(model: TableModel): Cells {
  let held = tables.get(model)
  if (held === undefined) {
    const rows = [model.head, ...model.rows].map((row) => row.map((cell) => plain(cell.runs)))
    const longest = model.head.map((_, column) =>
      rows.reduce((most, row) => Math.max(most, row[column]?.length ?? 0), 1),
    )
    held = { rows, longest }
    tables.set(model, held)
  }
  return held
}

export function paintPage(
  state: EditorState,
  read: PageRead,
  canvas: PageCanvas,
  brush: Brush,
): void {
  const { across, down, ratio, wrap, under, over } = canvas
  const doc = state.doc
  const scale = read.scale * ratio
  const column = read.charWidth * scale
  const columns = Math.max(1, Math.floor((read.textWidth - LINE_PADDING) / read.charWidth))
  const glyph = Math.max(1, Math.round(read.lineHeight * scale * GLYPH))
  const y = (height: number): number => Math.round((height - read.top) * scale)
  const x = (at: number): number => Math.round(at * column)
  const span = (from: number, length: number): [number, number] => [
    x(from),
    Math.max(1, x(from + length) - x(from)),
  ]
  const end = read.top + down / scale

  /** The mark `rects` draws, in the middle of the box at (`left`, `top`), unless the box is too small for it. */
  const mark = (
    rects: (size: number) => readonly GlyphRect[],
    left: number,
    top: number,
    width: number,
    height: number,
  ): void => {
    const size = Math.max(6, Math.round(MARK_SIZE * ratio))
    const room = Math.round(MARK_ROOM * ratio) * 2
    if (width < size + room || height < size + room) return
    const at = left + Math.round((width - size) / 2)
    const from = top + Math.round((height - size) / 2)
    for (const [dx, dy, w, h] of rects(size)) brush.fill('foreground', at + dx, from + dy, w, h)
  }

  /** A thumbnail of `widget`, or a box where there is none yet. */
  const picture = (
    widget: ImageWidget,
    left: number,
    top: number,
    maxWidth: number,
    maxHeight: number,
  ): void => {
    const src = widget.src
    const known = src === null ? undefined : imageSizeOf(src)
    const wanted = known === undefined ? undefined : shownSize(known, widget.width, widget.height)
    const thumbnail =
      src === null
        ? null
        : thumbnailOf(
            src,
            widget.local,
            Math.max(1, Math.ceil(Math.min(read.textWidth, wanted?.width ?? Infinity) * scale)),
          )
    if (thumbnail === null) {
      const width = Math.min(maxWidth, wanted?.width ?? widget.width ?? maxWidth)
      const height = Math.min(maxHeight, wanted?.height ?? maxHeight)
      brush.fill('muted', left, y(top), Math.round(width * scale), Math.round(height * scale))
      return
    }
    const natural = known ?? thumbnail
    const shown = shownSize(natural, widget.width, widget.height)
    const size = fitted(shown.width, shown.height, maxWidth, maxHeight)
    brush.picture(
      thumbnail.image,
      left,
      y(top),
      Math.max(1, Math.round(size.width * scale)),
      Math.max(1, Math.round(size.height * scale)),
    )
  }

  const table = (widget: TableWidget, block: BlockInfo): void => {
    const cells = cellsOf(widget.model)
    const indent = widget.indent.length
    const shares = tableShares(cells.longest, Math.max(1, columns - indent))
    const lines = cells.rows.map((row) =>
      row.reduce(
        (most, text, at) =>
          Math.max(most, Math.ceil(text.length / Math.max(1, (shares[at] ?? 1) - 2))),
        1,
      ),
    )
    const total = lines.reduce((sum, count) => sum + count, 0)
    const padding = Math.min(TABLE_PADDING, block.height / 4)
    const line = (block.height - 2 * padding) / total
    const width = shares.reduce((sum, share) => sum + share, 0)
    let top = block.top + padding
    cells.rows.forEach((row, at) => {
      const height = line * (lines[at] ?? 1)
      const from = top
      top += height
      if (from + height < read.top || from > end) return
      brush.fill('border', x(indent), y(from), x(width), 1)
      if (at === cells.rows.length - 1) brush.fill('border', x(indent), y(top), x(width), 1)
      let left = indent
      shares.forEach((share, cell) => {
        brush.fill('border', x(left), y(from), 1, y(top) - y(from))
        const inner = Math.max(1, share - 2)
        const text = row[cell] ?? ''
        const wrapped = lines[at] ?? 1
        for (let n = 0; n < wrapped; n++) {
          const piece = text.slice(n * inner, (n + 1) * inner)
          const middle = y(from + line * (n + 0.5)) - Math.floor(glyph / 2)
          for (const run of rowRuns(piece, [], inner)) {
            const [start, length] = span(left + 1 + run.column, run.length)
            brush.fill('foreground', start, middle, length, at === 0 ? glyph + 1 : glyph)
          }
        }
        left += share
      })
      brush.fill('border', x(width + indent), y(from), 1, y(top) - y(from))
    })
  }

  // What each line or block is, and how much of a long line is read.
  const texts: Read[] = []
  const pictures = new Map<number, { from: number; to: number; widget: ImageWidget }[]>()
  for (const block of read.blocks) {
    const { whole, inline } = widgetsIn(state, block)
    if (whole !== undefined) {
      for (const mark of [under, over]) {
        if (mark.within(block.from, block.to).length === 0) continue
        brush.tint(mark.token, y(block.top), across, Math.max(1, y(block.bottom) - y(block.top)))
      }
      if (whole instanceof TableWidget) table(whole, block)
      else if (whole instanceof ImageWidget) {
        const padding = Math.min(PICTURE_PADDING, block.height / 4)
        picture(whole, 0, block.top + padding, read.textWidth, block.height - 2 * padding)
      } else if (whole instanceof MermaidWidget) {
        // A diagram is a box, as wide as its drawing once that is known, with a mark in it: its drawing is
        // too fine for the picture, and its text is not on the page.
        const padding = Math.min(PICTURE_PADDING, block.height / 4)
        const left = x(whole.item.indent.length)
        const room = Math.max(1, across - left)
        const drawn = whole.drawnWidth
        const width = drawn === null ? room : Math.max(1, Math.min(room, Math.round(drawn * scale)))
        const top = y(block.top + padding)
        const height = Math.max(1, Math.round((block.height - 2 * padding) * scale))
        brush.fill('muted', left, top, width, height)
        mark(flowchartRects, left, top, width, height)
      } else if (whole instanceof MathBlockWidget) {
        // A formula is a box in the middle of its column: its glyphs are too fine for the picture.
        const padding = Math.min(MATH_PADDING, block.height / 4)
        const left = x((whole.item.shift + whole.item.indent).length)
        const room = Math.max(1, across - left)
        const width = Math.max(1, Math.round(room * MATH_SHARE))
        const boxLeft = left + Math.round((room - width) / 2)
        const top = y(block.top + padding)
        const height = Math.max(1, Math.round((block.height - 2 * padding) * scale))
        brush.fill('muted', boxLeft, top, width, height)
        mark(sigmaRects, boxLeft, top, width, height)
      } else if (whole instanceof FrontmatterWidget) {
        const height = Math.max(1, Math.round(read.lineHeight * scale))
        brush.fill('muted', 0, y(block.top + block.height / 4), x(14), height)
      }
      continue
    }
    if (inline.length > 0) pictures.set(block.from, inline)
    let from = block.from
    let to = block.to
    let top = block.top
    let height = block.height
    if (to - from > LONG) {
      const rows = wrap ? Math.ceil((to - from) / columns) : 1
      const row = block.height / rows
      const first = Math.max(0, Math.floor((read.top - block.top) / row))
      // No more than the canvas can show, should the page wrap the line unlike this count.
      const most = first + Math.ceil((end - read.top) / read.lineHeight) + 1
      const last = Math.max(first + 1, Math.min(rows, most, Math.ceil((end - block.top) / row)))
      from = block.from + first * columns
      to = Math.min(block.to, block.from + last * columns)
      top = block.top + first * row
      height = (last - first) * row
    }
    texts.push({ block, from, to, end: block.to, top, height })
  }

  const ranges: { from: number; to: number }[] = []
  for (const text of texts) {
    const last = ranges.at(-1)
    if (last !== undefined && text.from <= last.to + 1) last.to = text.to
    else ranges.push({ from: text.from, to: text.to })
  }
  const items = scanPreview(state, ranges)
  const spans: Span[] = []
  const tree = syntaxTree(state)
  for (const range of ranges) {
    highlightTree(
      tree,
      canvas.highlighter,
      (from, to, found) => {
        spans.push({ from, to, token: found.slice(found.lastIndexOf(' ') + 1) })
      },
      range.from,
      range.to,
    )
  }
  const itemsAt = perStretch(texts, items, rangeOf)
  const spansAt = perStretch(texts, spans, (found) => [found.from, found.to] as const)

  texts.forEach((text, index) => {
    const here = itemsAt[index] ?? []
    const lineClass = here
      .flatMap((item) =>
        item.type === 'line' && item.from === text.block.from ? [item.class] : [],
      )
      .join(' ')
    const has = (name: string): boolean => lineClass.split(' ').includes(name)
    const heading = has('cm-md-h')
    if (has('cm-md-box')) {
      const top = y(text.top)
      brush.fill('syntax-code-background', 0, top, across, y(text.top + text.height) - top)
    }
    if (has(classes.rule)) brush.fill('border', 0, y(text.top + text.height / 2), across, 1)

    const boxes = new Map<number, Part>(
      (pictures.get(text.block.from) ?? []).map(({ from, to, widget }) => {
        const known = widget.src === null ? undefined : imageSizeOf(widget.src)
        const size = known === undefined ? undefined : shownSize(known, widget.width, widget.height)
        const width = Math.min(read.textWidth, size?.width ?? widget.width ?? INLINE_BOX)
        return [
          from,
          {
            from,
            to,
            box: {
              columns: width / read.charWidth,
              height: size?.height ?? widget.height ?? INLINE_BOX,
              id: String(from),
            },
          },
        ]
      }),
    )
    const parts = partsOf(
      doc.sliceString(text.from, text.to),
      text,
      here,
      spansAt[index] ?? [],
      { heading, quote: has(classes.quote) },
      boxes,
    )
    const flow = flowLine(parts, columns, wrap)
    const weights = flow.rows.map((row) => Math.max(read.lineHeight, row.box))
    const share = text.height / weights.reduce((sum, weight) => sum + weight, 0)
    const tops: number[] = []
    let top = text.top
    for (const weight of weights) {
      tops.push(top)
      top += weight * share
    }
    tops.push(top)
    const row = (at: number): [number, number] => {
      const start = y(tops[at] ?? text.top)
      return [start, Math.max(1, y(tops[at + 1] ?? top) - start)]
    }

    // A mark past the end of the line has its break, where the stretch read reaches it.
    const lineEnd = text.to === text.end ? text.end : Infinity
    const rowMarks = (mark: Marking): ReturnType<typeof marksIn> => {
      const found = mark
        .within(text.from, text.to + 1)
        .filter((m) => m.to > text.from && m.from <= text.to)
        .flatMap((m) => marksIn(flow, Math.max(m.from, text.from), m.to, lineEnd))
      for (const at of new Set(found.map((m) => m.row))) {
        const [start, height] = row(at)
        brush.tint(mark.token, start, across, height)
      }
      return found
    }
    for (const mark of rowMarks(under)) {
      if (mark.length === 0) continue
      const [start, height] = row(mark.row)
      const [left, width] = span(mark.column, mark.length)
      brush.fill(under.token, left, start, width, height)
    }
    const found = rowMarks(over)

    flow.rows.forEach((_, at) => {
      const [start, height] = row(at)
      if (start > down || start + height < 0) return
      const middle = start + Math.max(0, Math.floor((height - glyph) / 2))
      for (const run of runsOf(flow, at)) {
        const [left, width] = span(run.column, run.length)
        brush.fill(run.token ?? 'foreground', left, middle, width, heading ? glyph + 1 : glyph)
      }
    })
    for (const box of flow.boxes) {
      const inside = (pictures.get(text.block.from) ?? []).find((p) => String(p.from) === box.id)
      if (inside === undefined) continue
      const from = tops[box.row] ?? text.top
      // No taller than its row, which is less than the picture while the line is unmeasured.
      const room = (tops[box.row + 1] ?? from + box.height) - from
      picture(
        inside.widget,
        x(box.column),
        from,
        box.columns * read.charWidth,
        Math.min(box.height, room),
      )
    }
    for (const mark of found) {
      if (mark.length === 0) continue
      const [start, height] = row(mark.row)
      const [left, width] = span(mark.column, mark.length)
      brush.fill(over.token, left, start, width, height)
    }
  })
}
