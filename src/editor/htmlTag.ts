/**
 * Reading one HTML tag the owner wrote into a document (P9.2-T21). A Markdown file is untrusted text,
 * so this reader is strict: a tag is `<name attributes>`, `<name attributes/>` or `</name>` and nothing
 * else (no comment, no doctype, no stray quote), attribute values are read with their entities, and
 * the first of a repeated attribute is the one a browser reads. What a tag is *allowed* to say lives
 * in `htmlAllowlist.ts`; the single `<img>` reader (`livePreview/blocks/imageTag.ts`) and the inline
 * pairer both read through here, so they can never disagree about what a tag says.
 */

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

/** `&amp;`, `&quot;`, `&#39;` and `&#x27;` become what they stand for; any other `&...;` stays. */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,5}));/g,
    (all, dec, hex, name) => {
      if (typeof name === 'string') return NAMED[name] ?? all
      const code =
        typeof dec === 'string' ? Number.parseInt(dec, 10) : Number.parseInt(String(hex), 16)
      // Not a character a path or a label can hold (NUL, controls, lone surrogates, out of range).
      if (code < 32 || code === 127 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
        return all
      return String.fromCodePoint(code)
    },
  )
}

const OPENING = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])/
const NAME = /[^\s"'<>/=`]+/y
const UNQUOTED = /[^\s"'<>=`]+/y

/** Where one attribute sits in the scanned text. */
export interface AttributeSpan {
  /** Lower case. */
  readonly name: string
  /** The start of the name. */
  readonly from: number
  /** The end of the attribute, after a closing quote. */
  readonly to: number
  /** The value's text, inside any quotes, or -1 for an attribute written without a value. */
  readonly valueFrom: number
  readonly valueTo: number
  readonly quoted: boolean
}

export interface TagRead {
  /** Lower case. */
  readonly name: string
  /** `</name>`. A closing tag has no attributes. */
  readonly closing: boolean
  /** `<name … />`. */
  readonly selfClosing: boolean
  /** By name (lower case), the first of a repeated one, entities read. */
  readonly attributes: Map<string, string>
  /** Every attribute in the order written, repeated ones too. */
  readonly spans: AttributeSpan[]
}

/** `text` read as exactly one tag, or null when it is anything else (a comment, text, a broken tag). */
export function readTag(text: string): TagRead | null {
  const opening = OPENING.exec(text)
  if (opening === null || !text.endsWith('>')) return null
  const closing = opening[1] === '/'
  const name = (opening[2] ?? '').toLowerCase()
  const selfClosing = text.endsWith('/>')
  const attributes = new Map<string, string>()
  const spans: AttributeSpan[] = []
  const end = selfClosing ? text.length - 2 : text.length - 1
  let at = opening[0].length
  while (at < end) {
    const space = /^\s*/.exec(text.slice(at, end))
    at += space?.[0].length ?? 0
    if (at >= end) break
    NAME.lastIndex = at
    const found = NAME.exec(text)
    if (found === null || at + found[0].length > end) return null
    const from = at
    at += found[0].length
    let value = ''
    let valueFrom = -1
    let valueTo = -1
    let quoted = false
    const afterName = /^\s*=\s*/.exec(text.slice(at, end))
    if (afterName !== null) {
      at += afterName[0].length
      const quote = text[at]
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, at + 1)
        if (close < 0 || close >= end) return null
        value = text.slice(at + 1, close)
        quoted = true
        valueFrom = at + 1
        valueTo = close
        at = close + 1
        // A quoted value must be followed by a gap or the end of the tag.
        if (at < end && !/\s/.test(text[at] ?? '')) return null
      } else {
        UNQUOTED.lastIndex = at
        const bare = UNQUOTED.exec(text)
        if (bare === null || at + bare[0].length > end) return null
        value = bare[0]
        valueFrom = at
        valueTo = at + value.length
        at = valueTo
      }
    }
    const key = found[0].toLowerCase()
    spans.push({ name: key, from, to: at, valueFrom, valueTo, quoted })
    if (!attributes.has(key)) attributes.set(key, decodeEntities(value))
  }
  // A closing tag says nothing but its name.
  if (closing && (spans.length > 0 || selfClosing)) return null
  return { name, closing, selfClosing, attributes, spans }
}
