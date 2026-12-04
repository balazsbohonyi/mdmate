/**
 * What HTML the editor draws (P9.2-T21), as data, so the inline pairer, the block walker and the tests
 * read one list. It follows what GitHub renders (html-pipeline's sanitizer, which strips `style`,
 * `class`, `id`, event handlers and every unlisted tag but keeps the text), with two tags added that
 * Obsidian and VS Code draw and GitHub does not: `u` and `center`. Anything not listed is not drawn:
 * the tag is left as source in the editor, and a block is built from the listed part only.
 *
 * Nothing here touches the DOM; building elements from these lists is `livePreview/blocks/htmlModel.ts` and `htmlBlock.ts`.
 */

/** Phrasing tags: drawn in place, over the text between an opening and a closing tag. */
export const INLINE_TAGS: ReadonlySet<string> = new Set([
  'a',
  'abbr',
  'b',
  'bdo',
  'cite',
  'code',
  'del',
  'dfn',
  'em',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'time',
  'tt',
  'u',
  'var',
])

/** Tags that break a line or stand alone. Never paired. */
export const VOID_TAGS: ReadonlySet<string> = new Set(['br', 'hr', 'img', 'source', 'wbr'])

/** Layout tags: drawn only as a block widget, from an HTML block of the document. */
export const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'center',
  'details',
  'div',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'picture',
  'summary',
])

/**
 * Tags whose text is not content, so the tag goes with everything inside it. Everything else that is
 * not listed loses its tags and keeps its text, as it does on GitHub.
 */
export const DROPPED_WITH_CONTENT: ReadonlySet<string> = new Set([
  'embed',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'object',
  'plaintext',
  'script',
  'style',
  'template',
  'textarea',
  'title',
  'xmp',
])

/** True for a tag the editor draws, in a paragraph or in a block. */
export function isSupportedTag(name: string): boolean {
  return INLINE_TAGS.has(name) || BLOCK_TAGS.has(name) || VOID_TAGS.has(name)
}

/** The attributes any drawn tag may carry. */
const COMMON_ATTRIBUTES: ReadonlySet<string> = new Set(['dir', 'lang', 'title'])

/** The attributes a tag may carry besides the common ones. A tag not here carries only those. */
const ATTRIBUTES: Readonly<Record<string, ReadonlySet<string>>> = {
  a: new Set(['href']),
  center: new Set(['align']),
  details: new Set(['open']),
  div: new Set(['align']),
  h1: new Set(['align']),
  h2: new Set(['align']),
  h3: new Set(['align']),
  h4: new Set(['align']),
  h5: new Set(['align']),
  h6: new Set(['align']),
  img: new Set(['align', 'alt', 'height', 'src', 'width']),
  p: new Set(['align']),
  source: new Set(['media', 'srcset']),
  time: new Set(['datetime']),
}

/** True when a `<name>` tag may carry the attribute `attribute` (lower case). `style`, `class`, `id` and `on*` never do. */
export function isAllowedAttribute(name: string, attribute: string): boolean {
  return COMMON_ATTRIBUTES.has(attribute) || (ATTRIBUTES[name]?.has(attribute) ?? false)
}

export type Align = 'left' | 'center' | 'right' | 'justify'

/**
 * Where a link may point: the addresses a Markdown link opens. A relative path and a fragment have no
 * scheme; of the rest only `http`, `https` and `mailto` are links (GitHub removes the address of the
 * others, and the Rust link guard has the last word on what opens). The address is read as a browser
 * reads it: tabs and line breaks are dropped wherever they are, and control characters and spaces at
 * either end, so `java<TAB>script:` cannot pass as a path.
 */
export function isLinkTarget(href: string): boolean {
  // eslint-disable-next-line no-control-regex -- the control characters are the point: a browser drops them
  const text = href.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
  if (text === '') return false
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text)
  if (scheme === null) return !text.startsWith('//')
  const name = (scheme[1] ?? '').toLowerCase()
  return name === 'http' || name === 'https' || name === 'mailto'
}

/** The value of an `align` attribute when it is one the editor draws, else null. */
export function alignOf(value: string | undefined): Align | null {
  const word = value?.trim().toLowerCase()
  return word === 'left' || word === 'center' || word === 'right' || word === 'justify'
    ? word
    : null
}
