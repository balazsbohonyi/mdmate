/**
 * Reading an `<img>` tag the owner wrote (or a resize wrote) into the document. A Markdown file
 * is untrusted text, so this is an allowlist twice over: only a tag that is exactly one `<img ...>`
 * on one line is read, and of its attributes only `src`, `alt`, `title`, `width` and `height` are
 * kept. Nothing else survives to the page: no `style`, no `on*` handler, no `srcset`, no `class`.
 * The address still goes through the same allowlist as a Markdown image (`resolveImageAddress`).
 */

import { readTag, type TagRead } from '../../htmlTag'

/** One change to a text: replace `[from, to)` with `insert`. */
export interface TextEdit {
  readonly from: number
  readonly to: number
  readonly insert: string
}

export interface ImgTag {
  /** The raw address, as written (entities read), not yet checked by the allowlist. */
  readonly src: string
  readonly alt: string
  readonly title: string | null
  /** A whole number of CSS pixels, or null when absent or not one. */
  readonly width: number | null
  readonly height: number | null
}

/** A pixel size written as `300` or `300px`, or null. HTML takes whole numbers only. */
export function pixels(value: string | undefined): number | null {
  if (value === undefined) return null
  const match = /^(\d{1,5})(?:px)?$/i.exec(value.trim())
  if (match === null) return null
  const size = Number.parseInt(match[1] ?? '', 10)
  return size >= 1 ? size : null
}

/** `text` read as one `<img>` tag on one line, or null when it is anything else. */
function scanTag(text: string): TagRead | null {
  if (text.includes('\n') || text.includes('\r')) return null
  const tag = readTag(text)
  return tag === null || tag.closing || tag.name !== 'img' ? null : tag
}

/**
 * The edits (offsets in `source`) that make an `<img>` tag `width` pixels wide and nothing else
 * but drop its `height`, which would otherwise stretch the picture. The first `width` is the one
 * a browser reads, so that is the one set (its quotes stay); a tag with none gets ` width="N"`
 * after its last attribute; every `height` goes, with the gap before it. Null when `source` is not
 * an `<img>` tag this reader accepts; empty when the tag already says exactly that.
 */
export function widthEdits(source: string, width: number): TextEdit[] | null {
  const lead = source.length - source.trimStart().length
  const scan = scanTag(source.trim())
  if (scan === null) return null
  const edits: TextEdit[] = []
  const first = scan.spans.find((span) => span.name === 'width')
  const kept = scan.spans.filter((span) => span.name !== 'height')
  const last = kept[kept.length - 1]
  if (first === undefined) {
    if (last === undefined) return null
    edits.push({ from: lead + last.to, to: lead + last.to, insert: ` width="${String(width)}"` })
  } else if (first.quoted) {
    if (source.slice(lead + first.valueFrom, lead + first.valueTo) !== String(width)) {
      edits.push({ from: lead + first.valueFrom, to: lead + first.valueTo, insert: String(width) })
    }
  } else {
    edits.push({ from: lead + first.from, to: lead + first.to, insert: `width="${String(width)}"` })
  }
  const text = source.trim()
  for (const span of scan.spans) {
    if (span.name !== 'height') continue
    let from = span.from
    while (from > 0 && /\s/.test(text[from - 1] ?? '')) from--
    edits.push({ from: lead + from, to: lead + span.to, insert: '' })
  }
  return edits.sort((a, b) => a.from - b.from)
}

/**
 * What `text` says as an image, or null when it is not exactly one `<img>` tag with a non-empty
 * `src` (then it stays source, like any other HTML).
 */
export function parseImgTag(text: string): ImgTag | null {
  const scan = scanTag(text.trim())
  if (scan === null) return null
  const attributes = scan.attributes
  const src = attributes.get('src')?.trim() ?? ''
  if (src === '') return null
  const title = attributes.get('title')
  return {
    src,
    alt: attributes.get('alt') ?? '',
    title: title === undefined || title === '' ? null : title,
    width: pixels(attributes.get('width')),
    height: pixels(attributes.get('height')),
  }
}
