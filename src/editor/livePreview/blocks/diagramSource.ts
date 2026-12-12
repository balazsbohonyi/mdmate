/**
 * Going from a diagram's source back to its drawing, and into the source from it (P9.2-T11). A drawn
 * diagram is selected like an image (`imageSelect.ts`); its source is shown while a selection touches
 * the block. So leaving the source is a caret that touches no block, plus the selection of the block
 * that was just left:
 *
 * - Escape with the caret in a diagram's source (`diagramEscape`), which comes after every other use
 *   of the key (search marks, popups, an image selection);
 * - the show-rendered button of a source (`showDrawing`).
 *
 * Going in is `reveal` of `imageSelect.ts`: Enter or an arrow on a selected diagram, a double press,
 * and the edit-source control.
 */
import { Prec, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { selectedImageOf, selectImage } from './imageSelect'
import { scanBlocks, touchesRange, type MermaidItem } from './scan'

/** The drawn-diagram fence that has `pos` inside it (its edges included), or null. */
export function diagramAt(state: EditorState, pos: number): MermaidItem | null {
  const length = state.doc.length
  // A range of no width reaches no node, so it is widened by one on each side.
  const items = scanBlocks(state, [{ from: Math.max(0, pos - 1), to: Math.min(length, pos + 1) }])
  for (const item of items)
    if (item.kind === 'mermaid' && item.from <= pos && pos <= item.to) return item
  return null
}

/**
 * A place for the caret next to `item` that no block touches, so neither the diagram nor its
 * neighbours turn into source: the end of the line above, else the start of the line below. Null when
 * there is none (the fence is the whole text, or a block lies on both sides with no line between).
 */
function placeOutside(state: EditorState, item: MermaidItem): number | null {
  const length = state.doc.length
  for (const pos of [item.from - 1, item.to + 1]) {
    if (pos < 0 || pos > length) continue
    const near = scanBlocks(state, [{ from: Math.max(0, pos - 1), to: Math.min(length, pos + 1) }])
    if (!touchesRange(near, pos, pos)) return pos
  }
  return null
}

/** Moves the caret out of `item`'s source and selects the drawn diagram. False if there is nowhere to go. */
export function showDrawing(view: EditorView, item: MermaidItem): boolean {
  const pos = placeOutside(view.state, item)
  if (pos === null) return false
  view.dispatch({
    selection: { anchor: pos },
    effects: [
      selectImage.of({ from: item.from, to: item.to }),
      EditorView.scrollIntoView(item.from, { y: 'nearest' }),
    ],
  })
  view.focus()
  return true
}

/** Escape in a diagram's source shows the drawing, selected; a second one (`imageSelect.ts`) deselects it. */
export function diagramEscape(): Extension {
  return Prec.lowest(
    keymap.of([
      {
        key: 'Escape',
        run: (view) => {
          const { state } = view
          if (selectedImageOf(state) !== null) return false
          const item = diagramAt(state, state.selection.main.head)
          return item !== null && showDrawing(view, item)
        },
      },
    ]),
  )
}
