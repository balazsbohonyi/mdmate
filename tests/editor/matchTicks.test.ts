// @vitest-environment jsdom
/**
 * The ticks along the scrollbar (P7-T6, ISC-309 and ISC-310): where the find query matches and where
 * the folder search found hits. The pixel positions are checked in the real window; here, the
 * places, the mapping through edits, the rows the ticks fall in, and the strip a view draws.
 */
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_FIND, findEffect, findSupport } from '@/editor/find'
import {
  TICK_STEP,
  matchTicks,
  rowsHolding,
  searchHitsOf,
  setSearchHits,
} from '@/editor/matchTicks'

const text = (lines: number): string =>
  Array.from({ length: lines }, (_, i) => `line ${String(i)} needle`).join('\n')

/** A hit of 6 letters starting at `from`. */
const r = (from: number): { from: number; to: number } => ({ from, to: from + 6 })
const starts = (state: EditorState): number[] => searchHitsOf(state).map((hit) => hit.from)

describe('the places the folder search found', () => {
  const make = (): EditorState =>
    EditorState.create({ doc: 'one needle two\nthree needle', extensions: [matchTicks()] })

  it('are set by an effect, and an empty list takes them away', () => {
    const state = make()
    expect(starts(state)).toEqual([])
    const set = state.update({ effects: setSearchHits.of([r(4), r(21)]) }).state
    expect(starts(set)).toEqual([4, 21])
    expect(starts(set.update({ effects: setSearchHits.of([]) }).state)).toEqual([])
  })

  it('are marked in the text, every one of them, and the marks move and go with the places', () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: make() })
    view.dispatch({ effects: setSearchHits.of([r(4), r(21)]) })
    expect([...parent.querySelectorAll('.cm-md-hit')].map((e) => e.textContent)).toEqual([
      'needle',
      'needle',
    ])
    view.dispatch({ changes: { from: 0, insert: 'XX' } })
    expect([...parent.querySelectorAll('.cm-md-hit')].map((e) => e.textContent)).toEqual([
      'needle',
      'needle',
    ])
    view.dispatch({ effects: setSearchHits.of([]) })
    expect(parent.querySelector('.cm-md-hit')).toBeNull()
    view.destroy()
    parent.remove()
  })

  it('move with the text when it is edited', () => {
    const set = make().update({ effects: setSearchHits.of([r(4), r(21)]) }).state
    const edited = set.update({ changes: { from: 0, insert: 'XX' } }).state
    expect(starts(edited)).toEqual([6, 23])
    const cut = set.update({ changes: { from: 0, to: 3 } }).state
    expect(starts(cut)).toEqual([1, 18])
  })
})

describe('the rows the ticks fall in', () => {
  it('marks a row that holds a place, once however many it holds', () => {
    // Four rows, starting at these positions; the last runs to the end.
    expect(rowsHolding([0, 10, 20, 30], [[1, 2, 3, 25, 99]])).toEqual([0, 2, 3])
    expect(rowsHolding([0, 10, 20, 30], [[10], [29]])).toEqual([1, 2])
  })

  it('marks no row that holds no position, and none for no places', () => {
    expect(rowsHolding([0, 10, 10, Infinity], [[10]])).toEqual([2])
    expect(rowsHolding([0, 10], [[]])).toEqual([])
    expect(TICK_STEP).toBe(3)
  })
})

describe('the strip a view draws', () => {
  let view: EditorView | undefined
  afterEach(() => {
    view?.destroy()
    view = undefined
    document.body.replaceChildren()
  })

  const frame = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

  function mount(doc: string): EditorView {
    const parent = document.createElement('div')
    document.body.append(parent)
    view = new EditorView({
      parent,
      state: EditorState.create({ doc, extensions: [findSupport(), matchTicks()] }),
    })
    // jsdom has no layout, so the scroller is given the size a real one would have.
    Object.defineProperty(view.scrollDOM, 'scrollHeight', { value: 3000, configurable: true })
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 600, configurable: true })
    Object.defineProperty(view.scrollDOM, 'offsetWidth', { value: 610, configurable: true })
    Object.defineProperty(view.scrollDOM, 'clientWidth', { value: 600, configurable: true })
    return view
  }

  const strip = (): HTMLElement | null => document.querySelector('[data-scroll-ticks]')
  const boxes = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.cm-md-tick')]

  it('draws nothing until there is something to point at', async () => {
    mount(text(50))
    await frame()
    expect(strip()).toBeNull()
  })

  it('draws a tick row for the folder search places, inside the scroller frame and before the scroller', async () => {
    const v = mount(text(50))
    v.dispatch({ effects: setSearchHits.of([r(0), r(text(50).length - 1)]) })
    await frame()
    expect(strip()).not.toBeNull()
    expect(strip()?.nextElementSibling).toBe(v.scrollDOM)
    expect(strip()?.getAttribute('aria-hidden')).toBe('true')
    expect(boxes().length).toBe(2)
    expect(boxes()[0]?.style.top).toBe('0px')
    v.dispatch({ effects: setSearchHits.of([]) })
    await frame()
    expect(strip()).toBeNull()
  })

  it('draws the find query matches along the file, and removes them with the query', async () => {
    const v = mount(text(50))
    v.dispatch({ effects: findEffect({ ...EMPTY_FIND, search: 'needle' }) })
    await frame()
    expect(boxes().length).toBeGreaterThan(5)
    v.dispatch({ effects: findEffect(EMPTY_FIND) })
    await frame()
    expect(strip()).toBeNull()
  })

  /** A long document, the scroller as tall as CodeMirror thinks its text is. */
  function long(lines: number): EditorView {
    const v = mount(text(lines))
    Object.defineProperty(v.scrollDOM, 'scrollHeight', {
      get: () => v.contentHeight,
      configurable: true,
    })
    return v
  }

  /** Rows of a 600 px track. */
  const ROWS = 600 / TICK_STEP
  const rowsDrawn = (): number[] => boxes().map((box) => parseInt(box.style.top, 10) / TICK_STEP)
  const until = (done: () => boolean): Promise<void> =>
    vi.waitFor(() => expect(done()).toBe(true), { timeout: 10_000, interval: 20 })

  it('covers the whole file when it holds far more than 10,000 matches (ISC-901)', async () => {
    const v = long(30_000)
    v.dispatch({ effects: findEffect({ ...EMPTY_FIND, search: 'needle' }) })
    await until(() => rowsDrawn().length === ROWS)
    expect(rowsDrawn().at(-1)).toBe(ROWS - 1)
  }, 20_000)

  it('asks the editor for no more positions than the track has rows (ISC-907)', async () => {
    const v = long(5000)
    v.dispatch({ effects: findEffect({ ...EMPTY_FIND, search: 'needle' }) })
    await until(() => rowsDrawn().length === ROWS)
    await frame()
    const asked = [
      vi.spyOn(v, 'lineBlockAt'),
      vi.spyOn(v, 'lineBlockAtHeight'),
      vi.spyOn(v, 'coordsAtPos'),
    ]
    const calls = (): number => asked.reduce((sum, spy) => sum + spy.mock.calls.length, 0)
    // One hit more asks for one drawing of the marks.
    v.dispatch({ effects: setSearchHits.of([r(0)]) })
    await until(() => calls() > 0)
    await frame()
    expect(calls()).toBeLessThanOrEqual(ROWS)
    vi.restoreAllMocks()
  }, 20_000)

  it('moves the ticks with the text at once, before the text is searched again', async () => {
    const v = mount([...Array.from({ length: 20 }, () => 'x'), 'needle'].join('\n'))
    Object.defineProperty(v.scrollDOM, 'scrollHeight', {
      get: () => v.contentHeight,
      configurable: true,
    })
    v.dispatch({ effects: findEffect({ ...EMPTY_FIND, search: 'needle' }) })
    await until(() => boxes().length === 1)
    const before = rowsDrawn()[0] ?? 0
    // As many lines again above it, and the tick is lower in the file than it was.
    v.dispatch({ changes: { from: 0, to: 0, insert: 'x\n'.repeat(200) } })
    v.dispatch({ changes: { from: v.state.doc.length, insert: '\n' + 'x\n'.repeat(2) } })
    await frame()
    expect(boxes()).toHaveLength(1)
    expect(rowsDrawn()[0]).toBeGreaterThan(before)
  })

  it('leaves no strip behind when the view is destroyed with a measure still waiting', async () => {
    const v = mount(text(50))
    v.dispatch({ effects: setSearchHits.of([r(10)]) })
    v.destroy()
    view = undefined
    await frame()
    expect(strip()).toBeNull()
  })
})
