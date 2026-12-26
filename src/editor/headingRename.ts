/**
 * Pure CodeMirror 6 heading detection at the caret for `F2` heading rename refactoring (issue #78).
 *
 * Detects editable ATX (`# Heading ##`) and Setext (`Heading\n===` / `---`) headings in Live
 * Preview and Source view, preserving `#` prefixes, optional closing `#`s, and Setext underlines.
 * Returns `null` inside code blocks, frontmatter, Reading view, and read-only states.
 */
import type { EditorState } from '@codemirror/state'
import { githubSlug, headingAnchors, headingText, scanHeadings } from './headingSlug'
import { isReading } from './readingView'

export interface HeadingAtCaret {
  /** 1-based line number of the heading text line. */
  readonly line: number
  readonly level: number
  readonly kind: 'atx' | 'setext'
  /** Exact UTF-16 offset where editable heading text begins (after `# ` for ATX). */
  readonly textFrom: number
  /** Exact UTF-16 offset where editable heading text ends (before optional closing ` ##` for ATX). */
  readonly textTo: number
  /** Raw Markdown text inside `[textFrom, textTo]`. */
  readonly rawText: string
  /** Rendered plain text (inline syntax stripped). */
  readonly renderedText: string
  /** Current deduplicated GitHub `#slug` of this heading. */
  readonly slug: string
}

const ATX_LINE = /^ {0,3}(#{1,6})(?:([ \t]+)(.*))?$/

function atxTextRange(lineFrom: number, lineText: string): { from: number; to: number } | null {
  const match = ATX_LINE.exec(lineText)
  if (match === null) return null
  const hashes = match[1] ?? ''
  const sep = match[2] ?? ''
  const rest = match[3] ?? ''
  const leading = lineText.indexOf(hashes)
  const bodyStart = leading + hashes.length + sep.length
  // Trim trailing spaces, then optional closing `#` run preceded by whitespace (CommonMark ATX).
  const trimmedRight = rest.replace(/[ \t]+$/, '')
  const closingMatch = /(?:^|[ \t]+)#+$/.exec(trimmedRight)
  const contentEnd =
    closingMatch !== null
      ? bodyStart + trimmedRight.length - closingMatch[0].length
      : bodyStart + trimmedRight.length
  const leadingSpacesInBody = /^[ \t]*/.exec(lineText.slice(bodyStart, contentEnd))?.[0].length ?? 0
  const from = lineFrom + bodyStart + leadingSpacesInBody
  const to = lineFrom + contentEnd
  return { from, to: Math.max(from, to) }
}

function setextTextRange(lineFrom: number, lineText: string): { from: number; to: number } {
  const leading = /^[ \t]*/.exec(lineText)?.[0].length ?? 0
  const trailing = /[ \t]*$/.exec(lineText)?.[0].length ?? 0
  const from = lineFrom + leading
  const to = Math.max(from, lineFrom + lineText.length - trailing)
  return { from, to }
}

/**
 * Returns the editable Markdown heading at `pos` (defaults to the main caret head), or `null` when
 * read-only, in Reading view, not on a heading line, or inside code/frontmatter.
 */
export function headingAtCaret(
  state: EditorState,
  pos = state.selection.main.head,
): HeadingAtCaret | null {
  if (state.readOnly || isReading(state)) return null
  const doc = state.doc
  const caretLine = doc.lineAt(pos).number
  const headings = scanHeadings(doc)
  // Match either the heading's own line or, for Setext headings, its underline on line + 1.
  const index = headings.findIndex((h) => {
    const lineObj = doc.lineAt(h.from)
    if (lineObj.number === caretLine) return true
    if (lineObj.number + 1 === caretLine && !ATX_LINE.test(lineObj.text)) {
      const next = doc.line(caretLine).text
      return /^ {0,3}(?:=+|-+)[ \t]*$/.test(next)
    }
    return false
  })
  if (index < 0) return null

  const hit = headings[index]
  if (hit === undefined) return null
  const lineObj = doc.lineAt(hit.from)
  const atx = atxTextRange(lineObj.from, lineObj.text)
  const kind: 'atx' | 'setext' = atx !== null ? 'atx' : 'setext'
  const range = atx ?? setextTextRange(lineObj.from, lineObj.text)
  const rawText = doc.sliceString(range.from, range.to)
  const anchors = headingAnchors(doc)
  const slug = anchors[index]?.slug ?? githubSlug(headingText(rawText))

  return {
    line: lineObj.number,
    level: hit.level,
    kind,
    textFrom: range.from,
    textTo: range.to,
    rawText,
    renderedText: headingText(rawText),
    slug,
  }
}

/** Computes the preview GitHub slug for a proposed new heading raw text. */
export function previewHeadingSlug(newRawText: string): string {
  return githubSlug(headingText(newRawText.trim()))
}
