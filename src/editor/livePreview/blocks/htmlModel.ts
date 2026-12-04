/**
 * An HTML block of a document as a small tree of plain data (P9.2-T24): only what the allowlist in
 * `htmlAllowlist.ts` lists, with the rest stripped as GitHub strips it. A Markdown file is untrusted
 * text, so nothing of the HTML itself ever reaches the page: the browser's inert `DOMParser` reads
 * the text (it runs nothing and loads nothing), this walk copies the listed tags and the listed
 * attributes into fresh data, and the widget builds new elements from that data one by one. No markup
 * string is ever set as the content of an element, and `style`, `class`, `id`, `target` and every `on*` handler
 * are never copied.
 *
 * A block that cannot be drawn faithfully is left as source rather than drawn wrong: one whose tags
 * do not balance within it (its other half is past a blank line, which ends an HTML block), one with
 * a table, a list, a quote or a code block in it (not drawn in this version), one too deep or too
 * large, and one with nothing left to see after the stripping.
 */
import {
  alignOf,
  BLOCK_TAGS,
  DROPPED_WITH_CONTENT,
  INLINE_TAGS,
  isAllowedAttribute,
  isLinkTarget,
  VOID_TAGS,
  type Align,
} from '../../htmlAllowlist'
import { pixels } from './imageTag'

/** A picture in a block. `src` is what the webview may load, or null when the address is refused. */
export interface HtmlPicture {
  readonly type: 'img'
  readonly alt: string
  readonly title: string | null
  readonly src: string | null
  readonly width: number | null
  readonly height: number | null
  /** The address as written, for the failure hint. */
  readonly address: string
}

export type HtmlNode =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'br' }
  | { readonly type: 'hr' }
  | HtmlPicture
  | {
      readonly type: 'el'
      /** A tag from the allowlist, lower case. */
      readonly tag: string
      readonly align: Align | null
      /** A link's address when a Markdown link would open it; null for any other and for non-links. */
      readonly href: string | null
      readonly title: string | null
      /** `<details open>`. */
      readonly open: boolean
      readonly children: readonly HtmlNode[]
    }

/** Tags of structures this version does not draw: a block holding one stays source. */
const NOT_DRAWN: ReadonlySet<string> = new Set([
  // Folding is the next task (T25): until then a block with one stays source.
  'details',
  'summary',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'colgroup',
  'col',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'dl',
  'dt',
  'dd',
  'form',
])

/** The tags whose `align` is read (an `img`'s `align` is a float in a browser, not text alignment). */
const ALIGNED: ReadonlySet<string> = new Set([
  'center',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
])

const MAX_DEPTH = 24
const MAX_NODES = 1500
/** The longest block the walk reads, in characters. */
export const MAX_HTML_BLOCK = 20000

class NotDrawn extends Error {}

/**
 * True when every opening tag of a listed paired tag has its closing tag inside `source`, and no
 * closing tag lacks an opening one. Comments are left out and void and self-closing tags need no
 * partner. An HTML block ends at a blank line, so a `<div>` whose `</div>` comes after one fails
 * this, and stays source, until the document puts them in one block.
 */
export function isBalanced(source: string): boolean {
  const text = source.replace(/<!--[\s\S]*?-->/g, '')
  const stack: string[] = []
  for (const match of text.matchAll(
    /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g,
  )) {
    const name = (match[2] ?? '').toLowerCase()
    const tail = match[3] ?? ''
    if (VOID_TAGS.has(name) || tail.trimEnd().endsWith('/')) continue
    if (!BLOCK_TAGS.has(name) && !INLINE_TAGS.has(name)) continue
    if (match[1] !== '/') {
      stack.push(name)
      continue
    }
    const at = stack.lastIndexOf(name)
    if (at < 0) return false
    stack.length = at
  }
  return stack.length === 0
}

function attribute(element: Element, name: string): string | null {
  return element.getAttribute(name)
}

function walk(
  parent: Node,
  depth: number,
  budget: { nodes: number },
  resolve: (address: string) => string | null,
): HtmlNode[] {
  if (depth > MAX_DEPTH) throw new NotDrawn()
  const out: HtmlNode[] = []
  for (const child of Array.from(parent.childNodes)) {
    budget.nodes += 1
    if (budget.nodes > MAX_NODES) throw new NotDrawn()
    if (child.nodeType === 3) {
      const text = child.textContent ?? ''
      if (text !== '') out.push({ type: 'text', text })
      continue
    }
    if (child.nodeType !== 1) continue
    const element = child as Element
    const name = element.localName.toLowerCase()
    if (DROPPED_WITH_CONTENT.has(name)) continue
    if (NOT_DRAWN.has(name)) throw new NotDrawn()
    if (name === 'br' || name === 'hr') {
      out.push({ type: name })
      continue
    }
    if (name === 'wbr' || name === 'source') continue
    if (name === 'img') {
      const address = (attribute(element, 'src') ?? '').trim()
      if (address === '' || !isAllowedAttribute('img', 'src')) continue
      const title = attribute(element, 'title')
      out.push({
        type: 'img',
        alt: attribute(element, 'alt') ?? '',
        title: title === null || title === '' ? null : title,
        src: resolve(address),
        width: pixels(attribute(element, 'width') ?? undefined),
        height: pixels(attribute(element, 'height') ?? undefined),
        address,
      })
      continue
    }
    if (!BLOCK_TAGS.has(name) && !INLINE_TAGS.has(name)) {
      // Not listed: the tag goes and its text stays (the way GitHub strips it). A <picture> is drawn
      // as a wrapper: only the <img> inside it is, so no <source> can pick another address.
      out.push(...walk(element, depth + 1, budget, resolve))
      continue
    }
    const href = name === 'a' ? (attribute(element, 'href') ?? '').trim() : ''
    const title = isAllowedAttribute(name, 'title') ? attribute(element, 'title') : null
    out.push({
      type: 'el',
      tag: name,
      align:
        name === 'center'
          ? 'center'
          : ALIGNED.has(name)
            ? alignOf(attribute(element, 'align') ?? undefined)
            : null,
      href: name === 'a' && isLinkTarget(href) ? href : null,
      title: title === null || title === '' ? null : title,
      open: name === 'details' && element.hasAttribute('open'),
      children: walk(element, depth + 1, budget, resolve),
    })
  }
  return out
}

/** True when `nodes` hold anything a reader can see: text, a picture, a rule or a break. */
function hasContent(nodes: readonly HtmlNode[]): boolean {
  return nodes.some((node) => {
    if (node.type === 'text') return node.text.trim() !== ''
    if (node.type === 'el') return hasContent(node.children)
    return true
  })
}

/**
 * `source` as a tree of what is drawn, or null when the block stays source. `resolve` turns an image
 * address as written into what the webview may load, or null when the address is refused.
 */
export function buildHtmlModel(
  source: string,
  resolve: (address: string) => string | null,
): HtmlNode[] | null {
  if (typeof DOMParser === 'undefined' || source.length > MAX_HTML_BLOCK) return null
  if (!isBalanced(source)) return null
  try {
    const document = new DOMParser().parseFromString(source, 'text/html')
    const nodes = walk(document.body, 0, { nodes: 0 }, resolve)
    return hasContent(nodes) ? nodes : null
  } catch (error) {
    if (error instanceof NotDrawn) return null
    throw error
  }
}
