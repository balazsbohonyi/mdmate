/**
 * The resize handle of a selected, loaded image (P9-T4): a small square at the bottom-right corner.
 * Dragging it changes the width only (the frame keeps the picture's ratio), between
 * `MIN_IMAGE_WIDTH` and the width of the editor's text. The frame follows the pointer through its
 * style alone, so a drag is no history and no text until the pointer is released; then the text
 * is written once (`commitResize`), which is one step of undo.
 *
 * The drag itself (`resizeHandle`) is shared with the diagram handle (P9.2-T6), which differs only
 * in what it measures, shows and writes.
 */
import type { EditorView } from '@codemirror/view'
import { clampWidth, MIN_IMAGE_WIDTH, type ResizeTarget } from './imageEdit'
import { commitResize } from './imageSelect'

type Target = Omit<ResizeTarget, 'joinsNext' | 'lineBreak'> & { readonly block: boolean }

/** The drags in progress, so a widget that is redrawn or removed can end its own. */
const drags = new WeakMap<HTMLElement, () => void>()

/** Ends the drag of the widget `wrap`, if there is one, with the frame as it was. */
export function cancelDrag(wrap: HTMLElement): void {
  drags.get(wrap)?.()
}

/** The width of the text column of the editor, which is as wide as a picture may be made. */
export function contentWidth(view: EditorView): number {
  const style = getComputedStyle(view.contentDOM)
  const padding =
    (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
  return view.contentDOM.getBoundingClientRect().width - padding
}

/** What one kind of resizable thing says about itself to the drag. */
export interface ResizeSpec {
  /** The widget's element, which owns the drag: redrawing it ends the drag. */
  readonly wrap: HTMLElement
  /** The width it has now, as drawn. */
  measure(): number
  /** The smallest width a drag may give it. */
  readonly min: number
  /** The widest width a drag may give it. */
  limit(): number
  /** How far the thing grows for a pixel of pointer travel: 2 when it stays centred. */
  readonly growth: number
  /** Shows `width` while the pointer is down: style only, no text. */
  show(width: number): void
  /** Puts the thing back as it was before the drag. */
  restore(): void
  /** Writes `width` into the text. True when it did. */
  commit(width: number): boolean
}

/** Builds a handle with the given look (`label` is read aloud) and gives it the drag of `spec`. */
export function resizeHandle(view: EditorView, label: string, spec: ResizeSpec): HTMLElement {
  const handle = document.createElement('span')
  handle.className = 'cm-md-image-handle'
  handle.setAttribute('role', 'slider')
  handle.setAttribute('aria-label', label)

  handle.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.button !== 0 || drags.has(spec.wrap)) return
    event.preventDefault()
    event.stopPropagation()
    // The rendered width, which a max-width of 100% may have made less than the natural one.
    const startWidth = spec.measure()
    const startX = event.clientX
    const limit = Math.max(spec.min, spec.limit())
    let width = startWidth
    // A real pointer is captured, so the drag goes on outside the handle; a synthetic event has no id.
    if (typeof event.pointerId === 'number' && 'setPointerCapture' in handle) {
      handle.setPointerCapture(event.pointerId)
    }

    const end = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', cancel)
      drags.delete(spec.wrap)
    }
    const move = (e: PointerEvent): void => {
      width = clampWidth(startWidth + spec.growth * (e.clientX - startX), spec.min, limit)
      spec.show(width)
      // The height follows the width, and CodeMirror must measure it again.
      view.requestMeasure()
    }
    const up = (): void => {
      end()
      const written = Math.round(width)
      if (written === Math.round(startWidth) || !spec.commit(written)) {
        spec.restore()
        view.requestMeasure()
      }
    }
    const cancel = (): void => {
      end()
      spec.restore()
      view.requestMeasure()
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', cancel)
    drags.set(spec.wrap, cancel)
  })
  // A click on the handle is not a click on the picture.
  handle.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
  })
  return handle
}

/** Builds the handle for `frame`, the picture box of the widget `wrap`. */
export function createHandle(
  view: EditorView,
  wrap: HTMLElement,
  frame: HTMLElement,
  target: Target,
): HTMLElement {
  const was = { width: '', maxWidth: '' }
  return resizeHandle(view, 'Resize image', {
    wrap,
    measure: () => {
      was.width = frame.style.width
      was.maxWidth = frame.style.maxWidth
      return frame.getBoundingClientRect().width
    },
    min: MIN_IMAGE_WIDTH,
    limit: () => contentWidth(view),
    growth: 1,
    show: (value) => {
      // A block frame is as wide as its column up to max-width; an inline one has its width.
      if (target.block) frame.style.maxWidth = `${String(value)}px`
      else frame.style.width = `${String(value)}px`
    },
    restore: () => {
      frame.style.width = was.width
      frame.style.maxWidth = was.maxWidth
    },
    commit: (width) => commitResize(view, wrap, target, width),
  })
}
