/**
 * The resize handle of a selected diagram (P9.2-T6), the image handle's drag with a diagram's
 * parts: it measures and sets the width of the drawn `<svg>`, and a release writes `width=N` into
 * the fence's info string (`commitDiagramWidth`) as one step of history, keeping the diagram
 * selected. A diagram at the left of its box grows by the pointer's travel, as an image does; a centered one by twice that.
 */
import { isolateHistory } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { infoWidthEdit, isNoEdit, MIN_DIAGRAM_WIDTH } from './diagramEdit'
import { diagramsCentered, drawnSvg } from './diagramDrawing'
import { rememberedView } from './diagramZoom'
import { resizeHandle } from './imageHandle'
import { selectImage } from './imageSelect'
import type { MermaidItem } from './scan'

export { drawnSvg }

/** The room a diagram has inside its box: the box's width less its padding and border. */
function roomOf(frame: HTMLElement): number {
  const style = getComputedStyle(frame)
  const around =
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0) +
    (Number.parseFloat(style.borderLeftWidth) || 0) +
    (Number.parseFloat(style.borderRightWidth) || 0)
  return frame.getBoundingClientRect().width - around
}

/** Writes `width` into the info string of the fence whose widget element is `shell`. */
export function commitDiagramWidth(
  view: EditorView,
  shell: HTMLElement,
  item: MermaidItem,
  width: number,
): boolean {
  const start = view.posAtDOM(shell)
  const state = view.state
  const end = start + item.source.length
  // The text is not what the widget was drawn from: it changed since, so this is no longer its fence.
  if (end > state.doc.length || state.doc.sliceString(start, end) !== item.source) return false
  const info = state.doc.sliceString(start + item.infoFrom, start + item.infoTo)
  const edit = infoWidthEdit(info, width)
  if (edit === null || isNoEdit(edit)) return false
  const at = start + item.infoFrom
  view.dispatch({
    changes: { from: at + edit.from, to: at + edit.to, insert: edit.insert },
    effects: selectImage.of({
      from: start,
      to: end + edit.insert.length - (edit.to - edit.from),
    }),
    annotations: isolateHistory.of('full'),
    userEvent: 'input.diagram.resize',
  })
  return true
}

/** Builds the handle for the diagram in `host`, inside `frame`, of the widget element `shell`. */
export function createDiagramHandle(
  view: EditorView,
  shell: HTMLElement,
  frame: HTMLElement,
  host: HTMLElement,
  item: MermaidItem,
  fit: () => void,
): HTMLElement {
  let was = ''
  return resizeHandle(view, 'Resize diagram', {
    wrap: shell,
    measure: () => {
      const svg = drawnSvg(host)
      was = svg?.style.width ?? ''
      // A zoomed drawing measures larger than it is (diagramZoom.ts); the width is the unscaled one.
      return (svg ?? host).getBoundingClientRect().width / rememberedView(item.code).scale
    },
    min: MIN_DIAGRAM_WIDTH,
    limit: () => roomOf(frame),
    // A diagram at the left grows by the pointer's travel; a centered one by twice that, to stay under it.
    get growth() {
      return diagramsCentered() ? 2 : 1
    },
    show: (width) => {
      const svg = drawnSvg(host)
      if (svg !== null) svg.style.width = `${String(width)}px`
      fit()
    },
    restore: () => {
      const svg = drawnSvg(host)
      if (svg !== null) svg.style.width = was
      fit()
    },
    commit: (width) => commitDiagramWidth(view, shell, item, width),
  })
}
