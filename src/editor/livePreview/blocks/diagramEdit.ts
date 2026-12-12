/**
 * The width a diagram fence carries (P9.2-T6): a word `width=N` in its info string after the
 * language word, as in ```` ```mermaid width=480 ````. GitHub and Obsidian read only the first word
 * of the info string, so the extra word changes nothing for them.
 *
 * A resize writes that one word and no other byte of the fence.
 */

/** The smallest width a drag may give a diagram, in CSS pixels. */
export const MIN_DIAGRAM_WIDTH = 40
/** The widest width the info string may ask for; more is not a width. */
const MAX_WIDTH = 100000

/** `width=480` as a whole word; the digits are all there is to it. */
const WIDTH_WORD = /^width=(\d{1,6})$/i

interface Word {
  readonly text: string
  /** Offset of the word in the info string. */
  readonly at: number
}

/** The whitespace-separated words of an info string, with where each starts. */
function wordsOf(info: string): Word[] {
  const words: Word[] = []
  const pattern = /\S+/g
  for (let match = pattern.exec(info); match !== null; match = pattern.exec(info)) {
    words.push({ text: match[0], at: match.index })
  }
  return words
}

/** The word that sets the width: the first one after the language word that reads `width=N`. */
function widthWord(info: string): { word: Word; value: number } | null {
  for (const word of wordsOf(info).slice(1)) {
    const match = WIDTH_WORD.exec(word.text)
    if (match === null) continue
    const value = Number(match[1])
    if (value >= 1 && value <= MAX_WIDTH) return { word, value }
  }
  return null
}

/** The width an info string asks for, or null for none (the language word itself is never one). */
export function infoWidth(info: string): number | null {
  return widthWord(info)?.value ?? null
}

/** One replacement in the info string; `from` and `to` count from its start. */
export interface InfoEdit {
  readonly from: number
  readonly to: number
  readonly insert: string
}

/**
 * The edit that makes the info string ask for `width` pixels: the width word's number is replaced,
 * or ` width=N` goes in right after the language word. Null for an empty info string, which has no
 * language word to follow, and for a width that is not a whole number of at least 1. Empty when the
 * string already says it.
 */
export function infoWidthEdit(info: string, rawWidth: number): InfoEdit | null {
  const width = Math.round(rawWidth)
  if (!Number.isFinite(width) || width < 1 || width > MAX_WIDTH) return null
  const found = widthWord(info)
  if (found !== null) {
    const next = `width=${String(width)}`
    if (found.word.text === next) return { from: found.word.at, to: found.word.at, insert: '' }
    return { from: found.word.at, to: found.word.at + found.word.text.length, insert: next }
  }
  const [language] = wordsOf(info)
  if (language === undefined) return null
  const end = language.at + language.text.length
  return { from: end, to: end, insert: ` width=${String(width)}` }
}

/** True when `edit` changes nothing (see `infoWidthEdit`). */
export function isNoEdit(edit: InfoEdit): boolean {
  return edit.from === edit.to && edit.insert === ''
}
