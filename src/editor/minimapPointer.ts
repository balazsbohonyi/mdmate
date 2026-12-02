import { EditorView } from '@codemirror/view'

/**
 * The pointer on the minimap, as in VS Code: a press outside the shade brings the pressed line to
 * the middle, the shade can be dragged, and the wheel scrolls the text. Only the scroll place
 * changes; the caret and the keyboard stay where they are. The shade is seen while the pointer is
 * on the minimap or dragging it, and while the wheel scrolls the editor.
 */

/** The frames a dragged place is set again in, as the editor measures the lines it has come to. */
const SETTLE_FRAMES = 4

/** How long after the last turn of the wheel the shade stays, in ms. */
const SCROLL_SHOWN_MS = 800

/**
 * What the last drawing showed, as the pointer asks about it. Heights are CSS pixels from the top
 * of the minimap, and a place is a spot of the text in lines from 0.
 */
export interface Drawn {
  /** Where the shade lies. */
  readonly shade: { readonly top: number; readonly height: number }
  /** What a press outside the shade brings to the middle: a position, or a place. */
  press(at: number): { readonly show: number } | { readonly place: number } | null
  /** The place of the screen's top for the shade's top dragged to `top`. */
  drag(top: number): number | 'end'
}

/** The position in lines, from 0, at a height of the document. */
export function linePosition(view: EditorView, height: number): number {
  const block = view.lineBlockAtHeight(height)
  const doc = view.state.doc
  const first = doc.lineAt(block.from).number - 1
  const past = doc.lineAt(block.to).number
  const part = block.height > 0 ? Math.min(1, Math.max(0, (height - block.top) / block.height)) : 0
  return first + part * (past - first)
}

/** The height in the document of a position counted in lines: `linePosition` the other way round. */
function heightAt(view: EditorView, position: number): number {
  const doc = view.state.doc
  const block = view.lineBlockAt(doc.line(Math.min(doc.lines, Math.floor(position) + 1)).from)
  const first = doc.lineAt(block.from).number - 1
  const past = doc.lineAt(block.to).number
  return block.top + ((position - first) / (past - first)) * block.height
}

/** Watches the pointer for the minimap in `box`; the answer stops what reaches beyond it. */
export function watchPointer(
  box: HTMLElement,
  view: EditorView,
  drawn: () => Drawn | null,
): () => void {
  /** How far below the top of the shade it was taken, while it is dragged. */
  let grab: number | null = null
  const heightIn = (event: MouseEvent): number => event.clientY - box.getBoundingClientRect().top
  /** The place last asked for, and how far below the top of the screen it belongs. */
  let wanted: number | 'end' = 0
  let below = 0
  /** The frames still to set it again in. */
  let settling = 0
  const scrollToWanted = (): void => {
    view.scrollDOM.scrollTop =
      wanted === 'end'
        ? view.scrollDOM.scrollHeight
        : heightAt(view, wanted) + view.documentPadding.top - below
  }
  // Heights off screen are estimates. Coming to new lines corrects them, and with them the height
  // that stands for a line, so the same line is asked for again for a few frames.
  const settle = (): void => {
    requestAnimationFrame(() => {
      if (settling === 0 || !box.isConnected) return
      settling -= 1
      scrollToWanted()
      settle()
    })
  }
  const end = (): void => {
    grab = null
    box.removeAttribute('data-dragging')
  }
  const goTo = (place: number | 'end', down = 0): void => {
    wanted = place
    below = down
    scrollToWanted()
    const idle = settling === 0
    settling = SETTLE_FRAMES
    if (idle) settle()
  }

  box.addEventListener('pointerenter', () => {
    box.setAttribute('data-over', '')
  })
  box.addEventListener('pointerleave', () => {
    box.removeAttribute('data-over')
  })
  // A press here moves no focus and selects no text.
  box.addEventListener('mousedown', (event) => {
    event.preventDefault()
  })
  box.addEventListener('pointerdown', (event) => {
    const held = drawn()
    if (event.button !== 0 || held === null) return
    settling = 0
    const at = heightIn(event)
    const { top, height } = held.shade
    if (at >= top && at < top + height) {
      grab = at - top
      box.setAttribute('data-dragging', '')
      // The drag goes on when the pointer leaves the minimap or the window.
      if ('setPointerCapture' in box) box.setPointerCapture(event.pointerId)
      return
    }
    const asked = held.press(at)
    if (asked === null) return
    if ('place' in asked) {
      goTo(asked.place, view.scrollDOM.clientHeight / 2)
      return
    }
    const left = view.scrollDOM.scrollLeft
    view.dispatch({
      effects: EditorView.scrollIntoView(Math.min(asked.show, view.state.doc.length), {
        y: 'center',
      }),
    })
    // Bringing a line into view also goes back to its start; a sideways place is kept.
    if (left > 0) {
      requestAnimationFrame(() => {
        view.scrollDOM.scrollLeft = left
      })
    }
  })
  box.addEventListener('pointermove', (event) => {
    const held = drawn()
    if (grab === null || held === null) return
    if (event.buttons === 0) {
      end()
      return
    }
    goTo(held.drag(heightIn(event) - grab))
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    box.addEventListener(type, end)
  }
  // The minimap lies beside the scroller, not in it, so it passes the wheel on.
  box.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey) return
      settling = 0
      view.scrollDOM.scrollTop += event.deltaY
      view.scrollDOM.scrollLeft += event.deltaX
    },
    { passive: true },
  )

  // A turn of the wheel anywhere on the editor, the minimap too, shows where the text has got to.
  let leaving: ReturnType<typeof setTimeout> | undefined
  const wheeled = (event: WheelEvent): void => {
    if (event.ctrlKey || event.deltaY === 0) return
    box.setAttribute('data-scrolling', '')
    clearTimeout(leaving)
    leaving = setTimeout(() => {
      box.removeAttribute('data-scrolling')
    }, SCROLL_SHOWN_MS)
  }
  view.dom.addEventListener('wheel', wheeled, { passive: true })
  return () => {
    clearTimeout(leaving)
    view.dom.removeEventListener('wheel', wheeled)
  }
}
