/**
 * A document within the size limit is never painted as source (P9.1-T57). Live preview draws only
 * what the syntax tree covers, and CodeMirror parses a new state only to its first screens, so
 * whatever is about to show a place further on parses up to it first.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { Annotation, EditorState, type Extension } from '@codemirror/state'
import { previewShown } from './previewMode'

/** Characters parsed past the place shown: more than a screen holds, on any window. */
export const PARSE_AHEAD = 50_000

/** Long enough to parse any document within the size limit: drawing waits rather than show source. */
export const SHOW_BUDGET_MS = 60_000

/** True when the tree of `state` reaches `upto`, or the end of a shorter text. */
export function parsedUpTo(state: EditorState, upto: number): boolean {
  return syntaxTree(state).length >= Math.min(upto, state.doc.length)
}

/** The state `parseToward` is working on, or null between its calls. */
let parsing: EditorState | null = null
/**
 * How far the parser got for a state, whose tree grows only once a parse ends. By state and not by
 * text: tabs of one file share the text and each parses it for itself.
 */
const reached = new WeakMap<EditorState, number>()

/** The Markdown parser tells how far it is after each step (`markdownSupport.ts`). */
export function noteParsed(pos: number): void {
  if (parsing !== null && pos > (reached.get(parsing) ?? 0)) reached.set(parsing, pos)
}

/** The characters of `state` the parser has been through, in its tree or on the way to it. */
export function parsedChars(state: EditorState): number {
  return Math.max(syntaxTree(state).length, reached.get(state) ?? 0)
}

/**
 * Parses toward `upto` for about `budget` milliseconds, keeping the progress. True once the parser
 * got there, and then the next transaction made from `state` carries the longer tree.
 */
export function parseToward(state: EditorState, upto: number, budget: number): boolean {
  parsing = state
  try {
    return ensureSyntaxTree(state, Math.min(upto, state.doc.length), budget) !== null
  } finally {
    parsing = null
  }
}

/** On a jump in a state no view draws: whoever shows it parses first. */
export const parseLater = Annotation.define<boolean>()

/** Marks the transaction a jump is rebuilt as, once the parser has reached its target. */
const parsedFirst = Annotation.define<boolean>()

/**
 * Before a jump is drawn (Go to line, the outline, a search result, the caret keys), parses up to
 * where it lands. The second spec makes CodeMirror build the new state again, from the longer tree.
 */
export const parseBeforeJumps: Extension = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || tr.selection === undefined) return tr
  if (!tr.scrollIntoView && tr.effects.length === 0) return tr
  if (!previewShown(tr.startState) || tr.annotation(parseLater) === true) return tr
  const upto = tr.newSelection.main.head + PARSE_AHEAD
  if (parsedUpTo(tr.startState, upto)) return tr
  parseToward(tr.startState, upto, SHOW_BUDGET_MS)
  return [tr, { annotations: parsedFirst.of(true) }]
})
