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
import { HtmlBlockWidget } from './livePreview/blocks/htmlBlock'
import type { HtmlNode, HtmlPicture } from './livePreview/blocks/htmlModel'
import {
  FrontmatterWidget,
  ImageWidget,
  MathBlockWidget,
  shownSize,
  TableWidget,
  type BlockWidget,
} from './livePreview/blocks/widgets'
import { classes, scanPreview, type PreviewItem } from './livePreview/scan'
import {
  HTML5_PATH,
  HTML5_VIEWBOX,
  MERMAID_PATH,
  MERMAID_VIEWBOX,
  pictureRects,
  sigmaRects,
} from './minimapGlyphs'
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
/**
 * The scale a letter's stroke is worked out at, whatever the pane: that of a text column that fills
 * a pane alone in the window. The stroke is a whole number of pixels, so working it out from the
 * pane's own scale made a narrower pane (a split) round up to twice the stroke of a wide one while
 * its text grew a quarter. The rows still sit where the page puts them.
 */
const GLYPH_SCALE = 0.12
/** The padding above and below a block picture, as in its theme. */
const PICTURE_PADDING = 14
/** The room above and below a display formula: 0.5em of the 16 px body size (`.cm-md-math-block`, blocks/theme.ts). */
const MATH_PADDING = 8
/** The side of the mark in the box of a formula or a diagram, in the page's pixels (it does not scale with the page). */
const MARK_SIZE = 13
/** The room a mark leaves around itself in the corner of its box, in the page's pixels, when the box has it to give. */
const MARK_ROOM = 2
/** The color of the mark: the dim one of punctuation, so the box reads as a placeholder and not as text. */
const MARK_TOKEN = 'syntax-marker'
/** The room above and below a table, as in its theme. */
const TABLE_PADDING = 8
/** What stands for a picture inside text whose size is not known, in the page's pixels. */
const INLINE_BOX = 20

/** Where a picture of an HTML block sits in it, in the page's pixels from the block's top left. */
export interface FrameRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** What stands for a picture in the minimap: a widget's, or one of an HTML block's. */
interface PictureLike {
  readonly src: string | null
  /** True for a file on disk. */
  readonly local: boolean
  readonly width: number | null
  readonly height: number | null
}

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
  /** The pictures of the HTML blocks that are on the page, by the start of the block, in document order. */
  readonly frames: ReadonlyMap<number, readonly FrameRect[]>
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

/** Where the pictures sit in each HTML block the editor has drawn. Reads layout: for a measure's read. */
function htmlFrames(view: EditorView): Map<number, FrameRect[]> {
  const found = new Map<number, FrameRect[]>()
  for (const content of view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-html-block')) {
    // What the editor holds is the block, or the row of the item's gap and the block.
    const parent = content.parentElement
    const shell = parent?.classList.contains('cm-md-table-indented') === true ? parent : content
    let at: number
    try {
      at = view.posAtDOM(shell)
    } catch {
      continue
    }
    const origin = shell.getBoundingClientRect()
    found.set(
      at,
      [...content.querySelectorAll('.cm-md-image-frame')].map((frame) => {
        const box = frame.getBoundingClientRect()
        return {
          left: box.left - origin.left,
          top: box.top - origin.top,
          width: box.width,
          height: box.height,
        }
      }),
    )
  }
  return found
}

/** The most blocks whose picture frames are remembered. */
const REMEMBERED = 200
/**
 * Where the pictures of each HTML block were when the block was last on the page, by the block's text
 * and indent. The editor drops the DOM of a block that scrolls out of view, and without this its
 * pictures would leave the minimap while the block keeps its height.
 */
const remembered = new Map<string, readonly FrameRect[]>()

/** The frames of the pictures of `widget`: those on the page, else those last seen there. */
function framesOf(
  widget: HtmlBlockWidget,
  onPage: readonly FrameRect[] | undefined,
): readonly FrameRect[] {
  const key = `${widget.indent}\u0000${widget.source}`
  if (
    onPage !== undefined &&
    onPage.length > 0 &&
    onPage.every((f) => f.width > 0 && f.height > 0)
  ) {
    // Re-set so the most recently seen is the last to go.
    remembered.delete(key)
    remembered.set(key, onPage)
    if (remembered.size > REMEMBERED) {
      const oldest = remembered.keys().next().value
      if (oldest !== undefined) remembered.delete(oldest)
    }
    return onPage
  }
  return remembered.get(key) ?? []
}

/** For tests. */
export function resetRememberedFrames(): void {
  remembered.clear()
}

/** The pictures of `nodes`, in the order they are drawn. */
function picturesOf(nodes: readonly HtmlNode[]): HtmlPicture[] {
  return nodes.flatMap((node) =>
    node.type === 'img' ? [node] : node.type === 'el' ? picturesOf(node.children) : [],
  )
}

/**
 * Each block as tall as the way to the next one. Where the editor has not measured the lines, a
 * line's height is an estimate that need not end at the next line's top (a long paragraph's own
 * height can be far less than the room the stretch gives it), and the page is painted by spreading
 * a line's rows over its height, so the difference was an empty strip that went as the lines were
 * measured. Measured lines meet, and are left as they are.
 */
function reachingTheNext(blocks: readonly BlockInfo[]): BlockInfo[] {
  return blocks.map((block, at) => {
    const next = blocks[at + 1]
    const height = next === undefined ? block.height : next.top - block.top
    if (Math.abs(height - block.height) < 0.01) return block
    return Object.create(block, {
      height: { value: height, enumerable: true },
      bottom: { value: block.top + height, enumerable: true },
    }) as BlockInfo
  })
}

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
    blocks: reachingTheNext(blocks),
    frames: htmlFrames(view),
  }
}

/** What paints on the canvas, in its own pixels. */
export interface Brush {
  fill(token: string, x: number, y: number, width: number, height: number): void
  /** A faint fill, under what marks a whole row. */
  tint(token: string, y: number, width: number, height: number): void
  picture(image: ImageBitmap, x: number, y: number, width: number, height: number): void
  /** A filled shape: the SVG path `path`, drawn on a square of `view` units, scaled to `size` pixels at (`x`, `y`). */
  shape(token: string, path: string, view: number, x: number, y: number, size: number): void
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
  // A column is `unit` device pixels (minimapModel.ts), so the page's scale in device pixels is its columns times `unit`.
  const unit = Math.max(1, Math.round(ratio))
  const glyph = Math.max(1, Math.round(read.lineHeight * GLYPH_SCALE * unit * GLYPH))
  const y = (height: number): number => Math.round((height - read.top) * scale)
  const x = (at: number): number => Math.round(at * column)
  const span = (from: number, length: number): [number, number] => [
    x(from),
    Math.max(1, x(from + length) - x(from)),
  ]
  const end = read.top + down / scale

  /** The mark `draw` paints, in the top right corner of the box at (`left`, `top`), unless the box is too small for it. */
  const mark = (
    draw: (size: number, at: number, from: number) => void,
    left: number,
    top: number,
    width: number,
    height: number,
  ): void => {
    const size = Math.max(6, Math.round(MARK_SIZE * ratio))
    const room = Math.round(MARK_ROOM * ratio) * 2
    if (width < size || height < size) return
    // The room shrinks with the box, so a mark shows in any box it fits, touching its edges at the least.
    const margin = Math.min(
      room / 2,
      Math.floor((height - size) / 2),
      Math.floor((width - size) / 2),
    )
    draw(size, left + width - size - margin, top + margin)
  }
  const sigma = (size: number, at: number, from: number): void => {
    for (const [dx, dy, w, h] of sigmaRects(size)) brush.fill(MARK_TOKEN, at + dx, from + dy, w, h)
  }
  const pictureMark = (size: number, at: number, from: number): void => {
    for (const [dx, dy, w, h] of pictureRects(size))
      brush.fill(MARK_TOKEN, at + dx, from + dy, w, h)
  }
  const htmlMark = (size: number, at: number, from: number): void => {
    brush.shape(MARK_TOKEN, HTML5_PATH, HTML5_VIEWBOX, at, from, size)
  }
  const logo = (size: number, at: number, from: number): void => {
    brush.shape(MARK_TOKEN, MERMAID_PATH, MERMAID_VIEWBOX, at, from, size)
  }

  /** A thumbnail of `widget`, or a box where there is none yet. */
  const picture = (
    widget: PictureLike,
    left: number,
    top: number,
    maxWidth: number,
    maxHeight: number,
    behind = 'muted',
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
      const boxWidth = Math.round(width * scale)
      const boxHeight = Math.round(height * scale)
      brush.fill(behind, left, y(top), boxWidth, boxHeight)
      // A picture that cannot be drawn (not loaded, refused, failed) is a box that says it is a picture.
      mark(pictureMark, left, y(top), boxWidth, boxHeight)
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
      } else if (whole instanceof MermaidWidget || whole instanceof MathBlockWidget) {
        // A formula or a diagram is a box across its column, whatever the page does with it: its glyphs
        // and lines are too fine for the picture, and its text is not on the page.
        const padding = Math.min(MATH_PADDING, block.height / 4)
        const boxLeft = x((whole.item.shift + whole.item.indent).length)
        const width = Math.max(1, across - boxLeft)
        const top = y(block.top + padding)
        const height = Math.max(1, Math.round((block.height - 2 * padding) * scale))
        brush.fill('muted', boxLeft, top, width, height)
        mark(whole instanceof MermaidWidget ? logo : sigma, boxLeft, top, width, height)
      } else if (whole instanceof HtmlBlockWidget) {
        // An HTML block is a box across its column with the HTML mark: its pictures and text are not
        // drawn, and an empty stretch would read as a gap in the page.
        const padding = Math.min(MATH_PADDING, block.height / 4)
        const boxLeft = x(whole.indent.length)
        const width = Math.max(1, across - boxLeft)
        const top = y(block.top + padding)
        const height = Math.max(1, Math.round((block.height - 2 * padding) * scale))
        brush.fill('muted', boxLeft, top, width, height)
        // Each picture of the block where the page has it: its thumbnail, or a box with the picture mark.
        const frames = framesOf(whole, read.frames.get(block.from))
        picturesOf(whole.nodes).forEach((found, at) => {
          const frame = frames[at]
          if (frame === undefined || frame.width <= 0 || frame.height <= 0) return
          picture(
            {
              src: found.src,
              local: found.src !== null && !/^https?:/i.test(found.src),
              width: found.width,
              height: found.height,
            },
            Math.round(frame.left * scale),
            block.top + frame.top,
            frame.width,
            frame.height,
            'border',
          )
        })
        mark(htmlMark, boxLeft, top, width, height)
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
