/**
 * Inline HTML pairs (P9.2-T22): `<mark>…</mark>`, `<kbd>…</kbd>` and the rest of the phrasing tags
 * `htmlAllowlist.ts` lists. The parser gives one `HTMLTag` node per tag and no element node, so the
 * pairing is done here, per parent node (a paragraph, a heading, a piece of emphasis), with a stack
 * by name: a closing tag pairs with the nearest open tag of its name, and whatever was opened after
 * that one and never closed stays unpaired. Only a pair is ever drawn; an unpaired tag, a tag that
 * is not listed and a tag with a missing partner stay source, so no text goes missing.
 *
 * A line that holds nothing but one tag, or starts with a layout tag, is an HTML *block* to the
 * parser, not a paragraph; the block layer owns those, so this file only sees tags in the middle of
 * a paragraph.
 */
import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { htmlEnabled } from '../html'
import { INLINE_TAGS, isLinkTarget } from '../htmlAllowlist'
import { readTag, type TagRead } from '../htmlTag'

/** A node of the syntax tree, typed without a direct `@lezer/common` dependency (as in scan.ts). */
type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolve']>

/** How a pair looks. Several tags share one look (`b` and `strong`). */
export type HtmlStyle =
  | 'strong'
  | 'emphasis'
  | 'strike'
  | 'underline'
  | 'code'
  | 'kbd'
  | 'mark'
  | 'sub'
  | 'sup'
  | 'small'
  | 'abbr'
  | 'quote'
  | 'link'
  /** Drawn as its text alone: the tags go and nothing else changes (`span`, `time`, `bdo`). */
  | 'plain'

const STYLES: Readonly<Record<string, HtmlStyle>> = {
  a: 'plain',
  abbr: 'abbr',
  b: 'strong',
  bdo: 'plain',
  cite: 'emphasis',
  code: 'code',
  del: 'strike',
  dfn: 'emphasis',
  em: 'emphasis',
  i: 'emphasis',
  ins: 'underline',
  kbd: 'kbd',
  mark: 'mark',
  q: 'quote',
  s: 'strike',
  samp: 'code',
  small: 'small',
  span: 'plain',
  strike: 'strike',
  strong: 'strong',
  sub: 'sub',
  sup: 'sup',
  time: 'plain',
  tt: 'code',
  u: 'underline',
  var: 'emphasis',
}

/** How the pair `<name …>…</name>` looks, or null for a name the inline layer does not draw. */
export function styleOf(tag: TagRead): HtmlStyle | null {
  if (!INLINE_TAGS.has(tag.name)) return null
  if (tag.name === 'a') return isLinkTarget(tag.attributes.get('href') ?? '') ? 'link' : 'plain'
  return STYLES[tag.name] ?? null
}

/** One tag of a paragraph, with where it sits. */
export interface PlacedTag {
  readonly from: number
  readonly to: number
  readonly tag: TagRead
}

/** An opening tag and its closing tag, and what lies between them. */
export interface HtmlPair {
  readonly name: string
  readonly style: HtmlStyle
  readonly open: { readonly from: number; readonly to: number }
  readonly close: { readonly from: number; readonly to: number }
  /** The opening tag's attributes: by name, lower case, entities read. */
  readonly attributes: ReadonlyMap<string, string>
}

/** The pairs among `tags` (in document order): see the header for the rule. Pairs come back by closing tag. */
export function pairTags(tags: readonly PlacedTag[]): HtmlPair[] {
  const pairs: HtmlPair[] = []
  const stack: PlacedTag[] = []
  for (const placed of tags) {
    const { tag } = placed
    if (!INLINE_TAGS.has(tag.name)) continue
    if (!tag.closing) {
      // `<span/>` is an opening tag to a browser; here it is no pair, so it stays source.
      if (!tag.selfClosing) stack.push(placed)
      continue
    }
    for (let i = stack.length - 1; i >= 0; i--) {
      const open = stack[i]
      if (open?.tag.name !== tag.name) continue
      const style = styleOf(open.tag)
      if (style !== null)
        pairs.push({
          name: tag.name,
          style,
          open: { from: open.from, to: open.to },
          close: { from: placed.from, to: placed.to },
          attributes: open.tag.attributes,
        })
      // What was opened after it and never closed is left unpaired.
      stack.length = i
      break
    }
  }
  return pairs
}

/** The `HTMLTag` children of `parent`, read, in order. A tag that is not one tag is left out. */
function tagsOf(state: EditorState, parent: SyntaxNode): PlacedTag[] {
  const tags: PlacedTag[] = []
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.name !== 'HTMLTag') continue
    const tag = readTag(state.sliceDoc(child.from, child.to))
    if (tag !== null) tags.push({ from: child.from, to: child.to, tag })
  }
  return tags
}

/** The pairs of the tags that are children of `parent`, empty when HTML is off. */
export function pairsOf(state: EditorState, parent: SyntaxNode): HtmlPair[] {
  return htmlEnabled(state) ? pairTags(tagsOf(state, parent)) : []
}

/**
 * The `<a href>` pair around `pos` that opens like a Markdown link, for Ctrl+click and the pointer
 * cursor. `from` and `to` run from the opening tag to the end of the closing one.
 */
export function htmlLinkAt(
  state: EditorState,
  pos: number,
): { from: number; to: number; href: string } | null {
  if (!htmlEnabled(state)) return null
  const tree = syntaxTree(state)
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      // A tag is never a direct child of the document, so the walk stops below it.
      if (node.name === 'Document') break
      for (const pair of pairsOf(state, node)) {
        if (pair.style !== 'link' || pos < pair.open.from || pos > pair.close.to) continue
        return {
          from: pair.open.from,
          to: pair.close.to,
          href: (pair.attributes.get('href') ?? '').trim(),
        }
      }
    }
  }
  return null
}
