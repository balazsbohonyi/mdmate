/**
 * What the block layer draws, as plain data. `scanBlocks` reads the syntax tree over the ranges it
 * is given and returns one item per block it can draw: its range (whole lines for a block) and
 * what the widget needs. It looks at nothing but the state, so a test reads the answer without a
 * view, and the field and the widgets share one definition of "a table".
 */
import { syntaxTree } from '@codemirror/language'
import type { EditorState, Text } from '@codemirror/state'
import { htmlEnabled } from '../../html'
import { mathEnabled } from '../../math'
import { mermaidEnabled } from '../../mermaid'
import { frontmatterEnd } from '../frontmatter'
import {
  gapLine,
  inListsOnly,
  itemOf,
  itemShift,
  LIST_NODES,
  outermostList,
  quotePrefix,
} from '../listLayout'
import { imageContext, resolveImageAddress, type ImageAddress } from './image'
import { infoWidth } from './diagramEdit'
import { buildHtmlModel, type HtmlNode } from './htmlModel'
import { parseImgTag } from './imageTag'

type Tree = ReturnType<typeof syntaxTree>
type SyntaxNode = Tree['topNode']

export type Align = 'left' | 'center' | 'right' | null

/** A piece of a table cell, already read from the Markdown. Widgets build DOM from these. */
export type Inline =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'code'; readonly text: string }
  /** `$…$` in a cell: the formula without its dollars. */
  | { readonly type: 'math'; readonly tex: string }
  | {
      readonly type: 'strong' | 'em' | 'del' | 'link'
      readonly children: readonly Inline[]
    }

export interface Cell {
  readonly runs: readonly Inline[]
  /** Where the cell's text starts in the document, relative to the start of the table. */
  readonly offset: number
}

export interface TableModel {
  readonly align: readonly Align[]
  readonly head: readonly Cell[]
  readonly rows: readonly (readonly Cell[])[]
}

/** A GFM table drawn as a read-only widget. `from` and `to` are the start and end of its lines. */
export interface TableItem {
  readonly kind: 'table'
  readonly from: number
  readonly to: number
  readonly model: TableModel
  /** The table's own text, which is what makes two widgets for it the same widget. */
  readonly source: string
  /**
   * The whitespace before the first row, for a table in a list item, which the widget keeps so the
   * table lines up under the item's text. Empty for a table at the top level, which is drawn at the
   * margin whatever its (up to three spaces of) indent.
   */
  readonly indent: string
  /** The second copy of its list item's own indentation, drawn before `indent` (listLayout.ts). */
  readonly shift: string
  /** The marker of the list item it stands under, when its width can be matched. */
  readonly marker: ItemMarker | null
  /** True when a list ends with this table and other content follows directly. */
  readonly listEnd: boolean
}

/**
 * An image drawn in place of its Markdown. `block` is true when it is alone on its line, and then
 * `from` and `to` are that whole line; otherwise it is drawn inside the text and the range is
 * the image's own.
 */
export interface ImageItem {
  readonly kind: 'image'
  readonly from: number
  readonly to: number
  readonly block: boolean
  readonly alt: string
  readonly title: string | null
  /** What the address in the document allows. */
  readonly image: ImageAddress
  /** What the webview loads, or null when the address is refused. */
  readonly src: string | null
  /** The Markdown or `<img>` tag the widget stands for. */
  readonly source: string
  /** The `width` of an `<img>` tag, in CSS pixels, or null (always null for `![]()`). */
  readonly width: number | null
  /** The `height` of an `<img>` tag, in CSS pixels, or null (always null for `![]()`). */
  readonly height: number | null
  /** True for an `<img>` tag, false for `![]()`. */
  readonly html: boolean
  /** The address as written (angle brackets of a Markdown image included), before the allowlist. */
  readonly address: string
}

/**
 * The YAML frontmatter at the start of the document, drawn as a pill. It always starts at 0 and
 * ends with its closing line. The pill says only "Frontmatter"; the keys are in the text.
 */
export interface FrontmatterItem {
  readonly kind: 'frontmatter'
  readonly from: 0
  readonly to: number
  /** The block's own text, which is what makes two widgets for it the same widget. */
  readonly source: string
}

/**
 * Display math (`$$…$$` over one or more lines, or a `math` fence) drawn as a formula. `from` and
 * `to` are the start and end of its lines, so a block in a quote or a list item takes its prefix
 * with it, and the widget draws the quote bar or keeps the item's indent itself.
 */
export interface MathBlockItem {
  readonly kind: 'math'
  readonly from: number
  readonly to: number
  /** The formula, without the delimiters and without the quote marks of its lines. */
  readonly tex: string
  /** The block's own text, which is what makes two widgets for it the same widget. */
  readonly source: string
  /** How far into the block a press puts the caret: the first character after the opening line. */
  readonly inside: number
  /** The whitespace before the opening delimiter, for a block in a list item (as for a table). */
  readonly indent: string
  /** The second copy of its list item's own indentation, drawn before `indent`. */
  readonly shift: string
  /** The marker of the list item it stands under, when its width can be matched. */
  readonly marker: ItemMarker | null
  /** How many block quotes it is in. A block in a list item is in none. */
  readonly quotes: number
  /** True when a list ends with this block and other content follows directly. */
  readonly listEnd: boolean
}

/**
 * A `mermaid` fence drawn as a diagram. `from` and `to` are the start and end of its lines. A fence in
 * a list item keeps the item's indent like a table does; in a quote it stays code, and so does one
 * with no closing fence or no text.
 */
export interface MermaidItem {
  readonly kind: 'mermaid'
  readonly from: number
  readonly to: number
  /** The diagram text between the fences, without the indentation the fence is typed with. */
  readonly code: string
  /** The block's own text, which is what makes two widgets for it the same widget. */
  readonly source: string
  /** How far into the block a press puts the caret: the start of the first line of the diagram. */
  readonly inside: number
  /** The whitespace before the opening fence, for a fence in a list item (as for a table). */
  readonly indent: string
  /** The second copy of its list item's own indentation, drawn before `indent`. */
  readonly shift: string
  /** The marker of the list item it stands under, when its width can be matched. */
  readonly marker: ItemMarker | null
  /** True when a list ends with this block and other content follows directly. */
  readonly listEnd: boolean
  /** The width in pixels the fence's info string asks for (`width=480`), or null for the natural size. */
  readonly width: number | null
  /** Where the info string is, as offsets from `from`: a fence with none has `infoFrom === infoTo`, after the marks. */
  readonly infoFrom: number
  readonly infoTo: number
}

/**
 * The list marker of the item a block stands under, so the block's gap can be as wide as the marker
 * and the space after it are on the item's own line (a proportional font makes them wider than the
 * blanks typed in their place).
 */
export interface ItemMarker {
  /** The column the marker starts at on its line. */
  readonly column: number
  /** The marker as typed: `-`, `*`, `+`, `1.`. */
  readonly text: string
  /** The spaces between the marker and the item's text. */
  readonly after: number
}

/**
 * An HTML block (a `<div align="center">` header, a `<p>`, a `<details>`…) drawn from the part of it
 * the allowlist lists (htmlModel.ts). `from` and `to` are the start and end of its lines. A block
 * that cannot be drawn faithfully has no item and stays source.
 */
export interface HtmlBlockItem {
  readonly kind: 'html'
  readonly from: number
  readonly to: number
  /** What is drawn, as plain data: nothing in it is markup. */
  readonly nodes: readonly HtmlNode[]
  /** The block's own text, which is what makes two widgets for it the same widget. */
  readonly source: string
  /** The whitespace before the first line, for a block in a list item (as for a table). */
  readonly indent: string
  /** The second copy of its list item's own indentation, drawn before `indent`. */
  readonly shift: string
  /** The marker of the list item it stands under, when its width can be matched. */
  readonly marker: ItemMarker | null
  /** True when a list ends with this block and other content follows directly. */
  readonly listEnd: boolean
}

export type BlockItem =
  TableItem | ImageItem | FrontmatterItem | MathBlockItem | MermaidItem | HtmlBlockItem

/** True when any selection range touches `[from, to]`, edges included. */
export function touchesRange(
  ranges: readonly { readonly from: number; readonly to: number }[],
  from: number,
  to: number,
): boolean {
  for (const range of ranges) {
    if (range.from <= to && range.to >= from) return true
  }
  return false
}

/** Appends text to the last text run, so a cell reads as few pieces as it can. */
function pushText(runs: Inline[], text: string): void {
  if (text === '') return
  const last = runs[runs.length - 1]
  if (last?.type === 'text') runs[runs.length - 1] = { type: 'text', text: last.text + text }
  else runs.push({ type: 'text', text })
}

/** `\|` is how a pipe is written inside a cell; a reader sees the pipe. */
function unescapePipes(text: string): string {
  return text.replaceAll('\\|', '|')
}

/** The pieces of `[from, to)` inside `parent`, with the inline nodes it holds turned into runs. */
function inlineRuns(
  doc: Text,
  parent: SyntaxNode,
  from: number,
  to: number,
  math: boolean,
): Inline[] {
  const runs: Inline[] = []
  let at = from
  const text = (a: number, b: number): void => {
    if (b > a) pushText(runs, unescapePipes(doc.sliceString(a, b)))
  }
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.to <= from || child.from >= to) continue
    text(at, child.from)
    at = child.to
    const inner = innerRange(child)
    switch (child.name) {
      case 'StrongEmphasis':
        runs.push({ type: 'strong', children: inlineRuns(doc, child, inner.from, inner.to, math) })
        break
      case 'Emphasis':
        runs.push({ type: 'em', children: inlineRuns(doc, child, inner.from, inner.to, math) })
        break
      case 'Strikethrough':
        runs.push({ type: 'del', children: inlineRuns(doc, child, inner.from, inner.to, math) })
        break
      case 'InlineCode':
        runs.push({ type: 'code', text: unescapePipes(doc.sliceString(inner.from, inner.to)) })
        break
      case 'Link':
        runs.push({ type: 'link', children: inlineRuns(doc, child, inner.from, inner.to, math) })
        break
      case 'Image': {
        // An image in a cell is its alt text; the cell is not the place to load a picture.
        pushText(runs, unescapePipes(doc.sliceString(inner.from, inner.to)))
        break
      }
      case 'InlineMath':
        // Drawn as a formula when math is on, else its text as typed, dollars and all.
        if (math)
          runs.push({
            type: 'math',
            tex: unescapePipes(doc.sliceString(child.from + 1, child.to - 1)),
          })
        else text(child.from, child.to)
        break
      case 'Autolink':
      case 'URL':
        runs.push({
          type: 'link',
          children: [{ type: 'text', text: doc.sliceString(inner.from, inner.to) }],
        })
        break
      case 'Escape':
        pushText(runs, doc.sliceString(child.from + 1, child.to))
        break
      default:
        text(child.from, child.to)
    }
  }
  text(at, to)
  return runs
}

/** The part of an inline node between its opening mark and its closing mark. */
function innerRange(node: SyntaxNode): { from: number; to: number } {
  const marks: SyntaxNode[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name.endsWith('Mark') || child.name === 'URL') marks.push(child)
  }
  if (node.name === 'Link' || node.name === 'Image') {
    // `[text](target)`: the text is between the first two marks.
    const open = marks[0]
    const close = marks.find((mark, index) => index > 0 && mark.name === 'LinkMark')
    if (open !== undefined && close !== undefined) return { from: open.to, to: close.from }
    return { from: node.from, to: node.to }
  }
  if (node.name === 'Autolink') {
    const url = node.firstChild?.nextSibling
    return url === null || url === undefined
      ? { from: node.from, to: node.to }
      : { from: url.from, to: url.to }
  }
  const first = marks[0]
  const last = marks[marks.length - 1]
  if (first !== undefined && last !== undefined && first !== last) {
    return { from: first.to, to: last.from }
  }
  return { from: node.from, to: node.to }
}

/** The alignment a delimiter row such as `|:--|:-:|--:|` asks for, one entry per column. */
function alignments(row: string): Align[] {
  const cells = row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.map((cell) => {
    const spec = cell.trim()
    const left = spec.startsWith(':')
    const right = spec.endsWith(':')
    if (left && right) return 'center'
    if (left) return 'left'
    if (right) return 'right'
    return null
  })
}

/**
 * The cells of a header or body row, in order. The parser emits no `TableCell` for an empty cell,
 * only the pipes around it, so a pipe that closes a slot nothing filled stands for an empty cell.
 */
function cellsOf(doc: Text, row: SyntaxNode, base: number, math: boolean): Cell[] {
  const cells: Cell[] = []
  let filled = false
  let slotStart = row.from
  for (let child = row.firstChild; child; child = child.nextSibling) {
    if (child.name === 'TableCell') {
      cells.push({
        runs: inlineRuns(doc, child, child.from, child.to, math),
        offset: child.from - base,
      })
      filled = true
    } else if (child.name === 'TableDelimiter') {
      // A pipe before any cell is the leading pipe, not the end of an empty cell.
      const leading = child.from === row.from || doc.sliceString(row.from, child.from).trim() === ''
      if (!filled && !leading) cells.push({ runs: [], offset: slotStart - base })
      filled = false
      slotStart = child.to
    }
  }
  return cells
}

/** Makes a row exactly `width` cells wide: short rows are padded, extra cells dropped. */
function fit(cells: Cell[], width: number): Cell[] {
  const fitted = cells.slice(0, width)
  while (fitted.length < width) {
    fitted.push({ runs: [], offset: fitted[fitted.length - 1]?.offset ?? 0 })
  }
  return fitted
}

/**
 * A table drawn as a widget. `nested` is true for a table inside list items, which is drawn only
 * when its first row starts the line after whitespace: a list marker before it (`- | a |`) would
 * be lost with the line, so that table stays Markdown.
 */
function tableItem(state: EditorState, node: SyntaxNode, nested = false): TableItem | null {
  const doc = state.doc
  const from = doc.lineAt(node.from).from
  const to = doc.lineAt(node.to).to
  const indent = nested ? doc.sliceString(from, node.from) : ''
  if (indent.trim() !== '') return null
  const math = mathEnabled(state)
  let head: Cell[] = []
  let align: Align[] = []
  const body: Cell[][] = []
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'TableHeader') head = cellsOf(doc, child, from, math)
    else if (child.name === 'TableDelimiter')
      align = alignments(doc.sliceString(child.from, child.to))
    else if (child.name === 'TableRow') body.push(cellsOf(doc, child, from, math))
  }
  if (head.length === 0) return null
  const width = head.length
  const item = nested ? itemOf(node.parent) : null
  const list = nested ? outermostList(node) : null
  return {
    kind: 'table',
    from,
    to,
    model: {
      align: Array.from({ length: width }, (_, i) => align[i] ?? null),
      head: fit(head, width),
      rows: body.map((row) => fit(row, width)),
    },
    source: doc.sliceString(from, to),
    indent,
    shift: item === null ? '' : itemShift(doc, item).text,
    marker: item === null ? null : markerOf(doc, item, indent),
    listEnd: list !== null && gapLine(doc, list) === doc.lineAt(to).number,
  }
}

/** How many block quotes are around `node`, or -1 when something other than a quote is. */
function quotesOnly(node: SyntaxNode): number {
  let depth = 0
  for (let up = node.parent; up !== null && up.name !== 'Document'; up = up.parent) {
    if (up.name !== 'Blockquote') return -1
    depth++
  }
  return depth
}

/**
 * A display math block as a widget, or null when it stays source: math is off, the block has no
 * closing line, it is empty, or it sits where the widget could not keep what is around it (in a
 * list item inside a quote, say, or after a list marker on its line).
 */
function mathBlockItem(state: EditorState, node: SyntaxNode): MathBlockItem | null {
  if (!mathEnabled(state)) return null
  const doc = state.doc
  const marks = node.getChildren('MathMark')
  const open = marks[0]
  const close = marks[marks.length - 1]
  if (open === undefined || close === undefined || marks.length < 2) return null
  const quotes = quotesOnly(node)
  const atTop = node.parent?.name === 'Document'
  const inList = quotes === -1 && inListsOnly(node)
  if (quotes === -1 && !inList) return null
  const from = doc.lineAt(node.from).from
  const to = doc.lineAt(node.to).to
  const indent = inList ? doc.sliceString(from, node.from) : ''
  if (indent.trim() !== '') return null
  const openLine = doc.lineAt(open.to)
  const closeLine = doc.lineAt(close.from)
  const sameLine = openLine.number === closeLine.number
  const body = sameLine
    ? doc.sliceString(open.to, close.from)
    : closeLine.from - 1 > openLine.to
      ? doc.sliceString(openLine.to + 1, closeLine.from - 1)
      : ''
  // The marks of the quotes are on every line after the first of the block, and are not TeX.
  const lines = body.split('\n')
  const tex = (
    quotes > 0 && !sameLine ? lines.map((line) => line.slice(quotePrefix(line, quotes))) : lines
  ).join('\n')
  if (tex.trim() === '') return null
  const item = inList ? itemOf(node.parent) : null
  const list = inList ? outermostList(node) : null
  return {
    kind: 'math',
    from,
    to,
    tex,
    source: doc.sliceString(from, to),
    inside: (sameLine ? open.to : Math.min(openLine.to + 1, to)) - from,
    indent,
    shift: item === null ? '' : itemShift(doc, item).text,
    marker: item === null ? null : markerOf(doc, item, indent),
    quotes: atTop ? 0 : Math.max(quotes, 0),
    listEnd: list !== null && gapLine(doc, list) === doc.lineAt(to).number,
  }
}

/** The language word of a fence: the first word of its info string, in lower case, or ''. */
function fenceLanguage(doc: Text, node: SyntaxNode): string {
  const info = node.getChild('CodeInfo')
  if (info === null) return ''
  return doc.sliceString(info.from, info.to).trim().split(/\s+/, 1)[0]?.toLowerCase() ?? ''
}

/**
 * A `mermaid` fence as a widget, or null when it stays code: diagrams are off, it is not closed,
 * it holds no text, or it starts after a list marker on its line (the marker would be lost with the
 * line).
 */
function mermaidItem(state: EditorState, node: SyntaxNode, nested: boolean): MermaidItem | null {
  if (!mermaidEnabled(state)) return null
  const doc = state.doc
  if (fenceLanguage(doc, node) !== 'mermaid') return null
  const marks = node.getChildren('CodeMark')
  const open = marks[0]
  const close = marks[marks.length - 1]
  // A fence with no closing line runs to the end of the document and is still being typed.
  if (open === undefined || close === undefined || marks.length < 2) return null
  const from = doc.lineAt(node.from).from
  const to = doc.lineAt(node.to).to
  const typed = doc.sliceString(from, node.from)
  if (typed.trim() !== '') return null
  const indent = nested ? typed : ''
  const openLine = doc.lineAt(open.from)
  const closeLine = doc.lineAt(close.from)
  if (closeLine.number <= openLine.number) return null
  // CommonMark takes the fence's own indentation off every line inside it.
  const strip = typed.length
  const lines: string[] = []
  for (let n = openLine.number + 1; n < closeLine.number; n++) {
    const text = doc.line(n).text
    let cut = 0
    while (cut < strip && cut < text.length && (text[cut] === ' ' || text[cut] === '\t')) cut++
    lines.push(text.slice(cut))
  }
  const code = lines.join('\n')
  if (code.trim() === '') return null
  const item = nested ? itemOf(node.parent) : null
  const list = nested ? outermostList(node) : null
  const info = node.getChild('CodeInfo')
  const infoFrom = info === null ? open.to : info.from
  const infoTo = info === null ? open.to : info.to
  return {
    kind: 'mermaid',
    from,
    to,
    code,
    source: doc.sliceString(from, to),
    inside: Math.min(openLine.to + 1, to) - from,
    indent,
    shift: item === null ? '' : itemShift(doc, item).text,
    marker: item === null ? null : markerOf(doc, item, indent),
    listEnd: list !== null && gapLine(doc, list) === doc.lineAt(to).number,
    width: info === null ? null : infoWidth(doc.sliceString(infoFrom, infoTo)),
    infoFrom: infoFrom - from,
    infoTo: infoTo - from,
  }
}

/**
 * True when `node`, a fenced block, is drawn as a diagram whenever no selection touches it: a closed
 * `mermaid` fence with text, with diagrams on, in the body or in list items (never in a quote).
 */
export function drawsAsDiagram(state: EditorState, node: SyntaxNode): boolean {
  const top = node.parent?.name === 'Document'
  if (!top && !inListsOnly(node)) return false
  return mermaidItem(state, node, !top) !== null
}

/** The text inside the quotes or parentheses of a link title. */
function titleText(raw: string): string {
  return raw.length >= 2 ? raw.slice(1, -1) : raw
}

function imageItem(state: EditorState, node: SyntaxNode): ImageItem | null {
  const doc = state.doc
  let url: SyntaxNode | null = null
  let title: SyntaxNode | null = null
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'URL') url = child
    else if (child.name === 'LinkTitle') title = child
  }
  // `![alt][ref]` has no address of its own; it stays Markdown.
  if (url === null) return null
  const inner = innerRange(node)
  return buildImage(state, node.from, node.to, {
    address: doc.sliceString(url.from, url.to),
    alt: doc.sliceString(inner.from, inner.to),
    title: title === null ? null : titleText(doc.sliceString(title.from, title.to)),
    width: null,
    height: null,
    html: false,
  })
}

/**
 * An `<img>` tag in `[from, to)`, or null when that text is not exactly one tag with an address
 * (any other HTML stays source). Only the allowed attributes are read (`imageTag.ts`).
 */
function imgTagItem(state: EditorState, start: number, end: number): ImageItem | null {
  const text = state.doc.sliceString(start, end)
  const tag = parseImgTag(text)
  if (tag === null) return null
  // An HTML block may carry the spaces after its tag; the image is the tag alone.
  const from = start + (text.length - text.trimStart().length)
  const to = end - (text.length - text.trimEnd().length)
  return buildImage(state, from, to, {
    address: tag.src,
    alt: tag.alt,
    title: tag.title,
    width: tag.width,
    height: tag.height,
    html: true,
  })
}

/**
 * The `<img>` tags drawn from an HTML block `[from, to)`: the whole block when it is one tag, else
 * each line it opens with that is a tag alone. Lines after those stay as they are, ordinary text
 * under the pictures, which is also what another viewer shows for them.
 */
function leadingImgTags(state: EditorState, from: number, to: number): ImageItem[] {
  const whole = imgTagItem(state, from, to)
  if (whole !== null) return [whole]
  const doc = state.doc
  const items: ImageItem[] = []
  for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
    const line = doc.line(n)
    const item = imgTagItem(state, Math.max(line.from, from), Math.min(line.to, to))
    if (item === null) break
    items.push(item)
  }
  return items
}

/** What the webview may load for an image address as written in the document, or null when refused. */
function loadableAddress(state: EditorState, address: string): string | null {
  const context = state.facet(imageContext)
  const image = resolveImageAddress(address, context?.folder() ?? null, context?.boundary() ?? null)
  if (image.kind === 'local') return context?.url(image.path) ?? null
  return image.kind === 'remote' ? image.url : null
}

/**
 * The marker of `item` as far as a block typed with `typed` can stand in for it: null when the
 * marker's line has anything before it but blanks (a quote prefix), the text starts on the next line,
 * or the block's own blanks do not reach the item's text.
 */
function markerOf(doc: Text, item: SyntaxNode, typed: string): ItemMarker | null {
  const mark = item.getChild('ListMark')
  if (mark === null) return null
  const line = doc.lineAt(mark.from)
  const column = mark.from - line.from
  if (!/^[ \t]*$/.test(line.text.slice(0, column))) return null
  const rest = line.text.slice(mark.to - line.from)
  const after = /^ +/.exec(rest)?.[0].length ?? 0
  const text = doc.sliceString(mark.from, mark.to)
  if (after === 0 || rest.trim() === '' || !/^ *$/.test(typed)) return null
  if (typed.length < column + text.length + after) return null
  return { column, text, after }
}

/** The block widget for the HTML block `[from, to)`, or null when HTML is off or it stays source. */
function htmlBlockItem(state: EditorState, node: SyntaxNode, nested = false): HtmlBlockItem | null {
  if (!htmlEnabled(state)) return null
  const doc = state.doc
  const start = doc.lineAt(node.from).from
  const end = doc.lineAt(node.to).to
  // A block that starts after other text on its line would lose that text: after a list marker, say.
  const typed = doc.sliceString(start, node.from)
  if (typed.trim() !== '') return null
  const source = doc.sliceString(start, end)
  const nodes = buildHtmlModel(source, (address) => loadableAddress(state, address))
  if (nodes === null) return null
  const item = nested ? itemOf(node.parent) : null
  const list = nested ? outermostList(node) : null
  return {
    kind: 'html',
    from: start,
    to: end,
    nodes,
    source,
    indent: nested ? typed : '',
    shift: item === null ? '' : itemShift(doc, item).text,
    marker: item === null ? null : markerOf(doc, item, typed),
    listEnd: list !== null && gapLine(doc, list) === doc.lineAt(end).number,
  }
}

interface ImageParts {
  readonly address: string
  readonly alt: string
  readonly title: string | null
  readonly width: number | null
  readonly height: number | null
  readonly html: boolean
}

/** The item for an image written in `[nodeFrom, nodeTo)`: a Markdown image or an `<img>` tag. */
function buildImage(
  state: EditorState,
  nodeFrom: number,
  nodeTo: number,
  parts: ImageParts,
): ImageItem {
  const doc = state.doc
  const context = state.facet(imageContext)
  const image = resolveImageAddress(
    parts.address,
    context?.folder() ?? null,
    context?.boundary() ?? null,
  )
  const src =
    image.kind === 'local'
      ? (context?.url(image.path) ?? null)
      : image.kind === 'remote'
        ? image.url
        : null
  const line = doc.lineAt(nodeFrom)
  const alone =
    doc.lineAt(nodeTo).number === line.number &&
    doc.sliceString(line.from, line.to).trim() === doc.sliceString(nodeFrom, nodeTo)
  const from = alone ? line.from : nodeFrom
  const to = alone ? line.to : nodeTo
  return {
    kind: 'image',
    from,
    to,
    block: alone,
    alt: parts.alt,
    title: parts.title,
    image,
    src,
    source: doc.sliceString(from, to),
    width: parts.width,
    height: parts.height,
    html: parts.html,
    address: parts.address,
  }
}

/**
 * Every block item for the nodes that overlap `ranges`. A node that starts before a range is still
 * returned whole, so a rescan of part of a table gives the whole table.
 */
export function scanBlocks(
  state: EditorState,
  ranges: readonly { readonly from: number; readonly to: number }[],
): BlockItem[] {
  const items: BlockItem[] = []
  const seen = new Set<number>()
  const tree = syntaxTree(state)
  const frontmatter = frontmatterEnd(state.doc)
  for (const { from, to } of ranges) {
    if (frontmatter !== null && from < frontmatter && !seen.has(0)) {
      seen.add(0)
      const source = state.doc.sliceString(0, frontmatter)
      items.push({
        kind: 'frontmatter',
        from: 0,
        to: frontmatter,
        source,
      })
    }
    // True while inside a top-level paragraph, the only place images are drawn.
    let inParagraph = false
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.name === 'Document') return
        // The parser sees a rule and a paragraph there; the pill owns that range.
        if (frontmatter !== null && node.from < frontmatter) return false
        if (inParagraph) {
          if (node.name !== 'Image' && node.name !== 'HTMLTag') return
          if (!seen.has(node.from)) {
            seen.add(node.from)
            const item =
              node.name === 'Image'
                ? imageItem(state, node.node)
                : imgTagItem(state, node.from, node.to)
            if (item !== null) items.push(item)
          }
          return false
        }
        // Blocks are top-level, except a table in a list item, whose only line prefix is the indent
        // that the widget keeps. Inside a quote the `>` would be lost, so nothing there is drawn.
        if (node.name === 'MathBlock') {
          if (!seen.has(node.from)) {
            seen.add(node.from)
            const item = mathBlockItem(state, node.node)
            if (item !== null) items.push(item)
          }
          return false
        }
        // A quote is entered for the math inside it, and for nothing else.
        if (node.name === 'Blockquote') return quotesOnly(node.node) >= 0 ? undefined : false
        if (node.node.parent?.name !== 'Document') {
          if (!inListsOnly(node.node)) return false
          if (LIST_NODES.has(node.name)) return
          if (node.name === 'Table' && !seen.has(node.from)) {
            seen.add(node.from)
            const item = tableItem(state, node.node, true)
            if (item !== null) items.push(item)
          }
          if (node.name === 'FencedCode' && !seen.has(node.from)) {
            seen.add(node.from)
            const item = mermaidItem(state, node.node, true)
            if (item !== null) items.push(item)
          }
          if (node.name === 'HTMLBlock' && !seen.has(node.from)) {
            seen.add(node.from)
            const item = htmlBlockItem(state, node.node, true)
            if (item !== null) items.push(item)
          }
          return false
        }
        if (node.name === 'BulletList' || node.name === 'OrderedList') return
        if (node.name === 'Table') {
          if (!seen.has(node.from)) {
            seen.add(node.from)
            const item = tableItem(state, node.node)
            if (item !== null) items.push(item)
          }
          return false
        }
        if (node.name === 'FencedCode') {
          if (!seen.has(node.from)) {
            seen.add(node.from)
            const item = mermaidItem(state, node.node, false)
            if (item !== null) items.push(item)
          }
          return false
        }
        // A tag alone on its line, with no paragraph before it, is an HTML block to the parser. The
        // block runs to the next blank line, so a line typed right under the tag is part of it.
        if (node.name === 'HTMLBlock') {
          if (!seen.has(node.from)) {
            seen.add(node.from)
            const images = leadingImgTags(state, node.from, node.to)
            if (images.length > 0) items.push(...images)
            else {
              const item = htmlBlockItem(state, node.node)
              if (item !== null) items.push(item)
            }
          }
          return false
        }
        if (node.name === 'Paragraph') {
          inParagraph = true
          return
        }
        return false
      },
      leave(node) {
        if (node.name === 'Paragraph' && node.node.parent?.name === 'Document') inParagraph = false
      },
    })
  }
  return items
}
