// @vitest-environment jsdom
// P9.1-T71 follow-up: no minimap for a text that fits its pane (ISC-940, ISC-941). jsdom has no
// layout, so the scroller's height is made up: it may differ with and without the minimap's room.
import { Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowerState, createView } from '@/editor/create'
import { minimap, minimapWidth, refreshMinimap } from '@/editor/minimap'
import { resetSettings } from '@/lib/settings'

describe('a text that fits its pane', () => {
  const views: EditorView[] = []
  const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 120))
  const pane = 400
  /** The scroller's height with the text at its full width, and beside the minimap. */
  let wide = 400
  let narrow = 400
  let paneHeight = pane
  /** What a layout without the minimap’s room does to the page, as a browser would. */
  let atFullWidth = (): void => undefined

  beforeEach(() => {
    resetSettings()
    wide = narrow = paneHeight = pane
    atFullWidth = () => undefined
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 900)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => paneHeight)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      const full = this.style.paddingInlineEnd === ''
      if (full && this.classList.contains('cm-scroller')) atFullWidth()
      return Math.max(paneHeight, full ? wide : narrow)
    })
  })

  afterEach(() => {
    for (const view of views.splice(0)) view.destroy()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    resetSettings()
  })

  const state = (doc = 'one\ntwo'): ReturnType<typeof createFollowerState> =>
    createFollowerState({
      doc: Text.of(doc.split('\n')),
      parser: false,
      extensions: [minimap()],
    })

  async function open(): Promise<EditorView> {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = createView(parent, state())
    views.push(view)
    await wait()
    return view
  }

  const shown = (view: EditorView): boolean => view.dom.querySelector('[data-minimap]') !== null
  const room = (view: EditorView): string => view.scrollDOM.style.paddingInlineEnd

  /** Types, and says how tall the text is from then on. */
  async function type(view: EditorView, height: number): Promise<void> {
    wide = narrow = height
    view.dispatch({ changes: { from: 0, insert: 'x' } })
    await wait()
  }

  /** Counts how often a minimap is put on the page. */
  function arrivals(view: EditorView): () => number {
    let count = 0
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.hasAttribute('data-minimap')) count++
        }
      }
    }).observe(view.dom, { childList: true })
    return () => count
  }

  it('has no minimap, and its text has the room (ISC-940)', async () => {
    const view = await open()
    expect(shown(view)).toBe(false)
    expect(room(view)).toBe('')
    expect(view.scrollDOM.style.scrollbarGutter).toBe('')
    expect(minimapWidth(view)).toBe(0)
  })

  it('gets one when it no longer fits, and loses it when it fits again (ISC-940)', async () => {
    const view = await open()
    await type(view, 900)
    expect(shown(view)).toBe(true)
    expect(room(view)).not.toBe('')
    expect(minimapWidth(view)).toBeGreaterThan(0)
    await type(view, pane)
    expect(shown(view)).toBe(false)
    expect(room(view)).toBe('')
  })

  it('loses it when the pane grows to fit the text (ISC-940)', async () => {
    const view = await open()
    await type(view, 900)
    paneHeight = 1000
    refreshMinimap()
    await wait()
    expect(shown(view)).toBe(false)
  })

  it('settles on a minimap for a text that fits only beside one (ISC-941)', async () => {
    const view = await open()
    const arrived = arrivals(view)
    // A picture is smaller in a narrower column, so the text is shorter beside the minimap.
    wide = 900
    narrow = pane
    for (let i = 0; i < 4; i++) {
      refreshMinimap()
      await wait()
    }
    expect(shown(view)).toBe(true)
    expect(arrived()).toBeLessThanOrEqual(2)
    const so = arrived()
    view.dispatch({ selection: { anchor: 2 } })
    await wait()
    expect(shown(view)).toBe(true)
    expect(arrived()).toBe(so)
    await type(view, pane)
    expect(shown(view)).toBe(false)
  })

  it('stays while a text that fits only beside it is typed in (ISC-941)', async () => {
    const view = await open()
    wide = 900
    narrow = pane
    refreshMinimap()
    await wait()
    expect(shown(view)).toBe(true)
    const arrived = arrivals(view)
    for (let i = 0; i < 5; i++) {
      view.dispatch({ changes: { from: 0, insert: 'x' } })
      await wait()
    }
    expect(shown(view)).toBe(true)
    expect(arrived()).toBe(0)
  })

  it('goes from a text that has come to fit at the full width, though not beside it (ISC-940)', async () => {
    const view = await open()
    await type(view, 900)
    wide = pane
    narrow = pane + 50
    view.dispatch({ changes: { from: 0, insert: 'x' } })
    await wait()
    expect(shown(view)).toBe(false)
    expect(room(view)).toBe('')
  })

  it('leaves the room alone while a long text is typed in', async () => {
    const view = await open()
    await type(view, 2000)
    const styles: string[] = []
    new MutationObserver((records) => {
      for (const record of records) styles.push(record.oldValue ?? '')
    }).observe(view.scrollDOM, { attributeFilter: ['style'], attributeOldValue: true })
    await type(view, 2100)
    expect(styles.every((style) => style.includes('padding-inline-end'))).toBe(true)
  })

  it('leaves the scroll place where it was, down and across, after trying the full width', async () => {
    const view = await open()
    await type(view, 600)
    const place = { scrollTop: 150, scrollLeft: 500 }
    for (const side of ['scrollTop', 'scrollLeft'] as const) {
      Object.defineProperty(view.scrollDOM, side, {
        configurable: true,
        get: () => place[side],
        set: (value: number) => {
          place[side] = value
        },
      })
    }
    // Less to scroll without the room, so the browser pulls both places back.
    let tried = 0
    atFullWidth = () => {
      tried++
      place.scrollTop = Math.min(place.scrollTop, 100)
      place.scrollLeft = Math.min(place.scrollLeft, 400)
    }
    view.dispatch({ changes: { from: 0, insert: 'x' } })
    await wait()
    expect(tried).toBeGreaterThan(0)
    expect(place).toEqual({ scrollTop: 150, scrollLeft: 500 })
  })

  it('comes and goes with a caret that makes the text taller and shorter (ISC-940)', async () => {
    const view = await open()
    for (const [anchor, height] of [
      [1, 900],
      [2, pane],
      [1, 900],
      [2, pane],
    ] as const) {
      wide = narrow = height
      view.dispatch({ selection: { anchor } })
      refreshMinimap()
      await wait()
      expect(shown(view), `caret at ${String(anchor)}`).toBe(height > pane)
    }
  })

  it('has none after a switch from a long text, though it fits only without its room (ISC-940)', async () => {
    const view = await open()
    await type(view, 900)
    wide = pane
    narrow = pane + 50
    view.setState(state('short'))
    await wait()
    expect(shown(view)).toBe(false)
    expect(room(view)).toBe('')
  })

  it('keeps the room over a switch from one long text to another', async () => {
    const view = await open()
    await type(view, 2000)
    const before: string[] = []
    new MutationObserver((records) => {
      for (const record of records) before.push(record.oldValue ?? '')
    }).observe(view.scrollDOM, { attributeFilter: ['style'], attributeOldValue: true })
    view.setState(state('another'))
    await wait()
    expect(shown(view)).toBe(true)
    expect(before.every((style) => style.includes('padding-inline-end'))).toBe(true)
  })
})
