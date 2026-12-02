/**
 * The document keeps its height while the scrollbar is pressed (P9.1-T68). The editor corrects its
 * height estimates as new lines come into view, and each change of the total height under a held
 * thumb costs the browser part of the pointer's movement: in a large file the thumb falls behind
 * and the text jumps back. So the height read at the press stays until the pointer is let go. Text
 * past that height cannot be reached until then.
 */
import { EditorView, ViewPlugin } from '@codemirror/view'

const HELD = 'data-height-held'
const HEIGHT = '--held-height'

class ScrollHold {
  readonly #view: EditorView
  readonly #scroller: HTMLElement
  /** Takes down what listens for the end of the press, while one is on. */
  #listening: AbortController | undefined

  constructor(view: EditorView) {
    this.#view = view
    this.#scroller = view.scrollDOM
    this.#scroller.addEventListener('mousedown', this.#press)
  }

  destroy(): void {
    this.#release()
    this.#scroller.removeEventListener('mousedown', this.#press)
  }

  readonly #press = (event: MouseEvent): void => {
    const scroller = this.#scroller
    // The vertical scrollbar is the part of the scroller's own box beyond its client width.
    if (event.button !== 0 || event.target !== scroller || event.offsetX < scroller.clientWidth)
      return
    this.#release()
    const height = this.#view.contentDOM.getBoundingClientRect().height
    scroller.style.setProperty(HEIGHT, `${String(height)}px`)
    scroller.setAttribute(HELD, '')

    // A press must never outlast the pointer: a clipped document would be left behind. So it ends
    // with the button, and also when the app stops hearing of the button.
    const listening = new AbortController()
    this.#listening = listening
    const options = { capture: true, signal: listening.signal }
    const end = (): void => {
      this.#release()
    }
    for (const type of ['mouseup', 'pointercancel']) window.addEventListener(type, end, options)
    window.addEventListener('blur', end, { signal: listening.signal })
    window.addEventListener(
      'mousemove',
      (move) => {
        if (move.buttons === 0) end()
      },
      options,
    )
    document.addEventListener('visibilitychange', end, options)
  }

  #release(): void {
    this.#listening?.abort()
    this.#listening = undefined
    this.#scroller.removeAttribute(HELD)
    this.#scroller.style.removeProperty(HEIGHT)
  }
}

const held = `var(${HEIGHT}) !important`

export function scrollHold() {
  return [
    ViewPlugin.fromClass(ScrollHold),
    // The line-number gutter takes the text's height too, or it would move the total on its own.
    EditorView.baseTheme({
      [`.cm-scroller[${HELD}] > .cm-content, .cm-scroller[${HELD}] > .cm-gutters`]: {
        height: held,
        minHeight: held,
        overflowY: 'clip',
      },
    }),
  ]
}
