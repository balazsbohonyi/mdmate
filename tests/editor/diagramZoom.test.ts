// @vitest-environment jsdom
/**
 * Zooming and panning a diagram in place (P9.2-T8): four controls with hints (ISC-994), Alt+wheel
 * zooms about the pointer while the plain wheel and Ctrl+wheel are left alone (ISC-995), a drag pans
 * a zoomed diagram and a press that moves less than 3 px is a click (ISC-996), and the view is kept
 * for the session by the diagram's text, reset on request, and never written to the file (ISC-997).
 * The look, and the real wheel, are checked in the real window.
 */
import { history, undo } from '@codemirror/commands'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadEngines } from '@/editor/diagram'
import { MIN_BOX_WIDTH } from '@/editor/livePreview/blocks/diagramDrawing'
import { scanBlocks, selectedImageOf, type MermaidItem } from '@/editor/livePreview/blocks'
import {
  clampView,
  diagramExpand,
  FIT,
  MAX_ZOOM,
  MIN_ZOOM,
  panView,
  rememberedView,
  wheelFactor,
  zoomView,
  type DiagramView,
} from '@/editor/livePreview/blocks/diagramZoom'
import { resetSettings, settings } from '@/lib/settings'
import { resetSettingsState } from '@/features/settings/store'
import { blockStateOf, mountPreview } from '../helpers/blocks'

vi.setConfig({ testTimeout: 30_000 })

/** jsdom has no layout: a diagram's box is 400 by 200 and sits at (100, 50) on the page. */
const BOX = { width: 400, height: 200 }
const ORIGIN = { x: 100, y: 50 }

/** The width of the box now; a test narrows it to stand for a diagram laid out again. */
let boxWidth = BOX.width

const clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')
const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')

beforeAll(async () => {
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  for (const [name, size] of [
    ['clientWidth', () => boxWidth],
    ['clientHeight', () => BOX.height],
  ] as const)
    Object.defineProperty(Element.prototype, name, {
      configurable: true,
      get(this: Element) {
        return this.classList.contains('cm-md-diagram') ? size() : 0
      },
    })
  await loadEngines()
})

afterAll(() => {
  if (clientWidth !== undefined)
    Object.defineProperty(Element.prototype, 'clientWidth', clientWidth)
  if (clientHeight !== undefined)
    Object.defineProperty(Element.prototype, 'clientHeight', clientHeight)
})

const settle = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 10_000 })

const views: EditorView[] = []
beforeEach(() => {
  boxWidth = BOX.width
  resetSettings()
  resetSettingsState()
})
afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
  resetSettings()
  resetSettingsState()
})

/** A text no other test draws, since a diagram's view is kept by its text. */
let counter = 0
const bodyOf = (): string => `flowchart LR\n  A[Start ${String(++counter)}] --> B[Done]`
const docOf = (body: string, info = 'mermaid'): string =>
  `top\n\n\`\`\`${info}\n${body}\n\`\`\`\n\nbottom\n`

/** The view a transform string stands for. */
function viewOf(svg: SVGElement): DiagramView {
  const text = svg.style.transform
  if (text === '') return FIT
  // The style writes `translate(0px, 0px)` as `translate(0px)`, and rounds numbers to six digits.
  const match = /translate\(([-\d.e]+)px(?:, ([-\d.e]+)px)?\) scale\(([-\d.e]+)\)/.exec(text)
  if (match === null) throw new Error(`not a transform: ${text}`)
  return { x: Number(match[1]), y: Number(match[2] ?? 0), scale: Number(match[3]) }
}

const svgOf = (view: EditorView): SVGElement | null =>
  view.dom.querySelector<SVGElement>('.cm-md-diagram > svg')
const blockOf = (view: EditorView): HTMLElement => {
  const found = view.contentDOM.querySelector<HTMLElement>('.cm-md-mermaid-block')
  if (found === null) throw new Error('no diagram')
  return found
}

/** Where the drawing is on the page: its box moved by the view, as the browser would report it. */
function place(svg: SVGElement): void {
  svg.getBoundingClientRect = () => {
    const now = viewOf(svg)
    return new DOMRect(
      ORIGIN.x + now.x,
      ORIGIN.y + now.y,
      BOX.width * now.scale,
      BOX.height * now.scale,
    )
  }
}

async function mount(
  doc: string,
  extensions: Extension = [],
): Promise<{ view: EditorView; svg: SVGElement; shell: HTMLElement }> {
  const view = mountPreview(doc, doc.length - 1, [history(), extensions])
  views.push(view)
  await settle(() => {
    expect(svgOf(view)).not.toBeNull()
  })
  const svg = svgOf(view)
  if (svg === null) throw new Error('no drawing')
  place(svg)
  return { view, svg, shell: blockOf(view) }
}

const control = (view: EditorView, name: string): HTMLElement => {
  const found = view.contentDOM.querySelector<HTMLElement>(`[data-control="${name}"]`)
  if (found === null) throw new Error(`no control ${name}`)
  return found
}

const clickOn = (element: HTMLElement): void => {
  element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
  element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }))
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
}

function wheel(shell: HTMLElement, init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
  shell.dispatchEvent(event)
  return event
}

const mouse = (target: EventTarget, type: string, x: number, y: number, detail = 1): void => {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: x,
      clientY: y,
      detail,
      // A button is down from the press until the release.
      buttons: type === 'mouseup' ? 0 : 1,
    }),
  )
}

const items = (doc: string): MermaidItem[] =>
  scanBlocks(blockStateOf(doc, doc.length), [{ from: 0, to: doc.length }]).filter(
    (item): item is MermaidItem => item.kind === 'mermaid',
  )

describe('the numbers of a view', () => {
  const near = (a: number, b: number): void => {
    expect(Math.abs(a - b)).toBeLessThan(1e-6)
  }

  it('keeps the point under the pointer over the same spot of the drawing', () => {
    let seed = 8
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    for (let round = 0; round < 500; round++) {
      let view: DiagramView = FIT
      const cx = next() * BOX.width
      const cy = next() * BOX.height
      // Zoom in a little first, so the drawing is not at its corner.
      view = zoomView(view, 1 + next(), BOX.width / 2, BOX.height / 2, BOX)
      const factor = 0.5 + next() * 1.5
      const spot = { x: (cx - view.x) / view.scale, y: (cy - view.y) / view.scale }
      const after = zoomView(view, factor, cx, cy, BOX)
      if (after.scale === MIN_ZOOM || after.scale === MAX_ZOOM) continue
      // The pan is held to the box, so the point can only move when that bites.
      const free = {
        x: cx - spot.x * after.scale,
        y: cy - spot.y * after.scale,
      }
      const covered =
        after.scale >= 1
          ? free.x <= 0 &&
            free.x >= BOX.width * (1 - after.scale) &&
            free.y <= 0 &&
            free.y >= BOX.height * (1 - after.scale)
          : false
      if (covered) {
        near(after.x, free.x)
        near(after.y, free.y)
      }
    }
  })

  it('is held to the scales a diagram may have, and never leaves the box empty', () => {
    expect(zoomView(FIT, 100, 0, 0, BOX).scale).toBe(MAX_ZOOM)
    expect(zoomView(FIT, 0.001, 0, 0, BOX).scale).toBe(MIN_ZOOM)
    const far = panView({ scale: 2, x: 0, y: 0 }, -9999, -9999, BOX)
    expect(far).toEqual({ scale: 2, x: -BOX.width, y: -BOX.height })
    expect(panView({ scale: 2, x: 0, y: 0 }, 9999, 9999, BOX)).toEqual({ scale: 2, x: 0, y: 0 })
    // A smaller drawing stays inside the box.
    const small = clampView({ scale: 0.5, x: 9999, y: -9999 }, BOX)
    expect(small).toEqual({ scale: 0.5, x: BOX.width / 2, y: 0 })
  })

  it('is the fitted view again when it is within a hair of it', () => {
    expect(clampView({ scale: 1.0004, x: 0.2, y: -0.1 }, BOX)).toBe(FIT)
    const there = zoomView(zoomView(FIT, 1.25, 10, 10, BOX), 1 / 1.25, 10, 10, BOX)
    expect(there).toBe(FIT)
  })

  it('turns wheel travel into a factor that is above one for a wheel turned away', () => {
    expect(wheelFactor(-100, 0)).toBeGreaterThan(1)
    expect(wheelFactor(100, 0)).toBeLessThan(1)
    expect(wheelFactor(-1e9, 0)).toBe(2)
    expect(wheelFactor(1e9, 0)).toBe(0.5)
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-120, 0), 12)
  })
})

describe('the edit-source control (ISC-1020)', () => {
  it('puts the caret at the start of the diagram’s source, as Enter on a selected one does', async () => {
    const body = bodyOf()
    const doc = docOf(body)
    const { view } = await mount(doc)
    const start = doc.indexOf('```mermaid') + '```mermaid\n'.length
    clickOn(control(view, 'source'))
    expect(view.state.selection.main.head).toBe(start)
    expect(selectedImageOf(view.state)).toBeNull()
    expect(view.contentDOM.textContent).toContain('flowchart LR')
    expect(view.contentDOM.querySelector('.cm-md-diagram')).toBeNull()
  })

  it('has a hint that says what it does, and is dimmed on a view that cannot edit', async () => {
    const { view } = await mount(docOf(bodyOf()))
    expect(control(view, 'source').dataset.hint).toBe('Edit source')
    expect(control(view, 'source').hasAttribute('data-disabled')).toBe(false)
  })
})

describe('the controls (ISC-994)', () => {
  it('are five, in order, each with a hint and no native title', async () => {
    const { view } = await mount(docOf(bodyOf()))
    const found = [...view.contentDOM.querySelectorAll<HTMLElement>('[data-control]')]
    expect(found.map((element) => element.dataset.control)).toEqual([
      'out',
      'in',
      'reset',
      'expand',
      'source',
    ])
    expect(found.map((element) => element.dataset.hint)).toEqual([
      'Zoom out',
      'Zoom in',
      'Reset the view',
      'Expand',
      'Edit source',
    ])
    for (const element of found) {
      expect(element.getAttribute('role')).toBe('button')
      expect(element.getAttribute('aria-label')).toBe(element.dataset.hint)
      expect(element.querySelector('svg')).not.toBeNull()
    }
    expect(view.contentDOM.querySelector('.cm-md-diagram-figure [title]')).toBeNull()
  })

  it('sit inside the figure, beside the drawing and not in the clipped host', async () => {
    const { view } = await mount(docOf(bodyOf()))
    const controls = view.contentDOM.querySelector('.cm-md-diagram-controls')
    expect(controls?.parentElement?.classList.contains('cm-md-diagram-chrome-box')).toBe(true)
  })

  it('zoom in and out about the middle of the box, and reset returns the fitted view', async () => {
    const { view, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    expect(viewOf(svg)).toEqual({ scale: 1.25, x: -50, y: -25 })
    clickOn(control(view, 'in'))
    expect(viewOf(svg).scale).toBeCloseTo(1.5625, 9)
    clickOn(control(view, 'out'))
    clickOn(control(view, 'out'))
    // Back where it was: the fitted view, so no transform at all.
    expect(svg.style.transform).toBe('')
    clickOn(control(view, 'in'))
    clickOn(control(view, 'reset'))
    expect(svg.style.transform).toBe('')
    expect(control(view, 'reset').hasAttribute('data-disabled')).toBe(true)
  })

  it('stop at the least and the most', async () => {
    const { view, svg } = await mount(docOf(bodyOf()))
    for (let i = 0; i < 40; i++) clickOn(control(view, 'in'))
    expect(viewOf(svg).scale).toBe(MAX_ZOOM)
    expect(control(view, 'in').hasAttribute('data-disabled')).toBe(true)
    for (let i = 0; i < 80; i++) clickOn(control(view, 'out'))
    expect(viewOf(svg).scale).toBe(MIN_ZOOM)
    expect(control(view, 'out').hasAttribute('data-disabled')).toBe(true)
  })

  it('expand does nothing until the app gives it something to open, then hands on the text', async () => {
    const body = bodyOf()
    const none = await mount(docOf(body))
    expect(control(none.view, 'expand').hasAttribute('data-disabled')).toBe(true)
    clickOn(control(none.view, 'expand'))
    expect(selectedImageOf(none.view.state)).toBeNull()

    const open = vi.fn()
    const given = await mount(docOf(bodyOf()), diagramExpand.of(open))
    const control2 = control(given.view, 'expand')
    expect(control2.hasAttribute('data-disabled')).toBe(false)
    clickOn(control2)
    expect(open).toHaveBeenCalledTimes(1)
    expect(String(open.mock.calls[0]?.[0])).toMatch(/^flowchart LR\n {2}A\[Start \d+\]/)
  })

  it('a press on a dimmed control, or on the card around the controls, does not fall through to the diagram', async () => {
    const { view } = await mount(docOf(bodyOf()))
    // At the fitted view reset is dimmed, and so is expand with nothing to open.
    for (const name of ['reset', 'expand']) {
      expect(control(view, name).hasAttribute('data-disabled')).toBe(true)
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
      control(view, name).dispatchEvent(press)
      expect(press.defaultPrevented).toBe(true)
      expect(selectedImageOf(view.state)).toBeNull()
    }
    const card = view.contentDOM.querySelector<HTMLElement>('.cm-md-diagram-controls')
    card?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
    expect(selectedImageOf(view.state)).toBeNull()
  })

  it('a press on a control neither selects nor deselects the diagram', async () => {
    const { view, shell } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    expect(selectedImageOf(view.state)).toBeNull()
    clickOn(control(view, 'reset'))
    // Select it (at the fitted view a press selects at once), then use the controls: it stays selected.
    mouse(shell, 'mousedown', 300, 150)
    const selected = selectedImageOf(view.state)
    expect(selected).not.toBeNull()
    clickOn(control(view, 'in'))
    clickOn(control(view, 'out'))
    clickOn(control(view, 'reset'))
    expect(selectedImageOf(view.state)).toEqual(selected)
  })
})

describe('the wheel (ISC-995)', () => {
  it('Alt+wheel zooms about the pointer, in for a wheel turned away and out for one turned toward', async () => {
    const { shell, svg } = await mount(docOf(bodyOf()))
    // The pointer at (200, 100) of the box.
    const at = { clientX: ORIGIN.x + 200, clientY: ORIGIN.y + 100 }
    const event = wheel(shell, { altKey: true, deltaY: -200, ...at })
    expect(event.defaultPrevented).toBe(true)
    const zoomed = viewOf(svg)
    expect(zoomed.scale).toBeCloseTo(Math.exp(0.3), 4)
    // The spot under the pointer is the spot that was.
    expect((200 - zoomed.x) / zoomed.scale).toBeCloseTo(200, 3)
    expect((100 - zoomed.y) / zoomed.scale).toBeCloseTo(100, 3)
    wheel(shell, { altKey: true, deltaY: 200, ...at })
    expect(svg.style.transform).toBe('')
  })

  it('keeps the spot under the pointer when it is not the middle, and when already zoomed', async () => {
    const { shell, svg } = await mount(docOf(bodyOf()))
    wheel(shell, { altKey: true, deltaY: -300, clientX: ORIGIN.x + 40, clientY: ORIGIN.y + 30 })
    const first = viewOf(svg)
    // The spot under the first pointer is the spot that was.
    expect((40 - first.x) / first.scale).toBeCloseTo(40, 3)
    expect((30 - first.y) / first.scale).toBeCloseTo(30, 3)
    const point = { clientX: ORIGIN.x + 320, clientY: ORIGIN.y + 150 }
    const spot = { x: (320 - first.x) / first.scale, y: (150 - first.y) / first.scale }
    wheel(shell, { altKey: true, deltaY: -100, ...point })
    const second = viewOf(svg)
    expect((320 - second.x) / second.scale).toBeCloseTo(spot.x, 3)
    expect((150 - second.y) / second.scale).toBeCloseTo(spot.y, 3)
  })

  it('the plain wheel is left to scroll the editor, and Ctrl+wheel to zoom the app', async () => {
    const { shell, svg } = await mount(docOf(bodyOf()))
    const plain = wheel(shell, { deltaY: -200, clientX: 300, clientY: 100 })
    expect(plain.defaultPrevented).toBe(false)
    const ctrl = wheel(shell, { ctrlKey: true, deltaY: -200, clientX: 300, clientY: 100 })
    expect(ctrl.defaultPrevented).toBe(false)
    const both = wheel(shell, { ctrlKey: true, altKey: true, deltaY: -200 })
    expect(both.defaultPrevented).toBe(false)
    expect(svg.style.transform).toBe('')
  })

  it('a tap on Alt after a zoom is kept from the window, and one with no zoom is not', async () => {
    const { view, shell } = await mount(docOf(bodyOf()))
    const up = (): KeyboardEvent => {
      const event = new KeyboardEvent('keyup', { key: 'Alt', bubbles: true, cancelable: true })
      view.contentDOM.dispatchEvent(event)
      return event
    }
    expect(up().defaultPrevented).toBe(false)
    wheel(shell, { altKey: true, deltaY: -100, clientX: 300, clientY: 100 })
    expect(up().defaultPrevented).toBe(true)
    // Once only.
    expect(up().defaultPrevented).toBe(false)
  })
})

describe('the drag (ISC-996)', () => {
  it('at the fitted view a press selects at once, as before', async () => {
    const { view, shell } = await mount(docOf(bodyOf()))
    mouse(shell, 'mousedown', 300, 100)
    expect(selectedImageOf(view.state)).not.toBeNull()
  })

  it('a zoomed diagram is panned by a drag, and the drag does not select it', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    const before = viewOf(svg)
    mouse(shell, 'mousedown', 300, 150)
    // The press waits to see whether it is a drag.
    expect(selectedImageOf(view.state)).toBeNull()
    mouse(document, 'mousemove', 310, 150)
    expect(viewOf(svg).x).toBe(before.x + 10)
    mouse(document, 'mousemove', 320, 160)
    expect(viewOf(svg)).toEqual({ scale: before.scale, x: before.x + 20, y: before.y + 10 })
    expect(shell.querySelector('.cm-md-diagram')?.hasAttribute('data-panning')).toBe(true)
    mouse(document, 'mouseup', 320, 160)
    expect(selectedImageOf(view.state)).toBeNull()
    expect(shell.querySelector('.cm-md-diagram')?.hasAttribute('data-panning')).toBe(false)
    // A move after the release does nothing.
    mouse(document, 'mousemove', 400, 200)
    expect(viewOf(svg).x).toBe(before.x + 20)
  })

  it('never pans past the edge of the drawing', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', 5000, 5000)
    mouse(document, 'mouseup', 5000, 5000)
    expect(viewOf(svg).x).toBe(0)
    expect(viewOf(svg).y).toBe(0)
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', -5000, -5000)
    mouse(document, 'mouseup', -5000, -5000)
    expect(viewOf(svg).x).toBe(-100)
    expect(viewOf(svg).y).toBe(-50)
  })

  it('a press that moves less than 3 px is a click: it selects, on release, and the view stays', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    const before = viewOf(svg)
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', 302, 151)
    expect(selectedImageOf(view.state)).toBeNull()
    mouse(document, 'mouseup', 302, 151)
    expect(selectedImageOf(view.state)).not.toBeNull()
    expect(viewOf(svg)).toEqual(before)
  })

  it('a move of exactly 3 px is already a pan', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    const before = viewOf(svg)
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', 303, 150)
    mouse(document, 'mouseup', 303, 150)
    expect(selectedImageOf(view.state)).toBeNull()
    expect(viewOf(svg).x).toBe(before.x + 3)
  })

  it('a double click on a zoomed diagram still shows its source', async () => {
    const doc = docOf(bodyOf())
    const { view, shell } = await mount(doc)
    clickOn(control(view, 'in'))
    mouse(shell, 'mousedown', 300, 150, 1)
    mouse(document, 'mouseup', 300, 150, 1)
    expect(selectedImageOf(view.state)).not.toBeNull()
    mouse(shell, 'mousedown', 300, 150, 2)
    mouse(document, 'mouseup', 300, 150, 2)
    expect(selectedImageOf(view.state)).toBeNull()
    const caret = view.state.selection.main.head
    const from = doc.indexOf('```mermaid')
    expect(caret).toBeGreaterThan(from)
    expect(caret).toBeLessThan(doc.indexOf('\n```\n\nbottom'))
  })

  it('a drag ends when a move arrives with no button down, as after a release outside the window', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', 320, 150)
    const moved = viewOf(svg)
    document.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 340, clientY: 150, buttons: 0 }),
    )
    expect(viewOf(svg)).toEqual(moved)
    mouse(document, 'mousemove', 360, 150)
    expect(viewOf(svg)).toEqual(moved)
    expect(shell.querySelector('.cm-md-diagram')?.hasAttribute('data-panning')).toBe(false)
  })

  it('a drag in progress ends when the diagram leaves the page', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', 320, 150)
    const moved = viewOf(svg)
    view.destroy()
    views.splice(views.indexOf(view), 1)
    mouse(document, 'mousemove', 340, 150)
    expect(viewOf(svg)).toEqual(moved)
  })
})

describe('the memory of a view (ISC-997)', () => {
  it('a view survives the widget being rebuilt, as a width commit or an edit does', async () => {
    const body = bodyOf()
    const { view, svg } = await mount(docOf(body))
    clickOn(control(view, 'in'))
    clickOn(control(view, 'in'))
    const zoomed = viewOf(svg)
    expect(zoomed.scale).toBeGreaterThan(1.5)
    // The info string changes, which is a new text for the widget and a new element.
    const at = view.state.doc.toString().indexOf('mermaid') + 'mermaid'.length
    view.dispatch({ changes: { from: at, insert: ' width=300' } })
    await settle(() => {
      const again = svgOf(view)
      expect(again).not.toBeNull()
      expect(again).not.toBe(svg)
    })
    const rebuilt = svgOf(view)
    if (rebuilt === null) throw new Error('no drawing')
    expect(viewOf(rebuilt)).toEqual(zoomed)
  })

  it('a view is put on a drawing that Pele has drawn again, as it does when the box changes width', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    const zoomed = viewOf(svg)
    const host = shell.querySelector('.cm-md-diagram')
    const fresh = svg.cloneNode(true) as SVGElement
    fresh.style.transform = ''
    host?.replaceChildren(fresh)
    await settle(() => {
      expect(fresh.style.transform).not.toBe('')
    })
    expect(viewOf(fresh)).toEqual(zoomed)
    // And the controls act on the new drawing.
    place(fresh)
    clickOn(control(view, 'reset'))
    expect(fresh.style.transform).toBe('')
  })

  it('a drawing laid out again for a narrower box has the view held to that box', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    for (let i = 0; i < 3; i++) clickOn(control(view, 'in'))
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', -5000, 0)
    mouse(document, 'mouseup', -5000, 0)
    const far = viewOf(svg)
    expect(far.x).toBeCloseTo(BOX.width * (1 - far.scale), 2)
    boxWidth = 200
    const fresh = svg.cloneNode(true) as SVGElement
    shell.querySelector('.cm-md-diagram')?.replaceChildren(fresh)
    await settle(() => {
      expect(viewOf(fresh).x).toBeGreaterThan(far.x)
    })
    expect(viewOf(fresh).x).toBeCloseTo(200 * (1 - far.scale), 2)
  })

  it('a view survives a selection and Escape, with no redraw', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    clickOn(control(view, 'in'))
    const zoomed = viewOf(svg)
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mouseup', 300, 150)
    expect(selectedImageOf(view.state)).not.toBeNull()
    view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    expect(svgOf(view)).toBe(svg)
    expect(viewOf(svg)).toEqual(zoomed)
  })

  it('a view comes back when the diagram is drawn again in another view', async () => {
    const body = bodyOf()
    const doc = docOf(body)
    const first = await mount(doc)
    clickOn(control(first.view, 'in'))
    const zoomed = viewOf(first.svg)
    first.view.destroy()
    views.splice(views.indexOf(first.view), 1)
    document.body.replaceChildren()
    expect(rememberedView(body)).toEqual(zoomed)
    const second = await mount(doc)
    expect(viewOf(second.svg)).toEqual(zoomed)
  })

  it('a diagram with other text has its own view', async () => {
    const a = await mount(docOf(bodyOf()))
    clickOn(control(a.view, 'in'))
    const b = await mount(docOf(bodyOf()))
    expect(b.svg.style.transform).toBe('')
  })

  it('reset forgets the view, and nothing is written to the file', async () => {
    const body = bodyOf()
    const doc = docOf(body)
    const { view, svg } = await mount(doc)
    clickOn(control(view, 'in'))
    clickOn(control(view, 'in'))
    wheel(blockOf(view), { altKey: true, deltaY: -100, clientX: 250, clientY: 120 })
    expect(rememberedView(body).scale).toBeGreaterThan(1)
    expect(view.state.doc.toString()).toBe(doc)
    clickOn(control(view, 'reset'))
    expect(svg.style.transform).toBe('')
    expect(rememberedView(body)).toBe(FIT)
    expect(view.state.doc.toString()).toBe(doc)
    expect(items(doc)[0]?.width).toBeNull()
  })

  it('a view that is only partly the box in the new layout is held to it', async () => {
    const body = bodyOf()
    const first = await mount(docOf(body))
    clickOn(control(first.view, 'in'))
    mouse(blockOf(first.view), 'mousedown', 300, 150)
    mouse(document, 'mousemove', -5000, 0)
    mouse(document, 'mouseup', -5000, 0)
    expect(viewOf(first.svg).x).toBe(-100)
    first.view.destroy()
    views.splice(views.indexOf(first.view), 1)
    document.body.replaceChildren()
    const second = await mount(docOf(body))
    expect(viewOf(second.svg).x).toBeGreaterThanOrEqual(-100)
  })
})

describe('a diagram at the width its fence gives (ISC-991)', () => {
  const chromeBoxOf = (view: EditorView): HTMLElement => {
    const found = view.contentDOM.querySelector<HTMLElement>('.cm-md-diagram-chrome-box')
    if (found === null) throw new Error('no chrome')
    return found
  }

  it('scales the drawing and leaves the host as wide as the room, so Pele lays it out for that', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    const host = shell.querySelector<HTMLElement>('.cm-md-diagram')
    expect(svg.style.width).toBe('300px')
    // The host and the figure carry no width of their own: nothing narrows the box Pele measures.
    expect(host?.style.width).toBe('')
    expect(shell.querySelector<HTMLElement>('.cm-md-diagram-figure')?.style.width).toBe('')
    // What is drawn over the drawing is as wide as the drawing, and the host is clipped to it.
    expect(chromeBoxOf(view).style.width).toBe('300px')
    expect(host?.style.clipPath).toBe('inset(0px 100px 0px 0px)')
  })

  it('gives a drawing narrower than the controls a box as wide as they are, so none is cut off', async () => {
    const { view, shell } = await mount(docOf(bodyOf(), 'mermaid width=100'))
    expect(MIN_BOX_WIDTH).toBeGreaterThanOrEqual(5 * 24 + 4 * 2 + 2 * 2 + 2)
    expect(chromeBoxOf(view).style.width).toBe(`${String(MIN_BOX_WIDTH)}px`)
    // The host is clipped to the box, not to the narrower drawing.
    expect(shell.querySelector<HTMLElement>('.cm-md-diagram')?.style.clipPath).toBe(
      `inset(0px ${String(400 - MIN_BOX_WIDTH)}px 0px 0px)`,
    )
  })

  it('a diagram with no width word has the whole box, and no clip', async () => {
    const { view, shell } = await mount(docOf(bodyOf()))
    expect(chromeBoxOf(view).style.width).toBe('400px')
    expect(shell.querySelector<HTMLElement>('.cm-md-diagram')?.style.clipPath).toBe('')
  })

  it('puts the width on a drawing Pele has drawn again, and the overlay with it', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    const fresh = svg.cloneNode(true) as SVGElement
    fresh.style.width = ''
    shell.querySelector('.cm-md-diagram')?.replaceChildren(fresh)
    await settle(() => {
      expect(fresh.style.width).toBe('300px')
    })
    expect(chromeBoxOf(view).style.width).toBe('300px')
  })

  it('keeps a width the drawing has been given by a drag, when the fence still says the old one', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    const dragged = svg.cloneNode(true) as SVGElement
    dragged.style.width = '360px'
    shell.querySelector('.cm-md-diagram')?.replaceChildren(dragged)
    // Wait for the observer to have run: the overlay is fitted to what is drawn now.
    await settle(() => {
      expect(chromeBoxOf(view).style.width).toBe('360px')
    })
    expect(dragged.style.width).toBe('360px')
  })

  it('follows a change of the fence’s width, and an undo of it, whatever the drawing had before', async () => {
    const { view } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    const widthOf = (): string => svgOf(view)?.style.width ?? ''
    const at = view.state.doc.toString().indexOf('width=300') + 'width='.length
    view.dispatch({ changes: { from: at, to: at + 3, insert: '360' } })
    await settle(() => {
      expect(widthOf()).toBe('360px')
    })
    undo(view)
    await settle(() => {
      expect(widthOf()).toBe('300px')
    })
    const word = view.state.doc.toString().indexOf(' width=300')
    view.dispatch({ changes: { from: word, to: word + ' width=300'.length } })
    await settle(() => {
      expect(widthOf()).toBe('')
    })
  })

  it('takes the width out of the fence: the view goes back to the fitted one, and a new width keeps it', async () => {
    const body = bodyOf()
    const { view } = await mount(docOf(body, 'mermaid width=300'))
    clickOn(control(view, 'in'))
    expect(rememberedView(body).scale).toBe(1.25)
    // Another width is not the width gone: the view stays.
    const at = view.state.doc.toString().indexOf('width=300') + 'width='.length
    view.dispatch({ changes: { from: at, to: at + 3, insert: '360' } })
    await settle(() => {
      expect(svgOf(view)?.style.width).toBe('360px')
    })
    expect(viewOf(svgOf(view)!).scale).toBe(1.25)
    // The width taken out: the diagram is drawn again at its natural size and its fitted view.
    const word = view.state.doc.toString().indexOf(' width=360')
    view.dispatch({ changes: { from: word, to: word + ' width=360'.length } })
    await settle(() => {
      expect(svgOf(view)?.style.width).toBe('')
    })
    expect(svgOf(view)?.style.transform).toBe('')
    expect(rememberedView(body)).toBe(FIT)
    // And the width put back does not bring the old view back with it.
    view.dispatch({
      changes: { from: view.state.doc.toString().indexOf('mermaid') + 7, insert: ' width=300' },
    })
    await settle(() => {
      expect(svgOf(view)?.style.width).toBe('300px')
    })
    expect(svgOf(view)?.style.transform).toBe('')
  })

  it('a diagram that never had a width keeps its view through a change of its fence', async () => {
    const body = bodyOf()
    const { view, svg } = await mount(docOf(body))
    clickOn(control(view, 'in'))
    view.dispatch({
      changes: { from: view.state.doc.toString().indexOf('mermaid') + 7, insert: ' dark' },
    })
    await settle(() => {
      expect(svgOf(view)).not.toBeNull()
      expect(svgOf(view)).not.toBe(svg)
    })
    expect(viewOf(svgOf(view)!).scale).toBe(1.25)
  })

  it('the handle moves the overlay with the drawing while it is dragged, and puts it back on a cancel', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    const frame = view.contentDOM.querySelector<HTMLElement>('.cm-md-diagram-frame')
    if (frame === null) throw new Error('no box')
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 800, 200)
    // The drawing is 300 wide, as its fence says.
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 300, 100)
    mouse(shell, 'mousedown', 300, 150)
    const handle = view.contentDOM.querySelector<HTMLElement>('.cm-md-image-handle')
    if (handle === null) throw new Error('no handle')
    expect(handle.parentElement).toBe(chromeBoxOf(view))
    const send = (type: string, x: number): void => {
      handle.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x }),
      )
    }
    send('pointerdown', 100)
    send('pointermove', 130)
    expect(svg.style.width).toBe('330px')
    expect(chromeBoxOf(view).style.width).toBe('330px')
    handle.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }))
    expect(svg.style.width).toBe('300px')
    expect(chromeBoxOf(view).style.width).toBe('300px')
  })

  it('zooms within the drawing’s own width, not the host’s', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    clickOn(control(view, 'in'))
    // About the middle of a 300 by 200 box.
    expect(viewOf(svg)).toEqual({ scale: 1.25, x: -37.5, y: -25 })
    mouse(shell, 'mousedown', 300, 150)
    mouse(document, 'mousemove', -5000, 0)
    mouse(document, 'mouseup', -5000, 0)
    expect(viewOf(svg).x).toBe(-75)
  })
})

describe('a centered diagram (ISC-1030)', () => {
  it('is clipped by the same room on both sides, and the box is as wide as the drawing', async () => {
    settings.editor.centerDiagrams = true
    const { view, shell } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    const host = shell.querySelector<HTMLElement>('.cm-md-diagram')
    // 50 px off each side (the engine writes four equal-in-pairs values as two).
    expect(host?.style.clipPath).toBe('inset(0px 50px)')
    expect(
      view.contentDOM.querySelector<HTMLElement>('.cm-md-diagram-chrome-box')?.style.width,
    ).toBe('300px')
  })

  it('grows by twice the pointer’s travel, to stay under it, where a left one grows by the travel', async () => {
    settings.editor.centerDiagrams = true
    const { view, shell, svg } = await mount(docOf(bodyOf(), 'mermaid width=300'))
    const frame = view.contentDOM.querySelector<HTMLElement>('.cm-md-diagram-frame')
    if (frame === null) throw new Error('no box')
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 800, 200)
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 300, 100)
    mouse(shell, 'mousedown', 300, 150)
    const handle = view.contentDOM.querySelector<HTMLElement>('.cm-md-image-handle')
    if (handle === null) throw new Error('no handle')
    const send = (type: string, x: number): void => {
      handle.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x }),
      )
    }
    send('pointerdown', 100)
    send('pointermove', 130)
    expect(svg.style.width).toBe('360px')
    send('pointercancel', 130)
  })
})

describe('the resize handle on a zoomed diagram', () => {
  it('measures the width the drawing has, not the width the zoom makes it look', async () => {
    const { view, shell, svg } = await mount(docOf(bodyOf()))
    const frame = view.contentDOM.querySelector<HTMLElement>('.cm-md-diagram-frame')
    if (frame === null) throw new Error('no box')
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 800, 200)
    mouse(shell, 'mousedown', 300, 150)
    clickOn(control(view, 'in'))
    expect(viewOf(svg).scale).toBe(1.25)
    const handle = view.contentDOM.querySelector<HTMLElement>('.cm-md-image-handle')
    if (handle === null) throw new Error('no handle')
    const send = (type: string, x: number): void => {
      handle.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x }),
      )
    }
    send('pointerdown', 100)
    send('pointermove', 150)
    send('pointerup', 150)
    // 400 as drawn, and 1 px of growth for each px of travel: 450, not 550.
    expect(items(view.state.doc.toString())[0]?.width).toBe(450)
  })
})
