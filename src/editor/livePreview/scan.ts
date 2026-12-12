/**
 * What live preview does to a stretch of the document, as plain data.
 *
 * `scanPreview` reads the syntax tree over the ranges it is given and returns every mark, hidden
 * range and line style that stretch needs, given where the selection is. It touches nothing but
 * the state, so the decorations (which scan the visible ranges), the atomic ranges and the
 * transaction filter (which scan around the caret) all work from this one definition of "hidden",
 * and a test can read the answer without a view.
 */
import { syntaxTree } from '@codemirror/language'
import type { EditorState, SelectionRange } from '@codemirror/state'
import { languageName } from '../codeLanguages'
import { boxLines } from './box'
import { htmlEnabled } from '../html'
import { readTag } from '../htmlTag'
import { mathEnabled } from '../math'
import { frontmatterEnd } from './frontmatter'
import {
  columnsOf,
  gapLine,
  hasText,
  inListsOnly,
  itemOf,
  itemShift,
  outermostList,
  quotePrefix,
  type ItemShift,
} from './listLayout'
import { diagramPanel } from './blocks/diagramPanel'
import { drawsAsDiagram } from './blocks/scan'
import { livePreviewEnabled, mermaidEnabled } from '../mermaid'
import { isReading, revealRanges } from '../readingView'
import { codeCopy } from './codeCopy'
import { hexColor } from './swatch'
import { pairsOf, type HtmlPair, type HtmlStyle } from './htmlInline'

/** A node of the syntax tree. `@lezer/common` is not a direct dependency, so the type comes from here. */
type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolve']>

/** Syntax that is not shown. Never spans a line break. */
export interface HideItem {
  readonly type: 'hide'
  readonly from: number
  readonly to: number
}

/** Styles a stretch of text. */
export interface MarkItem {
  readonly type: 'mark'
  readonly from: number
  readonly to: number
  readonly class: string
  /** The hover hint of the stretch, such as the `title` of an HTML `<abbr>`. */
  readonly hint?: string
}

/** Styles the whole line that starts at `from`. */
export interface LineItem {
  readonly type: 'line'
  readonly from: number
  readonly class: string
  /** Attributes the line carries, such as the label of a container. */
  readonly attributes?: Readonly<Record<string, string>>
}

/** A task marker (`[ ]`, `[x]`) drawn as a checkbox. Shown only while no selection touches it. */
export interface CheckboxItem {
  readonly type: 'checkbox'
  readonly from: number
  readonly to: number
  readonly checked: boolean
}

/** A bullet list marker (`-`, `*`, `+`) drawn as an en dash. Shown only while no selection touches it. */
export interface BulletItem {
  readonly type: 'bullet'
  readonly from: number
  readonly to: number
}

/** A colour square before an inline code span that is a hex colour. It takes no place in the text. */
export interface SwatchItem {
  readonly type: 'swatch'
  /** Where it is drawn: the start of the code span, before the opening backtick. */
  readonly at: number
  readonly color: string
}

/** The copy button of a fenced code block, drawn at the start of its opening fence. It takes no place in the text. */
export interface CopyItem {
  readonly type: 'copy'
  readonly at: number
}

/** The preview button of a Mermaid source, drawn at the start of its opening fence, before the copy button. */
export interface DiagramPreviewItem {
  readonly type: 'diagramPreview'
  readonly at: number
}

/** The show-rendered button of a Mermaid source, drawn at the start of its opening fence, before the preview button. */
export interface DiagramRenderedItem {
  readonly type: 'diagramRendered'
  readonly at: number
}

/** The invisible second copy of a list item's indentation, drawn before one of its lines. */
export interface IndentItem {
  readonly type: 'indent'
  /** Where it is drawn: the start of the line, after any quote marks. It takes no place. */
  readonly from: number
  readonly text: string
}

/** `$…$` drawn as a formula. Shown only while no selection touches it. */
export interface MathItem {
  readonly type: 'math'
  readonly from: number
  readonly to: number
  /** The formula, without its two dollars. */
  readonly tex: string
}

/** `<br>` drawn as a line break. Shown only while no selection touches the tag. */
export interface BreakItem {
  readonly type: 'break'
  readonly from: number
  readonly to: number
}

export type PreviewItem =
  | HideItem
  | BreakItem
  | MarkItem
  | LineItem
  | CheckboxItem
  | BulletItem
  | SwatchItem
  | CopyItem
  | DiagramRenderedItem
  | DiagramPreviewItem
  | IndentItem
  | MathItem

/** The class names the layer puts on the page. The theme and the tests both read them from here. */
export const classes = {
  heading: (level: number): string => `cm-md-h cm-md-h${String(level)}`,
  setextUnderline: 'cm-md-setext-mark',
  strong: 'cm-md-strong',
  emphasis: 'cm-md-em',
  strike: 'cm-md-strike',
  code: 'cm-md-code',
  /** The part of an inline code span a selection covers: no background, the text's own color. */
  codeSelected: 'cm-md-code cm-md-code-selected',
  link: 'cm-md-link',
  listMark: 'cm-md-list-mark',
  quote: 'cm-md-quote',
  rule: 'cm-md-hr',
  frontmatter: 'cm-md-frontmatter-line',
  /** The last line of a list that other content follows directly: it carries the gap below. */
  listEnd: 'cm-md-list-end',
  /** A code line of a container in a list item, which starts at the item's indent. */
  boxNested: 'cm-md-box-nested',
  /** The first line of such a container when the list marker is on it. */
  boxMarker: 'cm-md-box-marker',
  /** What stands before the fence on that line: the marker, drawn left of the container. */
  boxLead: 'cm-md-box-lead',
  /** The line a copy button is placed on when its block has no container to hold it. */
  copyHost: 'cm-md-copy-host',
  /** The looks of the inline HTML pairs that have none of Markdown's (`<mark>`, `<kbd>`, `<sub>` …). */
  htmlMark: 'cm-md-html-mark',
  htmlKbd: 'cm-md-html-kbd',
  htmlSub: 'cm-md-html-sub',
  htmlSup: 'cm-md-html-sup',
  htmlUnderline: 'cm-md-html-u',
  htmlSmall: 'cm-md-html-small',
  htmlAbbr: 'cm-md-html-abbr',
  htmlQuote: 'cm-md-html-q',
  /** An HTML comment: still there, and dim. */
  htmlComment: 'cm-md-html-comment',
  /** The source of an HTML tag in a line: code, the inline code size. */
  htmlSource: 'cm-md-html-source',
  /** A line of HTML source (a block, a comment on its own lines): code, the code block size. */
  htmlSourceLine: 'cm-md-html-source-line',
} as const

/** The class of a pair by its look. `code` goes through `codeMarks`, and `plain` has no class. */
const HTML_CLASS: Readonly<Record<Exclude<HtmlStyle, 'code' | 'plain'>, string>> = {
  strong: classes.strong,
  emphasis: classes.emphasis,
  strike: classes.strike,
  underline: classes.htmlUnderline,
  kbd: classes.htmlKbd,
  mark: classes.htmlMark,
  sub: classes.htmlSub,
  sup: classes.htmlSup,
  small: classes.htmlSmall,
  abbr: classes.htmlAbbr,
  quote: classes.htmlQuote,
  link: classes.link,
}

/** Nodes that carry their own address, so a URL inside them is not a bare URL. */
const addressed = new Set(['Link', 'Image', 'Autolink', 'LinkReference'])

/** The inline elements that wrap their text in marks, with the node that is each mark. */
const wrapped: Record<string, { class: string; mark: string }> = {
  StrongEmphasis: { class: classes.strong, mark: 'EmphasisMark' },
  Emphasis: { class: classes.emphasis, mark: 'EmphasisMark' },
  Strikethrough: { class: classes.strike, mark: 'StrikethroughMark' },
  InlineCode: { class: classes.code, mark: 'CodeMark' },
}

/** The characters that start a bullet list item. */
const BULLETS: ReadonlySet<string> = new Set(['-', '*', '+'])

/** True when any selection range touches `[from, to]`, edges included. */
export function touched(ranges: readonly SelectionRange[], from: number, to: number): boolean {
  for (const range of ranges) {
    if (range.from <= to && range.to >= from) return true
  }
  return false
}

/** The parts of `[from, to]` a non-empty selection range covers, in order, overlapping ones joined. */
export function selectedParts(
  ranges: readonly SelectionRange[],
  from: number,
  to: number,
): [number, number][] {
  const parts: [number, number][] = []
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const start = Math.max(range.from, from)
    const end = Math.min(range.to, to)
    if (start >= end) continue
    const last = parts[parts.length - 1]
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end)
    else parts.push([start, end])
  }
  return parts
}

/**
 * An inline code span, in two looks: its own, and (where a selection covers it) the selected one.
 * The background of the span would hide the selection drawn behind the text, so the covered part
 * is cut out of the span and drawn without it; the rest keeps its background.
 */
function codeMarks(
  items: PreviewItem[],
  selection: readonly SelectionRange[],
  from: number,
  to: number,
): void {
  let at = from
  for (const [start, end] of selectedParts(selection, from, to)) {
    if (start > at) items.push({ type: 'mark', from: at, to: start, class: classes.code })
    items.push({ type: 'mark', from: start, to: end, class: classes.codeSelected })
    at = end
  }
  if (at < to) items.push({ type: 'mark', from: at, to, class: classes.code })
}

/**
 * The colour square for an inline code span whose text between its backticks is a hex colour. The
 * fences are the span's own `CodeMark` children, so a longer fence is read the same way.
 */
function swatchOf(items: PreviewItem[], state: EditorState, span: SyntaxNode): void {
  const first = span.firstChild
  const last = span.lastChild
  if (first === null || last === null || first === last) return
  if (first.name !== 'CodeMark' || last.name !== 'CodeMark') return
  const color = hexColor(state.doc.sliceString(first.to, last.from))
  if (color !== null) items.push({ type: 'swatch', at: span.from, color })
}

/** True for `<br>`, `<br/>` and `<br />` in any case; a closing `</br>` is not a break. */
function isBreak(text: string): boolean {
  const tag = /^<br[\s/>]/i.test(text) ? readTag(text) : null
  return tag !== null && tag.name === 'br' && !tag.closing
}

/**
 * One inline HTML pair: its look over the text between the tags, and the tags hidden unless a
 * selection touches the pair, edges included (the rule of `**bold**`). A pair with nothing between
 * its tags is left as source, so there is always something for the caret to land on.
 */
/** The code look of the source of an HTML tag that shows as text. */
const sourceMark = (from: number, to: number): MarkItem => ({
  type: 'mark',
  from,
  to,
  class: classes.htmlSource,
})

/** The longest hint a title may give: the text of a title is free, and a hint is one small box. */
const HINT_MAX = 300

/** The hover hint a pair's `title` gives, for the mark over its text. */
function hintOf(pair: HtmlPair): { hint: string } | undefined {
  const title = (pair.attributes.get('title') ?? '').trim()
  return title === '' ? undefined : { hint: title.slice(0, HINT_MAX) }
}

function htmlPair(
  state: EditorState,
  items: PreviewItem[],
  pair: HtmlPair,
  selection: readonly SelectionRange[],
): void {
  if (pair.open.to >= pair.close.from) {
    items.push(sourceMark(pair.open.from, pair.open.to), sourceMark(pair.close.from, pair.close.to))
    return
  }
  if (pair.style === 'code') codeMarks(items, selection, pair.open.to, pair.close.from)
  else if (pair.style !== 'plain')
    items.push({
      type: 'mark',
      from: pair.open.to,
      to: pair.close.from,
      class: HTML_CLASS[pair.style],
      ...hintOf(pair),
    })
  if (touched(selection, pair.open.from, pair.close.to)) {
    // The tags show, so they read as code.
    items.push(sourceMark(pair.open.from, pair.open.to), sourceMark(pair.close.from, pair.close.to))
    return
  }
  hideLines(state, items, pair.open.from, pair.open.to)
  hideLines(state, items, pair.close.from, pair.close.to)
}

/** The first number in `[from, limit)` after a run of spaces and tabs that starts at `from`. */
function skipBlanks(state: EditorState, from: number, limit: number): number {
  const text = state.doc.sliceString(from, limit)
  let n = 0
  while (n < text.length && (text[n] === ' ' || text[n] === '\t')) n++
  return from + n
}

/** Where the run of spaces and tabs that ends at `to` begins. */
function blanksBefore(state: EditorState, to: number, limit: number): number {
  const text = state.doc.sliceString(limit, to)
  let n = text.length
  while (n > 0 && (text[n - 1] === ' ' || text[n - 1] === '\t')) n--
  return limit + n
}

/** Hides `[from, to]` one line at a time, so no hidden range spans a line break. */
function hideLines(state: EditorState, items: PreviewItem[], from: number, to: number): void {
  for (let at = from; at < to;) {
    const line = state.doc.lineAt(at)
    const end = Math.min(to, line.to)
    if (end > at) items.push({ type: 'hide', from: at, to: end })
    at = line.to + 1
  }
}

/**
 * A fenced code block as a container. With no selection touching it the fences are hidden and the
 * language is a label at the top right; with one inside (edges included) the fences show and the
 * label goes. The fence lines are lines either way, so the block is the same height in both states.
 */
function fencedCode(
  state: EditorState,
  items: PreviewItem[],
  node: SyntaxNode,
  visible: { readonly from: number; readonly to: number },
): void {
  const doc = state.doc
  const marks: SyntaxNode[] = []
  let info: SyntaxNode | null = null
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'CodeMark') marks.push(child)
    else if (child.name === 'CodeInfo') info = child
  }
  const shown = touched(revealRanges(state), node.from, node.to)
  const word = info === null ? '' : (/\S+/.exec(doc.sliceString(info.from, info.to))?.[0] ?? '')
  // The show-rendered button comes first of the three, so it sits left of the preview button.
  if (word === 'mermaid' && drawsAsDiagram(state, node) && !isReading(state))
    items.push({ type: 'diagramRendered', at: node.from })
  // The preview button of a Mermaid source comes next, so it sits left of the copy button.
  // Only while diagrams are drawn and the live preview is on: it is the setting that says the panel opens on a
  // diagram's source and follows the caret, and with it off the expand control of the drawn diagram is the way in.
  if (
    word === 'mermaid' &&
    !isReading(state) &&
    state.facet(diagramPanel) !== null &&
    mermaidEnabled(state) &&
    livePreviewEnabled(state)
  )
    items.push({ type: 'diagramPreview', at: node.from })
  if (state.facet(codeCopy) !== null) items.push({ type: 'copy', at: node.from })
  const label = shown || word === '' ? undefined : (languageName(word) ?? word)
  items.push(...boxLines(doc, node.from, node.to, visible, { kind: 'code', label }))
  if (shown) return
  const open = marks[0]
  // The closing fence is a second mark; a block that runs to the end of the document has none.
  const close = marks.length > 1 ? marks[marks.length - 1] : undefined
  if (open !== undefined && open.to >= visible.from && open.from <= visible.to)
    items.push({ type: 'hide', from: open.from, to: doc.lineAt(open.from).to })
  if (close !== undefined && close.to >= visible.from && close.from <= visible.to)
    items.push({ type: 'hide', from: close.from, to: close.to })
}

/**
 * The shift of each visible line of one list item. An item inside it is read later and writes over
 * the lines it owns, so a line ends with the shift of its innermost item.
 */
function shiftLines(
  state: EditorState,
  shifts: Map<number, ItemShift>,
  node: SyntaxNode,
  visible: { readonly from: number; readonly to: number },
): void {
  const doc = state.doc
  const shift = itemShift(doc, node)
  const first = doc.lineAt(Math.max(node.from, visible.from)).number
  const last = doc.lineAt(Math.min(node.to, visible.to)).number
  for (let n = first; n <= last; n++) shifts.set(doc.line(n).from, shift)
}

/**
 * A fenced block in a list item: the same container, started at the item's indent instead of the
 * edge of the column. Each line says how many columns in that is, and how many typed blanks it
 * has before its code, which the theme pulls back out of the line (box.ts). The lines are returned,
 * so they get no second copy of the indent as well; a marker line keeps it, before its marker.
 */
function listFence(
  state: EditorState,
  items: PreviewItem[],
  node: SyntaxNode,
  visible: { readonly from: number; readonly to: number },
  boxed: Set<number>,
): void {
  const doc = state.doc
  const open = doc.lineAt(node.from)
  const item = itemOf(node)
  const shift = item === null ? '' : itemShift(doc, item).text
  const before = open.text.slice(0, node.from - open.from)
  const fence = columnsOf(before, state.tabSize)
  const columns = columnsOf(shift, state.tabSize) + fence
  const marked = !/^[ \t]*$/.test(before)
  const start = items.length
  fencedCode(state, items, node, visible)
  for (let i = start; i < items.length; i++) {
    const found = items[i]
    if (found?.type !== 'line') continue
    const line = doc.lineAt(found.from)
    const isMarker = marked && line.number === open.number
    const typed = /^[ \t]*/.exec(line.text)?.[0] ?? ''
    const lead = Math.min(columnsOf(typed, state.tabSize), fence)
    if (!isMarker) boxed.add(line.from)
    items[i] = {
      type: 'line',
      from: found.from,
      class: [found.class, classes.boxNested, ...(isMarker ? [classes.boxMarker] : [])].join(' '),
      attributes: {
        ...found.attributes,
        style: `--box-columns: ${String(columns)}; --box-lead: ${String(lead)}`,
      },
    }
  }
  if (marked && node.from > open.from && open.to >= visible.from && open.from <= visible.to)
    items.push({ type: 'mark', from: open.from, to: node.from, class: classes.boxLead })
}

/**
 * Every preview item for the nodes that overlap `ranges`, for the selection the state holds.
 * Items come back in no particular order; CodeMirror sorts them when it builds a set.
 */
export function scanPreview(
  state: EditorState,
  ranges: readonly { readonly from: number; readonly to: number }[],
): PreviewItem[] {
  const items: PreviewItem[] = []
  const selection = revealRanges(state)
  const doc = state.doc
  const tree = syntaxTree(state)
  // The parser sees a rule and a paragraph there; the frontmatter pill owns that range.
  const frontmatter = frontmatterEnd(doc)
  // While a selection touches it the pill is gone and the YAML shows as plain text. The tree still
  // says "heading" over it, and the highlighter would style it as one, so each line says otherwise.
  const plain = frontmatter !== null && touched(selection, 0, frontmatter)
  /** Starts of the lines a block quote already styled, so a nested quote adds nothing twice. */
  const quoted = new Set<number>()
  /** The list shift of each line that has one, by the start of the line. */
  const shifts = new Map<number, ItemShift>()
  /** Starts of the lines that carry the gap below a list. */
  const gaps = new Set<number>()
  /** Starts of the code lines of containers in list items, which are placed by the container. */
  const boxed = new Set<number>()
  /** The pairs of each parent of HTML tags, by where the parent sits, read once per scan. */
  const htmlPairs = new Map<string, HtmlPair[]>()
  /** Starts of the opening tags whose pair is already in `items`, since two ranges may meet it. */
  const htmlDrawn = new Set<number>()

  for (const { from, to } of ranges) {
    if (frontmatter !== null && plain) {
      const last = doc.lineAt(Math.min(to, frontmatter)).number
      for (let n = doc.lineAt(from).number; n <= last; n++) {
        items.push({ type: 'line', from: doc.line(n).from, class: classes.frontmatter })
      }
    }
    tree.iterate({
      from,
      to,
      enter(node) {
        const name = node.name
        if (frontmatter !== null && name !== 'Document' && node.from < frontmatter) return false

        if (name.startsWith('ATXHeading')) {
          const level = Math.min(6, Number(name.slice('ATXHeading'.length)) || 1)
          const line = doc.lineAt(node.from)
          items.push({ type: 'line', from: line.from, class: classes.heading(level) })
          if (touched(selection, line.from, line.to)) return
          // The marks are the node's own children: one at the start, and an optional closing run.
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name !== 'HeaderMark') continue
            if (child.from === node.from) {
              // The hashes and the blanks after them, unless nothing follows (a bare `#`).
              const end = skipBlanks(state, child.to, line.to)
              if (end < line.to) items.push({ type: 'hide', from: child.from, to: end })
            } else {
              const start = blanksBefore(state, child.from, line.from)
              items.push({ type: 'hide', from: start, to: child.to })
            }
          }
          return
        }

        if (name === 'SetextHeading1' || name === 'SetextHeading2') {
          const level = name === 'SetextHeading1' ? 1 : 2
          const last = doc.lineAt(node.to)
          // The underline is the last line. Its text stays visible, muted, so the lines keep
          // their height and the arrow keys have something to land on.
          for (let n = doc.lineAt(node.from).number; n < last.number; n++) {
            items.push({ type: 'line', from: doc.line(n).from, class: classes.heading(level) })
          }
          items.push({ type: 'line', from: last.from, class: classes.setextUnderline })
          return
        }

        if (name === 'Link') {
          // `[text](target)`, `[text][label]` and `[text]`: the text stays, the rest hides.
          items.push({ type: 'mark', from: node.from, to: node.to, class: classes.link })
          if (touched(selection, node.from, node.to)) return
          // The first mark opens the text, the second closes it; anything after is the target.
          const marks: { from: number; to: number }[] = []
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name === 'LinkMark') marks.push({ from: child.from, to: child.to })
          }
          const [open, close] = marks
          // No text means nothing would be left to see or to put the caret on.
          if (open === undefined || close === undefined || close.from <= open.to) return
          hideLines(state, items, open.from, open.to)
          hideLines(state, items, close.from, node.to)
          return
        }

        if (name === 'Autolink') {
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name === 'URL')
              items.push({ type: 'mark', from: child.from, to: child.to, class: classes.link })
          }
          if (touched(selection, node.from, node.to)) return
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name === 'LinkMark')
              items.push({ type: 'hide', from: child.from, to: child.to })
          }
          return
        }

        if (name === 'URL') {
          const parent = node.node.parent
          if (parent === null || !addressed.has(parent.name))
            items.push({ type: 'mark', from: node.from, to: node.to, class: classes.link })
          return
        }

        if (name === 'BulletList' || name === 'OrderedList') {
          if (outermostList(node.node.parent ?? node.node) !== null) return
          const n = gapLine(doc, node.node)
          if (n !== null) gaps.add(doc.line(n).from)
          return
        }

        if (name === 'ListItem') {
          shiftLines(state, shifts, node.node, { from, to })
          return
        }

        if (name === 'ListMark') {
          // A bullet is drawn as a dash; the raw marker shows while the selection touches it, and
          // the numbers of an ordered list are always the text.
          if (
            BULLETS.has(doc.sliceString(node.from, node.to)) &&
            !touched(selection, node.from, node.to)
          ) {
            items.push({ type: 'bullet', from: node.from, to: node.to })
            return
          }
          items.push({ type: 'mark', from: node.from, to: node.to, class: classes.listMark })
          return
        }

        if (name === 'TaskMarker') {
          if (touched(selection, node.from, node.to)) return
          const marker = doc.sliceString(node.from, node.to)
          // The parser only gives a TaskMarker to `[ ]`, `[x]` and `[X]`; the first is open.
          items.push({
            type: 'checkbox',
            from: node.from,
            to: node.to,
            checked: marker !== '[ ]',
          })
          return
        }

        if (name === 'Blockquote') {
          const last = doc.lineAt(node.to).number
          for (let n = doc.lineAt(node.from).number; n <= last; n++) {
            const from = doc.line(n).from
            // A nested quote covers lines its parent already styled.
            if (!quoted.has(from)) {
              quoted.add(from)
              items.push({ type: 'line', from, class: classes.quote })
            }
          }
          return
        }

        if (name === 'QuoteMark') {
          const line = doc.lineAt(node.from)
          if (touched(selection, line.from, line.to)) return
          const end = skipBlanks(state, node.to, line.to)
          // A marker with nothing after it stays, so the line keeps something to land on.
          if (end < line.to) items.push({ type: 'hide', from: node.from, to: end })
          return
        }

        if (name === 'FencedCode') {
          // A fence in a list item gets the container at the item's indent. In a quote it keeps the
          // plain look, since the container would cover the quote bar.
          if (node.node.parent?.name !== 'Document') {
            if (inListsOnly(node.node)) {
              listFence(state, items, node.node, { from, to }, boxed)
              return false
            }
            // The button is still there, on a line of its own host, since there is no container.
            if (state.facet(codeCopy) !== null) {
              items.push({
                type: 'line',
                from: doc.lineAt(node.from).from,
                class: classes.copyHost,
              })
              items.push({ type: 'copy', at: node.from })
            }
            return false
          }
          fencedCode(state, items, node.node, { from, to })
          return false
        }

        if (name === 'HTMLBlock' || name === 'CommentBlock') {
          // HTML is code: the lines of its source, where the page shows them, are in the code look.
          const last = Math.min(doc.lineAt(node.to).number, doc.lineAt(to).number)
          for (
            let n = Math.max(doc.lineAt(node.from).number, doc.lineAt(from).number);
            n <= last;
            n++
          )
            items.push({ type: 'line', from: doc.line(n).from, class: classes.htmlSourceLine })
          if (name === 'HTMLBlock') return false
        }

        if (name === 'Comment' || name === 'CommentBlock') {
          // Dim, never hidden: text that cannot be seen is easy to lose.
          if (htmlEnabled(state))
            items.push({
              type: 'mark',
              from: node.from,
              to: node.to,
              class: classes.htmlComment,
            })
          return false
        }

        if (name === 'HTMLTag') {
          // A pair is drawn when the first of its tags is met, whichever that is, so a pair cut by the
          // edge of the viewport still looks the same on both sides of it.
          const parent = node.node.parent
          if (parent === null) return false
          // `<br>` is a break, not a pair: drawn on its own unless a selection touches it.
          if (
            htmlEnabled(state) &&
            !touched(selection, node.from, node.to) &&
            isBreak(doc.sliceString(node.from, node.to))
          ) {
            // At the end of its line the line already breaks, so a second break would be a gap: the
            // tag is hidden instead, and the next line follows (the usual `text<br>` README line).
            if (/^[ \t]*$/.test(doc.sliceString(node.to, doc.lineAt(node.to).to)))
              hideLines(state, items, node.from, node.to)
            else items.push({ type: 'break', from: node.from, to: node.to })
            return false
          }
          const key = `${parent.name}:${String(parent.from)}-${String(parent.to)}`
          let pairs = htmlPairs.get(key)
          if (pairs === undefined) {
            pairs = pairsOf(state, parent)
            htmlPairs.set(key, pairs)
          }
          let paired = false
          for (const pair of pairs) {
            const here =
              (node.from === pair.open.from && node.to === pair.open.to) ||
              (node.from === pair.close.from && node.to === pair.close.to)
            if (here) paired = true
            if (!here || htmlDrawn.has(pair.open.from)) continue
            htmlDrawn.add(pair.open.from)
            htmlPair(state, items, pair, selection)
          }
          // A tag with no pair stays in the text: it is code, in the size of inline code.
          if (!paired) items.push(sourceMark(node.from, node.to))
          return false
        }

        if (name === 'InlineMath') {
          // The two dollars and the formula stay in the text; a selection that touches them shows it.
          if (mathEnabled(state) && !touched(selection, node.from, node.to))
            items.push({
              type: 'math',
              from: node.from,
              to: node.to,
              tex: doc.sliceString(node.from + 1, node.to - 1),
            })
          return false
        }

        if (name === 'HorizontalRule') {
          const line = doc.lineAt(node.from)
          items.push({ type: 'line', from: line.from, class: classes.rule })
          if (!touched(selection, line.from, line.to))
            items.push({ type: 'hide', from: node.from, to: node.to })
          return
        }

        const wrap = wrapped[name]
        if (wrap !== undefined) {
          if (name === 'InlineCode') {
            codeMarks(items, selection, node.from, node.to)
            swatchOf(items, state, node.node)
          } else items.push({ type: 'mark', from: node.from, to: node.to, class: wrap.class })
          // The markers show while the caret is in the element, edges included.
          if (touched(selection, node.from, node.to)) return
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name === wrap.mark)
              items.push({ type: 'hide', from: child.from, to: child.to })
          }
        }
      },
    })
  }
  for (const [at, shift] of shifts) {
    const text = doc.lineAt(at).text
    if (shift.text === '' || !hasText(text) || boxed.has(at)) continue
    items.push({ type: 'indent', from: at + quotePrefix(text, shift.quotes), text: shift.text })
  }
  for (const at of gaps) items.push({ type: 'line', from: at, class: classes.listEnd })
  return items
}
