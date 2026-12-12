/**
 * Zoom and pan of a drawn diagram in place (P9.2-T8). The drawing's `<svg>` is moved and scaled with
 * a CSS transform inside its host, which already clips: the block, its outline and its handle keep
 * their size, so the page does not jump and the remembered heights stay true. The numbers are
 * `zoomAbout` of `workbench/imageView.ts` kept here, since that module belongs to the workbench's
 * store, with the limits of a diagram and a pan that never leaves the box empty.
 *
 * Five controls appear at the top right while the pointer is over the diagram (zoom out, zoom in,
 * reset, expand, and edit source, which puts the caret in the diagram's text), Alt+wheel zooms about the pointer (the plain wheel scrolls the editor and
 * Ctrl+wheel zooms the app, `workbench/zoomWheel.ts`), and a drag pans a diagram that is not at its
 * fitted view. A press that moves less than `PAN_THRESHOLD` px is a click. The view of each diagram
 * is kept by its text for the session and never written to the file.
 */
import { Facet } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { icon } from '../codeCopy'
import { isReading } from '../../readingView'
import { drawingWidth, drawnSvg } from './diagramDrawing'

/** The least and the most a diagram is scaled to, as a multiple of its fitted size. */
export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 8
/** What one press of a zoom control multiplies the scale by. */
export const ZOOM_STEP = 1.25
/** How far a press must move, in px, to be a pan and not a click. */
export const PAN_THRESHOLD = 3
/** How strongly one unit of wheel travel scales: a mouse notch (100) is about a fifth. */
const WHEEL_RATE = 0.0015
/** How many diagrams' views are remembered; the oldest go first. */
const REMEMBERED = 200

/** How a diagram is placed: its scale, and where its top-left corner sits in its box. */
export interface DiagramView {
  readonly scale: number
  readonly x: number
  readonly y: number
}

export interface BoxSize {
  readonly width: number
  readonly height: number
}

/** The fitted view: the diagram as drawn. */
export const FIT: DiagramView = { scale: 1, x: 0, y: 0 }

export function isFit(view: DiagramView): boolean {
  return view.scale === 1 && view.x === 0 && view.y === 0
}

/**
 * `view` kept where the box is never left empty: a larger drawing covers the whole box, and a
 * smaller one stays inside it. A view within a hair of the fitted one is the fitted one.
 */
export function clampView(view: DiagramView, box: BoxSize): DiagramView {
  const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.scale))
  const place = (at: number, extent: number): number => {
    const room = extent * (1 - scale)
    return Math.min(Math.max(at, Math.min(0, room)), Math.max(0, room))
  }
  const x = place(view.x, box.width)
  const y = place(view.y, box.height)
  if (Math.abs(scale - 1) < 1e-3 && Math.abs(x) < 0.5 && Math.abs(y) < 0.5) return FIT
  return { scale, x, y }
}

/** Scales by `factor`, keeping the point (`cx`, `cy`) of the box over the same spot of the drawing. */
export function zoomView(
  view: DiagramView,
  factor: number,
  cx: number,
  cy: number,
  box: BoxSize,
): DiagramView {
  const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.scale * factor))
  const ratio = scale / view.scale
  return clampView({ scale, x: cx - (cx - view.x) * ratio, y: cy - (cy - view.y) * ratio }, box)
}

/** `view` moved by (`dx`, `dy`). */
export function panView(view: DiagramView, dx: number, dy: number, box: BoxSize): DiagramView {
  return clampView({ scale: view.scale, x: view.x + dx, y: view.y + dy }, box)
}

/** The factor one wheel event scales by. */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 1 ? deltaY * 40 : deltaY
  return Math.min(2, Math.max(0.5, Math.exp(-pixels * WHEEL_RATE)))
}

/** The view each diagram text had when it last left the page, newest last. Fitted views are not kept. */
const views = new Map<string, DiagramView>()

export function rememberedView(code: string): DiagramView {
  return views.get(code) ?? FIT
}

function remember(code: string, view: DiagramView): void {
  views.delete(code)
  if (isFit(view)) return
  views.set(code, view)
  if (views.size > REMEMBERED) {
    const oldest = views.keys().next()
    if (oldest.done !== true) views.delete(oldest.value)
  }
}

/** The width each diagram text was last drawn with (null for none), to notice a width taken out. */
const widths = new Map<string, number | null>()

/**
 * Tells the zoom what width the fence of the diagram `code` asks for now. A fence that had a width
 * and has none any more (the owner deleted `width=N`) puts the diagram back at its fitted view: the
 * width and the view were set together, and are taken back together. Call it before `attachZoom`,
 * which restores the remembered view.
 */
export function noteDiagramWidth(code: string, width: number | null): void {
  const was = widths.get(code)
  if (was !== undefined && was !== null && width === null) views.delete(code)
  widths.delete(code)
  widths.set(code, width)
  if (widths.size > REMEMBERED) {
    const oldest = widths.keys().next()
    if (oldest.done !== true) widths.delete(oldest.value)
  }
}

/** What opens the diagram larger: given by the app (the preview panel, T9); a view without one leaves the control inert. */
export const diagramExpand = Facet.define<(code: string) => void, ((code: string) => void) | null>({
  combine: (values) => values[0] ?? null,
})

/** What a widget holds of its drawing's zoom. */
export interface DiagramZoom {
  /** The view now. */
  view(): DiagramView
  /** True while the diagram is not at its fitted view, so a drag pans it. */
  pannable(): boolean
  /**
   * Takes over a press that has been given its default prevented: a drag pans, and `click` is called
   * on release if the press moved less than `PAN_THRESHOLD`. False (nothing taken) at the fitted view.
   */
  press(event: MouseEvent, click: () => void): boolean
  /** Ends a drag in progress and takes the listeners away. */
  destroy(): void
}

interface Control {
  readonly name: string
  readonly hint: string
  readonly shapes: readonly Record<string, string>[]
}

/** Lucide's `zoom-out`, `zoom-in`, `rotate-ccw`, `maximize-2` and `code-xml`. */
const CONTROLS: readonly Control[] = [
  {
    name: 'out',
    hint: 'Zoom out',
    shapes: [
      { tag: 'circle', cx: '11', cy: '11', r: '8' },
      { d: 'm21 21-4.3-4.3' },
      { d: 'M8 11h6' },
    ],
  },
  {
    name: 'in',
    hint: 'Zoom in',
    shapes: [
      { tag: 'circle', cx: '11', cy: '11', r: '8' },
      { d: 'm21 21-4.3-4.3' },
      { d: 'M11 8v6' },
      { d: 'M8 11h6' },
    ],
  },
  {
    name: 'reset',
    hint: 'Reset the view',
    shapes: [{ d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }, { d: 'M3 3v5h5' }],
  },
  {
    name: 'expand',
    hint: 'Expand',
    shapes: [
      { tag: 'polyline', points: '15 3 21 3 21 9' },
      { tag: 'polyline', points: '9 21 3 21 3 15' },
      { tag: 'line', x1: '21', x2: '14', y1: '3', y2: '10' },
      { tag: 'line', x1: '3', x2: '10', y1: '21', y2: '14' },
    ],
  },
  {
    name: 'source',
    hint: 'Edit source',
    shapes: [{ d: 'm18 16 4-4-4-4' }, { d: 'm6 8-4 4 4 4' }, { d: 'm14.5 4-5 16' }],
  },
]

/**
 * Gives the drawing in `host` its zoom: restores the view remembered for `code`, draws the controls in
 * `chrome` (the box over the drawing, `diagramDrawing.ts`), and listens for Alt+wheel on `shell`. `code`, the diagram's text, is the key of its view and
 * what the expand control hands on; `edit`, if there is one, is what the edit-source control does.
 */
export function attachZoom(
  view: EditorView,
  shell: HTMLElement,
  chrome: HTMLElement,
  host: HTMLElement,
  code: string,
  edit?: () => void,
): DiagramZoom {
  let current = FIT
  let stopDrag: (() => void) | null = null
  let altUsed = false

  // The drawing's own size, not the host's, which is as wide as the room the block has.
  const box = (): BoxSize => ({ width: drawingWidth(host), height: host.clientHeight })
  const controls = chrome.ownerDocument.createElement('div')
  controls.className = 'cm-md-diagram-controls'
  // A press in the card's padding or between its buttons is not a press on the diagram either.
  controls.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
  })
  const buttons = new Map<string, HTMLElement>()

  const refresh = (): void => {
    const expand = view.state.facet(diagramExpand) !== null
    buttons.get('out')?.toggleAttribute('data-disabled', current.scale <= MIN_ZOOM)
    buttons.get('in')?.toggleAttribute('data-disabled', current.scale >= MAX_ZOOM)
    buttons.get('reset')?.toggleAttribute('data-disabled', isFit(current))
    buttons.get('expand')?.toggleAttribute('data-disabled', !expand)
    buttons.get('source')?.toggleAttribute('data-disabled', edit === undefined)
  }
  const apply = (next: DiagramView): void => {
    current = next
    // The origin is the corner (`.cm-md-diagram > svg`). A style that is already right is left alone,
    // so a diagram at its fitted view keeps the style attribute Pele wrote, byte for byte.
    const transform = isFit(next)
      ? ''
      : `translate(${String(next.x)}px, ${String(next.y)}px) scale(${String(next.scale)})`
    const svg = drawnSvg(host)
    if (svg !== null && svg.style.transform !== transform) svg.style.transform = transform
    host.toggleAttribute('data-zoomed', !isFit(next))
    remember(code, next)
    refresh()
  }
  /** The point of the box under (`clientX`, `clientY`), whatever the view is. */
  const boxPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const at = (drawnSvg(host) ?? host).getBoundingClientRect()
    // The transformed corner is the box's corner moved by the view, since the origin is the corner.
    return { x: clientX - at.left + current.x, y: clientY - at.top + current.y }
  }
  const zoomAtCentre = (factor: number): void => {
    const size = box()
    apply(zoomView(current, factor, size.width / 2, size.height / 2, size))
  }

  for (const control of CONTROLS) {
    const button = chrome.ownerDocument.createElement('span')
    button.className = 'cm-md-diagram-control'
    button.setAttribute('role', 'button')
    button.setAttribute('aria-label', control.hint)
    // Hints in the editor are drawn from this attribute (hoverHints.ts), never from `title`.
    button.dataset.hint = control.hint
    button.dataset.control = control.name
    button.append(icon(control.shapes))
    // A press on a control neither selects nor deselects the diagram, moves the caret or takes the focus.
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (button.hasAttribute('data-disabled')) return
      if (control.name === 'out') zoomAtCentre(1 / ZOOM_STEP)
      else if (control.name === 'in') zoomAtCentre(ZOOM_STEP)
      else if (control.name === 'reset') apply(FIT)
      // Reading view has no source to go to: the control is hidden, and does nothing if it is reached.
      else if (control.name === 'source') {
        if (!isReading(view.state)) edit?.()
      } else view.state.facet(diagramExpand)?.(code)
    })
    buttons.set(control.name, button)
    controls.append(button)
  }
  chrome.append(controls)

  const onWheel = (event: WheelEvent): void => {
    if (!event.altKey || event.ctrlKey) return
    event.preventDefault()
    altUsed = true
    const point = boxPoint(event.clientX, event.clientY)
    apply(zoomView(current, wheelFactor(event.deltaY, event.deltaMode), point.x, point.y, box()))
  }
  // Not passive: a passive listener cannot cancel the scroll.
  shell.addEventListener('wheel', onWheel, { passive: false })
  // A tap on Alt alone can focus the window's menu; one that came after a zoom is not a tap.
  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.key !== 'Alt' || !altUsed) return
    altUsed = false
    event.preventDefault()
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Alt' && !event.repeat) altUsed = false
  }
  view.dom.addEventListener('keyup', onKeyUp)
  view.dom.addEventListener('keydown', onKeyDown)

  // Pele draws again when its box changes width, which replaces the drawing and with it the transform.
  const redrawn = new MutationObserver(() => {
    // Laid out again for the new width, so the old pan may no longer fit the box.
    apply(clampView(current, box()))
  })
  redrawn.observe(host, { childList: true })

  apply(clampView(rememberedView(code), box()))

  return {
    view: () => current,
    pannable: () => !isFit(current),
    press(event, click) {
      if (isFit(current)) return false
      stopDrag?.()
      const startX = event.clientX
      const startY = event.clientY
      let lastX = startX
      let lastY = startY
      let panning = false
      const move = (e: MouseEvent): void => {
        // The button was let go outside the window, where no `mouseup` reaches the page.
        if (e.buttons === 0) {
          end()
          return
        }
        if (!panning && Math.hypot(e.clientX - startX, e.clientY - startY) < PAN_THRESHOLD) return
        if (!panning) {
          panning = true
          host.setAttribute('data-panning', '')
        }
        apply(panView(current, e.clientX - lastX, e.clientY - lastY, box()))
        lastX = e.clientX
        lastY = e.clientY
      }
      const end = (): void => {
        document.removeEventListener('mousemove', move)
        document.removeEventListener('mouseup', up)
        host.removeAttribute('data-panning')
        stopDrag = null
      }
      const up = (): void => {
        end()
        if (!panning) click()
      }
      document.addEventListener('mousemove', move)
      document.addEventListener('mouseup', up)
      stopDrag = end
      return true
    },
    destroy() {
      stopDrag?.()
      redrawn.disconnect()
      shell.removeEventListener('wheel', onWheel)
      view.dom.removeEventListener('keyup', onKeyUp)
      view.dom.removeEventListener('keydown', onKeyDown)
    },
  }
}
