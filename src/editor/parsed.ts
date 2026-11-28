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

/**
 * Parses toward `upto` for about `budget` milliseconds, keeping the progress. True once the parser
 * got there, and then the next transaction made from `state` carries the longer tree.
 */
export function parseToward(state: EditorState, upto: number, budget: number): boolean {
  return ensureSyntaxTree(state, Math.min(upto, state.doc.length), budget) !== null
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
