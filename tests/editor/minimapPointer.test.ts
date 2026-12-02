// @vitest-environment jsdom
// P9.1-T72: the minimap's shade, a press, a drag and the wheel (ISC-930 to ISC-934). jsdom has no
// layout and no canvas, so the pane is given a size; the editor's own height estimates stand in
// for heights. That the shade stays under a real pointer is the real window's to show.
import { Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowerState, createView } from '@/editor/create'
import { minimap } from '@/editor/minimap'
import { layoutMinimap, positionForShade, type MinimapView } from '@/editor/minimapModel'
import { resetSettings } from '@/lib/settings'

const linesOf = (count: number): Text =>
  Text.of(Array.from({ length: count }, (_, at) => `line ${String(at + 1)}`))

const screen = (top: number): MinimapView => ({
  top,
  bottom: top + 40,
  columns: 120,
  wrap: true,
  capacity: 200,
})

describe('where a dragged shade puts the text (ISC-932)', () => {
  const long = linesOf(5000)

  it('goes from the first line to the end as the shade goes down the minimap', () => {
    const view = screen(0)
    const layout = layoutMinimap(long, view)
    expect(positionForShade(long, view, layout, 0)).toBe(0)
    expect(positionForShade(long, view, layout, 80)).toBeCloseTo((80 / 160) * 4960)
    expect(positionForShade(long, view, layout, 160)).toBe('end')
    expect(positionForShade(long, view, layout, -30)).toBe(0)
    expect(positionForShade(long, view, layout, 500)).toBe('end')
  })

  it('draws the shade back where it was dragged to', () => {
    for (let row = 1; row < 160; row += 7) {
      const view = screen(1000)
      const position = positionForShade(long, view, layoutMinimap(long, view), row)
      if (position === 'end') throw new Error('not the end')
      expect(Math.abs(layoutMinimap(long, screen(position)).shownFrom - row)).toBeLessThanOrEqual(1)
    }
  })

  it('takes the row under the shade as the top line in a file that fits the minimap', () => {
    const doc = linesOf(120)
    const view = screen(0)
    const layout = layoutMinimap(doc, view)
    expect(positionForShade(doc, view, layout, 0)).toBe(0)
    expect(positionForShade(doc, view, layout, 30)).toBe(30)
    expect(positionForShade(doc, view, layout, 80)).toBe('end')
  })

  it('goes part of the way down a line of several rows', () => {
    const doc = Text.of(Array.from({ length: 30 }, () => 'z'.repeat(480)))
    const view: MinimapView = { top: 0, bottom: 5, columns: 120, wrap: true, capacity: 200 }
    const layout = layoutMinimap(doc, view)
    expect(positionForShade(doc, view, layout, 6)).toBe(1.5)
  })

  it('stays at the top of a file that does not scroll', () => {
    const doc = linesOf(10)
    const view: MinimapView = { top: 0, bottom: 10, columns: 120, wrap: true, capacity: 200 }
    expect(positionForShade(doc, view, layoutMinimap(doc, view), 50)).toBe(0)
  })
})

describe('the pointer on the minimap', () => {
  const views: EditorView[] = []
  const jumps: { from: number; y: string }[] = []
  const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

  beforeEach(() => {
    resetSettings()
    jumps.length = 0
    // jsdom has no text rectangles, which CodeMirror asks for when it measures a focused editor.
    if (!('getClientRects' in Range.prototype)) {
      Object.assign(Range.prototype, { getClientRects: () => [] })
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 900)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 400)
    // Taller than its pane: a text that fits has no minimap (minimapFit.test.ts).
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => 4000)
  })

  afterEach(() => {
    for (const view of views.splice(0)) view.destroy()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    resetSettings()
  })

  async function open(lines = 2000): Promise<EditorView> {
    const parent = document.createElement('div')
    document.body.append(parent)
    const spy = EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          const target = effect.value as { range?: { from: number }; y?: string } | null
          if (target?.range !== undefined && target.y !== undefined) {
            jumps.push({ from: target.range.from, y: target.y })
          }
        }
      }
    })
    const view = createView(
      parent,
      createFollowerState({ doc: linesOf(lines), parser: false, extensions: [minimap(), spy] }),
    )
    views.push(view)
    await wait()
    return view
  }

  const box = (view: EditorView): HTMLElement => {
    const found = view.dom.querySelector<HTMLElement>('[data-minimap]')
    if (found === null) throw new Error('no minimap')
    return found
  }
  const shade = (view: EditorView): HTMLElement => {
    const found = box(view).querySelector<HTMLElement>('[data-minimap-shade]')
    if (found === null) throw new Error('no shade')
    return found
  }
  const shown = (view: EditorView): boolean =>
    box(view).hasAttribute('data-over') || box(view).hasAttribute('data-dragging')
  const top = (view: EditorView): number => Number.parseFloat(shade(view).style.top)
  const height = (view: EditorView): number => Number.parseFloat(shade(view).style.height)

  function pointer(view: EditorView, type: string, y = 0, button = 0): MouseEvent {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientY: y,
      button,
      buttons: type === 'pointerup' ? 0 : 1,
    })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    box(view).dispatchEvent(event)
    return event
  }

  it('shades the part on screen only while the pointer is over it or dragging (ISC-930)', async () => {
    const view = await open()
    expect(top(view)).toBe(0)
    expect(height(view)).toBeGreaterThan(0)
    expect(shown(view)).toBe(false)
    pointer(view, 'pointerenter')
    expect(shown(view)).toBe(true)
    pointer(view, 'pointerleave')
    expect(shown(view)).toBe(false)

    pointer(view, 'pointerenter')
    pointer(view, 'pointerdown', 1)
    pointer(view, 'pointerleave')
    expect(shown(view)).toBe(true)
    pointer(view, 'pointerup', 90)
    expect(shown(view)).toBe(false)
  })

  it('shades the part on screen while the wheel scrolls the text, and a moment after (ISC-930)', async () => {
    const view = await open()
    const box = view.dom.querySelector<HTMLElement>('[data-minimap]')
    const turn = (deltaY: number, more: WheelEventInit = {}): void => {
      view.contentDOM.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY, ...more }))
    }
    vi.useFakeTimers()
    try {
      expect(box?.hasAttribute('data-scrolling')).toBe(false)
      turn(120)
      expect(box?.hasAttribute('data-scrolling')).toBe(true)
      vi.advanceTimersByTime(500)
      turn(-120)
      vi.advanceTimersByTime(500)
      // Still there: the time runs from the last turn of the wheel.
      expect(box?.hasAttribute('data-scrolling')).toBe(true)
      vi.advanceTimersByTime(1000)
      expect(box?.hasAttribute('data-scrolling')).toBe(false)
      // Zooming and a sideways turn move nothing the shade shows.
      turn(120, { ctrlKey: true })
      turn(0, { deltaX: 120 })
      expect(box?.hasAttribute('data-scrolling')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('brings a pressed line outside the shade to the middle (ISC-931)', async () => {
    const view = await open()
    const y = top(view) + height(view) + 100
    pointer(view, 'pointerdown', y)
    // Rows are 2 px at scale 1, and this file's lines take one row each.
    const line = view.state.doc.line(Math.floor(y / 2) + 1)
    expect(jumps).toEqual([{ from: line.from, y: 'center' }])
    expect(box(view).hasAttribute('data-dragging')).toBe(false)
  })

  it('ignores a press with another button', async () => {
    const view = await open()
    pointer(view, 'pointerdown', 200, 2)
    expect(jumps).toEqual([])
    expect(box(view).hasAttribute('data-dragging')).toBe(false)
  })

  it('scrolls the text as the shade is dragged, with no jump (ISC-932)', async () => {
    const view = await open()
    pointer(view, 'pointerdown', 2)
    expect(box(view).hasAttribute('data-dragging')).toBe(true)
    const seen: number[] = []
    for (const y of [40, 90, 150, 100]) {
      pointer(view, 'pointermove', y)
      seen.push(view.scrollDOM.scrollTop)
      await wait()
    }
    expect(seen[0]).toBeGreaterThan(0)
    expect(seen[1]).toBeGreaterThan(seen[0] ?? 0)
    expect(seen[2]).toBeGreaterThan(seen[1] ?? 0)
    expect(seen[3]).toBeLessThan(seen[2] ?? 0)
    expect(jumps).toEqual([])
    pointer(view, 'pointerup', 100)
    const left = view.scrollDOM.scrollTop
    pointer(view, 'pointermove', 300)
    expect(view.scrollDOM.scrollTop).toBe(left)
  })

  it('stops a drag whose button was let go elsewhere', async () => {
    const view = await open()
    pointer(view, 'pointerdown', 2)
    pointer(view, 'lostpointercapture')
    expect(box(view).hasAttribute('data-dragging')).toBe(false)
    pointer(view, 'pointermove', 200)
    expect(view.scrollDOM.scrollTop).toBe(0)
  })

  it('scrolls the text with the wheel, and leaves Ctrl with the wheel to zoom (ISC-933)', async () => {
    const view = await open()
    const wheel = (init: WheelEventInit): void => {
      box(view).dispatchEvent(new WheelEvent('wheel', { bubbles: true, ...init }))
    }
    wheel({ deltaY: 120 })
    expect(view.scrollDOM.scrollTop).toBe(120)
    wheel({ deltaY: -20 })
    expect(view.scrollDOM.scrollTop).toBe(100)
    wheel({ deltaY: 120, ctrlKey: true })
    expect(view.scrollDOM.scrollTop).toBe(100)
  })

  it('moves no caret and takes no focus (ISC-934)', async () => {
    const view = await open()
    view.focus()
    view.dispatch({ selection: { anchor: 3, head: 20 } })
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    box(view).dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    pointer(view, 'pointerdown', 300)
    pointer(view, 'pointerup', 300)
    pointer(view, 'pointerdown', top(view) + 1)
    pointer(view, 'pointermove', 60)
    pointer(view, 'pointerup', 60)
    box(view).dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 50 }))
    await wait()
    expect([view.state.selection.main.anchor, view.state.selection.main.head]).toEqual([3, 20])
    expect(document.activeElement).toBe(view.contentDOM)
  })
})
