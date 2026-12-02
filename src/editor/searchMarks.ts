import { StateEffect, StateField, type EditorState } from '@codemirror/state'

/**
 * Whether the folder search's marks show in a state: the hits in the text and along the scrollbar
 * and the minimap, and the mark on the match a result opened (P9.1-T74). The app decides, and
 * hands over the way to dismiss them, which Escape uses.
 */
export interface SearchMarks {
  readonly shown: boolean
  /** Takes the marks out of every editor, until the app shows them again. */
  readonly dismiss: () => void
}

export const setSearchMarks = StateEffect.define<SearchMarks>()

export const searchMarksField = StateField.define<SearchMarks | null>({
  create: () => null,
  update(value, tr) {
    let next = value
    for (const effect of tr.effects) {
      if (effect.is(setSearchMarks)) next = effect.value
    }
    return next
  },
})

/** What the app last said, or null in a state it has said nothing to. */
export function searchMarksOf(state: EditorState): SearchMarks | null {
  return state.field(searchMarksField, false) ?? null
}

/** Marks show unless the app hid them. */
export function searchMarksVisible(state: EditorState): boolean {
  return searchMarksOf(state)?.shown ?? true
}
