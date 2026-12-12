import { TreeFragment, type Parser, type PartialParse, type Tree } from '@lezer/common'
import type { BlockContext, InlineContext, Line, MarkdownConfig } from '@lezer/markdown'

/**
 * Math as a part of the Markdown tree (Phase 9.2, F16). A parser extension and not a scan, so
 * `$a_b_c$` is never emphasis to the parser and every other layer skips what is inside a formula.
 *
 * - `InlineMath` with two `InlineMathMark` children: `$…$` on one line.
 * - `MathBlock` with `MathMark` children and no other children but the markup of the blocks around
 *   it: a line holding only `$$…$$`, the lines from a `$$` line to the next `$$` line, or a fence
 *   whose language word is `math`.
 *
 * What opens nothing: `\$` (the Escape parser takes it first), a `$` followed by a space or a digit
 * (`$5`, `costs $ 3`), a `$$` inside a line of text, an unclosed `$$` block, and dollars inside code,
 * which the code parsers take first.
 */

const DOLLAR = 36
const BACKSLASH = 92
const SPACE = 32
const TAB = 9
const NEWLINE = 10
const BACKTICK = 96
const TILDE = 126

/** How many lines ahead an opening `$$` looks for its closing line. */
const LOOKAHEAD_LINES = 4000

const isDigit = (c: number) => c >= 48 && c <= 57

function inlineMath(cx: InlineContext, next: number, pos: number): number {
  if (next !== DOLLAR) return -1
  const after = cx.char(pos + 1)
  // `$$` inside a line is not two empty formulas; `$$x$$` on a line of its own is a block.
  if (after === DOLLAR) return pos + 2
  if (after < 0 || after === SPACE || after === TAB || after === NEWLINE || isDigit(after))
    return -1
  for (let i = pos + 1; i < cx.end; i++) {
    const c = cx.char(i)
    if (c === NEWLINE) return -1
    if (c === BACKSLASH) {
      if (cx.char(i + 1) === NEWLINE) return -1
      i++
      continue
    }
    if (c !== DOLLAR) continue
    const before = cx.char(i - 1)
    if (before === SPACE || before === TAB) continue
    return cx.addElement(
      cx.elt('InlineMath', pos, i + 1, [
        cx.elt('InlineMathMark', pos, pos + 1),
        cx.elt('InlineMathMark', i, i + 1),
      ]),
    )
  }
  return -1
}

/**
 * What the lezer block context keeps to itself and a multi-line block needs: which container the
 * line is still in, and the lines after this one. Both are `@internal` in `@lezer/markdown` 1.8.
 * Without them a `$$` block cannot know it has a closing line before it commits, and an unclosed
 * `$$` would swallow the document below it; `tests/editor/mathParse.test.ts` fails if a new
 * version takes them away.
 */
interface Internals {
  scanLine?: (start: number) => { text: string; end: number }
  absoluteLineEnd?: number
  to?: number
}

const lineDepth = (line: Line): number => (line as unknown as { depth: number }).depth

/** What the line starts: one line of display math, a `$$` block over lines, a math fence, or nothing. */
type Start =
  | { kind: 'line'; open: number; close: number; end: number }
  | { kind: 'block'; open: number }
  | { kind: 'fence'; open: number; char: number; length: number }

const ONE_LINE = /^\$\$(?!\$)(.*\S.*?)\$\$[ \t]*$/
const BACKTICK_FENCE = /^(`{3,})[ \t]*math(?:[ \t][^`]*)?$/
const TILDE_FENCE = /^(~{3,})[ \t]*math(?:[ \t].*)?$/

function start(cx: BlockContext, line: Line): Start | null {
  if (line.indent - line.baseIndent >= 4) return null
  const rest = line.text.slice(line.pos)
  const open = cx.lineStart + line.pos
  if (rest.startsWith('$$')) {
    if (rest.trimEnd() === '$$') {
      if (hasClosingLine(cx, line)) return { kind: 'block', open }
      noteOpen(open)
      return null
    }
    const one = ONE_LINE.exec(rest)
    if (one === null) return null
    const trimmed = rest.trimEnd()
    return {
      kind: 'line',
      open,
      close: open + trimmed.length - 2,
      end: open + trimmed.length,
    }
  }
  const fence = BACKTICK_FENCE.exec(rest) ?? TILDE_FENCE.exec(rest)
  if (fence === null) return null
  const run = fence[1] ?? ''
  return { kind: 'fence', open, char: run.charCodeAt(0), length: run.length }
}

/**
 * Whether a line after this one is only `$$`, inside the same block quote or list item as far as
 * the raw lines show. Stops at a blank line in a block quote (it ends there) and at a line less
 * indented than the content of a list item.
 */
function hasClosingLine(cx: BlockContext, line: Line): boolean {
  const internals = cx as unknown as Internals
  const { scanLine, absoluteLineEnd, to } = internals
  if (typeof scanLine !== 'function' || typeof absoluteLineEnd !== 'number') return false
  if (typeof to !== 'number') return false
  const inQuote = cx.depth > 1 && cx.parentType().name === 'Blockquote'
  const inItem = cx.depth > 1 && cx.parentType().name === 'ListItem'
  let from = absoluteLineEnd + 1
  for (let n = 0; n < LOOKAHEAD_LINES && from <= to; n++) {
    // `scanLine` hands back one shared object: read it before the next call.
    const scanned = scanLine.call(cx, from)
    const text = scanned.text
    from = scanned.end + 1
    const stripped = text.replace(/^[ \t>]*/, '')
    if (stripped.trimEnd() === '$$') {
      if (!inItem || text.length - stripped.length >= line.baseIndent) return true
      return false
    }
    if (stripped === '') {
      if (inQuote) return false
      continue
    }
    if (inItem && text.length - stripped.length < line.baseIndent) return false
  }
  return false
}

function parseBlock(cx: BlockContext, line: Line): boolean {
  const found = start(cx, line)
  if (found === null) return false
  const marks = [
    cx.elt('MathMark', found.open, found.open + (found.kind === 'fence' ? found.length : 2)),
  ]
  if (found.kind === 'line') {
    marks.push(cx.elt('MathMark', found.close, found.end))
    cx.nextLine()
    cx.addElement(cx.elt('MathBlock', found.open, found.end, marks))
    return true
  }
  let end = 0
  let closed = false
  while (cx.nextLine() && lineDepth(line) >= cx.depth) {
    for (const mark of line.markers) marks.push(mark)
    const at = cx.lineStart + line.pos
    if (found.kind === 'block') {
      if (line.indent - line.baseIndent < 4 && line.text.slice(line.pos).trimEnd() === '$$') {
        marks.push(cx.elt('MathMark', at, at + 2))
        end = at + 2
        closed = true
      }
    } else if (line.indent - line.baseIndent < 4) {
      let i = line.pos
      while (i < line.text.length && line.text.charCodeAt(i) === found.char) i++
      if (i - line.pos >= found.length && line.skipSpace(i) === line.text.length) {
        marks.push(cx.elt('MathMark', at, cx.lineStart + i))
        end = cx.lineStart + i
        closed = true
      }
    }
    if (closed) {
      cx.nextLine()
      break
    }
  }
  cx.addElement(cx.elt('MathBlock', found.open, closed ? end : cx.prevLineEnd(), marks))
  return true
}

/** The Markdown parser extension: pass it to `markdown({ extensions })`. */
export const mathMarkdown: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath' },
    { name: 'InlineMathMark' },
    { name: 'MathBlock', block: true },
    { name: 'MathMark' },
  ],
  parseInline: [{ name: 'InlineMath', parse: inlineMath, before: 'Emphasis' }],
  parseBlock: [
    {
      name: 'MathBlock',
      before: 'FencedCode',
      parse: parseBlock,
      // `$$` lines and math fences end a paragraph as a code fence does.
      endLeaf: (cx, line) =>
        (line.next === DOLLAR || line.next === BACKTICK || line.next === TILDE) &&
        start(cx, line) !== null,
    },
  ],
}

/**
 * The first `$$` line of a parse that found no closing line. Whether it is math was decided by the
 * lines after it, which the parser reuses from an old tree without asking; so an old tree with such
 * a line may not lend anything from there on.
 */
const openByTree = new WeakMap<Tree, number>()

/** The parse that is being advanced, and the first open `$$` line it has met. */
let active: { firstOpen: number | null } | null = null

function noteOpen(at: number): void {
  if (active !== null && (active.firstOpen === null || at < active.firstOpen)) active.firstOpen = at
}

/**
 * Passes a parse through and keeps, for the tree it makes, where its first open `$$` line is. It
 * wraps the whole parse, outside the other wrappers (the one that parses code in fences makes a new
 * tree), so the tree it sees is the one the editor keeps.
 */
function rememberOpenMath(inner: PartialParse): PartialParse {
  const own: { firstOpen: number | null } = { firstOpen: null }
  return {
    get parsedPos() {
      return inner.parsedPos
    },
    get stoppedAt() {
      return inner.stoppedAt
    },
    stopAt: (pos) => {
      inner.stopAt(pos)
    },
    advance: () => {
      const outer = active
      active = own
      try {
        const tree = inner.advance()
        if (tree !== null && own.firstOpen !== null) openByTree.set(tree, own.firstOpen)
        return tree
      } finally {
        active = outer
      }
    },
  }
}

/**
 * The fragments a new parse may reuse, cut short at the first unclosed `$$` line of the tree each
 * one comes from. Typing the closing `$$` below an unclosed one changes how the old line before it
 * parsed, and nothing in the old tree says so: lezer reuses a block that ends before the edit.
 * Everything before that line is reused as it was. Use it as `parser.createParse`'s fragments.
 */
function cutAtOpenMath(fragments: readonly TreeFragment[]): readonly TreeFragment[] {
  let cut: TreeFragment[] | null = null
  fragments.forEach((fragment, i) => {
    const at = openByTree.get(fragment.tree)
    if (at === undefined) {
      cut?.push(fragment)
      return
    }
    cut ??= fragments.slice(0, i)
    // The tree's positions are the document's plus `offset`.
    const to = Math.min(fragment.to, at - fragment.offset)
    if (to > fragment.from)
      cut.push(
        new TreeFragment(
          fragment.from,
          to,
          fragment.tree,
          fragment.offset,
          fragment.openStart,
          true,
        ),
      )
  })
  return cut ?? fragments
}

/** What `MarkdownParser.createParse` takes and gives. */
type CreateParse = (
  input: Parameters<Parser['createParse']>[0],
  fragments: readonly TreeFragment[],
  ranges: Parameters<Parser['createParse']>[2],
) => PartialParse

/**
 * `createParse` with the open-`$$` handling around it: old trees lend nothing from their first open
 * `$$` line on, and each new tree remembers where its own first one is. `markdownSupport` puts it
 * on the parser it makes.
 */
export function trackOpenMath(createParse: CreateParse): CreateParse {
  return (input, fragments, ranges) =>
    rememberOpenMath(createParse(input, cutAtOpenMath(fragments), ranges))
}
