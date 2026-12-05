import {
  Compartment,
  EditorState,
  Facet,
  Prec,
  type Extension,
  type SelectionRange,
  type StateEffect,
} from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { syncAnnotation } from './sync'

/** Class on `.cm-editor` while a tab is in reading view. */
export const READING_CLASS = 'cm-reading'

const reading = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })
const slot = new Compartment()

/**
 * Reading view: the live preview of a document, drawn as a page. Nothing in it can be edited and
 * no syntax shows, wherever the selection is; the selection itself is kept for when the tab is
 * edited again. Each control that changes the text asks `isReading`.
 */
const on: Extension = [
  reading.of(true),
  // First of its facet wins, so this goes before the document's own read-only setting.
  Prec.highest([EditorState.readOnly.of(true), EditorView.editable.of(false)]),
  EditorView.editorAttributes.of({ class: READING_CLASS }),
  // Not editable is not focusable, and the keys that scroll a page and the pane's own shortcuts
  // need the page to take focus.
  EditorView.contentAttributes.of({ tabindex: '0' }),
  // A drawn diagram's own show-source control goes; zoom, fit, pan and expand stay.
  EditorView.baseTheme({
    [`&.${READING_CLASS} .cm-md-diagram-control[data-control="source"]`]: { display: 'none' },
  }),
  // Whatever a control of a drawn block dispatches, only a change the document itself made (another
  // tab's edit, an undo made elsewhere) passes: the user's own never does.
  EditorState.transactionFilter.of((tr) =>
    tr.docChanged && tr.annotation(syncAnnotation) !== true ? [] : tr,
  ),
  // What is selected on the page is copied as the page shows it. The editor's own copy would take
  // the source lines of a caret nobody can see; a handler that says it handled the event keeps it
  // off, so the text goes to the clipboard from here.
  Prec.highest(
    EditorView.domEventHandlers({
      copy(event, view) {
        const text = view.dom.ownerDocument.getSelection()?.toString() ?? ''
        if (text !== '') event.clipboardData?.setData('text/plain', text)
        return true
      },
      cut: () => true,
    }),
  ),
  // Undo and redo go to the document's history, which reading view does not touch.
  Prec.highest(
    keymap.of([
      { key: 'Mod-z', run: () => true, preventDefault: true },
      { key: 'Mod-y', mac: 'Mod-Shift-z', run: () => true, preventDefault: true },
      { linux: 'Ctrl-Shift-z', run: () => true, preventDefault: true },
    ]),
  ),
]
const off: Extension = []

/** The place of reading view in a state's extensions. Starts off. */
export function readingSlot(): Extension {
  return slot.of(off)
}

/** The effect that puts `state` in or out of reading view, or null when it already is, or cannot be. */
export function readingEffect(state: EditorState, wanted: boolean): StateEffect<unknown> | null {
  const current = slot.get(state)
  if (current === undefined) return null
  const next = wanted ? on : off
  return current === next ? null : slot.reconfigure(next)
}

/** True while `state` is in reading view. */
export function isReading(state: EditorState): boolean {
  return state.facet(reading)
}

const NONE: readonly SelectionRange[] = []

/**
 * The selection live preview reveals syntax at. Reading view has none: a click or a selection over
 * a heading, link or block leaves it drawn as it is.
 */
export function revealRanges(state: EditorState): readonly SelectionRange[] {
  return isReading(state) ? NONE : state.selection.ranges
}
