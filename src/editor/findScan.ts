import { getSearchQuery, type SearchQuery } from '@codemirror/search'
import { EditorState, type Text } from '@codemirror/state'

/**
 * The search for every match of the find query in a whole text (P9.1-T67), shared by the count, the
 * marks along the scrollbar and the minimap. It runs in short slices with the page free between them, keeps
 * where each match starts and ends, and is kept for as long as someone follows it, so stepping
 * through the matches asks nothing of the text again.
 */

/** About how much text one piece of the search covers. */
export const FIND_CHUNK = 64 * 1024
/** A slice ends at the first look at the clock after this long. */
const SLICE_MS = 8
/** The clock is read after this many matches, and after every piece. */
const BATCH = 64

export interface FindScan {
  readonly doc: Text
  /** Matches found so far, and all of them once `done`. */
  readonly count: number
  readonly done: boolean
  /** Slices run so far, and the longest of them in ms. */
  readonly slices: number
  readonly longestSliceMs: number
  /** Where the matches found so far start, in order. */
  starts(): Int32Array
  /** Where they end, in the same order. */
  ends(): Int32Array
  /** The number, from 1, of the match that runs exactly from `from` to `to`; 0 when none does. */
  numberOf(from: number, to: number): number
}

/** True when two queries match the same places: the replacement text is no part of that. */
export function sameMatches(a: SearchQuery, b: SearchQuery): boolean {
  return (
    a.search === b.search &&
    a.caseSensitive === b.caseSensitive &&
    a.regexp === b.regexp &&
    a.wholeWord === b.wholeWord &&
    a.literal === b.literal
  )
}

/** The index of the first of `sorted` that is `value` or more; its length when none is. */
export function lowerBound(sorted: ArrayLike<number>, value: number): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if ((sorted[middle] ?? 0) < value) low = middle + 1
    else high = middle
  }
  return low
}

/** A stretch of a text. */
export interface Stretch {
  readonly from: number
  readonly to: number
}

/**
 * The stretches that reach into `from`..`to`, of stretches given by their starts and ends, in order
 * and none over another.
 */
export function reaching(
  starts: ArrayLike<number>,
  ends: ArrayLike<number>,
  from: number,
  to: number,
): Stretch[] {
  const found: Stretch[] = []
  for (let i = lowerBound(ends, from); i < starts.length; i++) {
    const start = starts[i] ?? Infinity
    if (start > to) break
    found.push({ from: start, to: ends[i] ?? start })
  }
  return found
}

type Matches = Iterator<{ from: number; to: number }>

class Scan implements FindScan {
  count = 0
  done = false
  slices = 0
  longestSliceMs = 0
  readonly listeners = new Set<() => void>()
  readonly query: SearchQuery
  readonly #state: EditorState
  #from = new Int32Array(1024)
  #to = new Int32Array(1024)
  /** Where the next piece starts: after the last match counted, or where the last piece ended. */
  #pos = 0
  /** A match that starts here or later belongs to the next piece. */
  #cut = 0
  #cursor: Matches | null = null
  /** What to add to a place the cursor in hand gives, to make it a place in the text. */
  #base = 0
  #timer: ReturnType<typeof setTimeout> | undefined

  constructor(state: EditorState, query: SearchQuery) {
    this.#state = state
    this.query = query
  }

  get doc(): Text {
    return this.#state.doc
  }

  starts(): Int32Array {
    return this.#from.subarray(0, this.count)
  }

  ends(): Int32Array {
    return this.#to.subarray(0, this.count)
  }

  numberOf(from: number, to: number): number {
    const at = lowerBound(this.starts(), from)
    return at < this.count && this.#from[at] === from && this.#to[at] === to ? at + 1 : 0
  }

  /** Runs the next slice on a later turn of the event loop, if there is one to run. */
  resume(): void {
    if (this.done || this.#timer !== undefined) return
    this.#timer = setTimeout(() => {
      this.#slice()
    }, 0)
  }

  stop(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
  }

  #slice(): void {
    this.#timer = undefined
    const started = performance.now()
    let now: number
    do {
      this.#step()
      now = performance.now()
    } while (!this.done && now - started < SLICE_MS)
    this.slices += 1
    this.longestSliceMs = Math.max(this.longestSliceMs, now - started)
    for (const listener of [...this.listeners]) listener()
    if (this.listeners.size > 0) this.resume()
  }

  /** Takes up to a batch of matches from the piece in hand, opening the next piece if need be. */
  #step(): void {
    const length = this.doc.length
    if (this.#pos >= length) {
      this.done = true
      return
    }
    const cursor = this.#cursor ?? this.#open()
    for (let n = 0; n < BATCH; n++) {
      const step = cursor.next()
      if (step.done === true || step.value.from + this.#base >= this.#cut) {
        this.#cursor = null
        this.#pos = Math.max(this.#pos, this.#cut)
        this.done = this.#pos >= length
        return
      }
      const from = step.value.from + this.#base
      const to = step.value.to + this.#base
      if (from === to) continue
      this.#keep(from, to)
      this.#pos = to
    }
  }

  /**
   * A search of the next piece, which reads past the piece's end so that a match over the join is
   * found here. Plain text can be cut anywhere. A pattern is cut at line ends, so that `^` and
   * `$` mean what they say, and reads a further piece ahead: a pattern that spans lines is found
   * across a join as long as its match is shorter than that.
   */
  #open(): Matches {
    const doc = this.doc
    const length = doc.length
    const reach = Math.min(this.#pos + FIND_CHUNK, length)
    let end: number
    if (this.query.regexp) {
      this.#cut = Math.min(doc.lineAt(reach).to + 1, length)
      end = doc.lineAt(Math.min(this.#cut + FIND_CHUNK, length)).to
    } else {
      this.#cut = reach
      // A match can be longer in the text than the query, as a letter can be written in two parts.
      end = Math.min(length, reach + 2 * this.query.search.length + 16)
    }
    this.#base = 0
    this.#cursor = this.query.regexp
      ? this.#patternIn(end)
      : this.query.getCursor(this.#state, this.#pos, end)
    return this.#cursor
  }

  /**
   * A pattern's search of the piece, over a text of its own that holds the piece's lines alone.
   * CodeMirror keeps what a pattern over lines has read of a text, and for pieces of one text that
   * run into each other that grows to the whole of it, each piece slower than the last.
   */
  #patternIn(end: number): Matches {
    const doc = this.doc
    this.#base = doc.lineAt(this.#pos).from
    const words = this.#state.languageDataAt<string>('wordChars', 0).join('')
    const piece = EditorState.create({
      doc: doc.slice(this.#base, end),
      extensions: EditorState.languageData.of(() => [{ wordChars: words }]),
    })
    return this.query.getCursor(piece, this.#pos - this.#base, end - this.#base)
  }

  #keep(from: number, to: number): void {
    if (this.count === this.#from.length) {
      const froms = new Int32Array(this.count * 2)
      const tos = new Int32Array(this.count * 2)
      froms.set(this.#from)
      tos.set(this.#to)
      this.#from = froms
      this.#to = tos
    }
    this.#from[this.count] = from
    this.#to[this.count] = to
    this.count += 1
  }
}

const scans = new WeakMap<Text, Scan[]>()

function find(state: EditorState): Scan | undefined {
  const query = getSearchQuery(state)
  return scans.get(state.doc)?.find((scan) => sameMatches(scan.query, query))
}

/** The search in hand for the state's text and query, without starting one. */
export function peekScan(state: EditorState): FindScan | undefined {
  return find(state)
}

/**
 * Follows the search for the state's query, which must be valid, in the state's text, starting it
 * if no one else follows it yet. `listener` runs after each slice from now on. `release` ends the
 * following; a search that no one follows stops and is forgotten.
 */
export function followScan(
  state: EditorState,
  listener: () => void,
): { readonly scan: FindScan; readonly release: () => void } {
  const doc = state.doc
  let scan = find(state)
  if (scan === undefined) {
    scan = new Scan(state, getSearchQuery(state))
    scans.set(doc, [...(scans.get(doc) ?? []), scan])
  }
  const followed = scan
  // A listener of its own, so that following twice with one function counts twice.
  const own = (): void => {
    listener()
  }
  followed.listeners.add(own)
  followed.resume()
  return {
    scan: followed,
    release: () => {
      if (!followed.listeners.delete(own) || followed.listeners.size > 0) return
      followed.stop()
      const rest = (scans.get(doc) ?? []).filter((other) => other !== followed)
      if (rest.length > 0) scans.set(doc, rest)
      else scans.delete(doc)
    },
  }
}
