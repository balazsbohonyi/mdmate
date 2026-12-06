// @vitest-environment jsdom
// P9.1-T73: find matches, folder search hits and the selection on the minimap (ISC-935, ISC-936).
// jsdom has no layout and no canvas, so the pane is given a width and a height, and the canvas is
// stood in for by one that keeps what is painted.
import { SearchQuery, setSearchQuery } from '@codemirror/search'
import { Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowerState, createView } from '@/editor/create'
import { setSearchHits } from '@/editor/matchTicks'
import { minimap, refreshMinimap } from '@/editor/minimap'
import { markRuns } from '@/editor/minimapModel'
import { resetSettings, settings } from '@/lib/settings'

describe('the columns of a marked stretch', () => {
  it('are those of its letters, with a tab as wide as it is drawn', () => {
    expect(markRuns('abcdef', [{ from: 1, to: 4 }], 120)).toEqual([{ column: 1, length: 3 }])
    expect(markRuns('\tab', [{ from: 1, to: 3 }], 120)).toEqual([{ column: 4, length: 2 }])
    expect(markRuns('a\tb', [{ from: 0, to: 2 }], 120)).toEqual([{ column: 0, length: 4 }])
  })

  it('take one column for the line break, so an empty line shows', () => {
    expect(markRuns('ab', [{ from: 1, to: 3 }], 120)).toEqual([{ column: 1, length: 2 }])
    expect(markRuns('', [{ from: 0, to: 1 }], 120)).toEqual([{ column: 0, length: 1 }])
  })

  it('are cut at the width, and none are left of a stretch past it', () => {
    expect(markRuns('abcdef', [{ from: 2, to: 6 }], 4)).toEqual([{ column: 2, length: 2 }])
    expect(markRuns('abcdef', [{ from: 4, to: 6 }], 4)).toEqual([])
    expect(markRuns('abc', [{ from: 3, to: 3 }], 120)).toEqual([])
  })
})

describe('the marks on the minimap', () => {
  interface Block {
    readonly color: string
    readonly alpha: number
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  let painted: Block[] = []
  let drawings = 0
  let across = 0
  const views: EditorView[] = []

  const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

  beforeEach(() => {
    resetSettings()
    painted = []
    drawings = 0
    const context = {
      fillStyle: '',
      globalAlpha: 1,
      canvas: null,
      clearRect: (_x: number, _y: number, width: number) => {
        drawings++
        across = width
        painted = []
      },
      fillRect(x: number, y: number, width: number, height: number) {
        painted.push({ color: this.fillStyle, alpha: this.globalAlpha, x, y, width, height })
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    )
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 900)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 400)
    // Taller than its pane: a text that fits has no minimap (minimapFit.test.ts).
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => 4000)
    if (!('getClientRects' in Range.prototype)) {
      Object.assign(Range.prototype, { getClientRects: () => [] })
    }
    // jsdom resolves no custom property: a token's color is given back as its name.
    const computed = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const named = (element as HTMLElement).style.color
      const real = computed(element, pseudo)
      return element.parentElement?.hasAttribute('data-minimap') === true
        ? ({ color: named } as CSSStyleDeclaration)
        : real
    })
  })

  afterEach(() => {
    for (const view of views.splice(0)) view.destroy()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    resetSettings()
  })

  async function open(doc: string): Promise<EditorView> {
    const parent = document.createElement('div')
    document.body.append(parent)
    const state = createFollowerState({
      doc: Text.of(doc.split('\n')),
      parser: false,
      extensions: [minimap()],
    })
    const view = createView(parent, state)
    views.push(view)
    await wait()
    return view
  }

  const find = async (view: EditorView, search: string): Promise<void> => {
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search, literal: true })) })
    await wait()
  }

  /** A row is 2 canvas pixels tall at the scale of the test. */
  const marks = (token: string, solid = true): { row: number; x: number; width: number }[] =>
    painted
      .filter((block) => block.color === `var(--${token})` && (block.alpha === 1) === solid)
      .map((block) => ({ row: block.y / 2, x: block.x, width: block.width }))
      .sort((a, b) => a.row - b.row || a.x - b.x)

  const FOUND = 'find-match-active'
  const text = 'one foo two\nnothing\n\tfoo and foo\nlast'

  it('marks each find match on its row and column, and its whole row faintly (ISC-935)', async () => {
    const view = await open(text)
    expect(marks(FOUND)).toEqual([])
    await find(view, 'foo')
    expect(marks(FOUND)).toEqual([
      { row: 0, x: 4, width: 3 },
      { row: 2, x: 4, width: 3 },
      { row: 2, x: 12, width: 3 },
    ])
    expect(marks(FOUND, false)).toEqual([
      { row: 0, x: 0, width: across },
      { row: 2, x: 0, width: across },
    ])
  })

  it('paints the text of a source tab below full strength, and a match at full strength (P9.2-T38, ISC-1149)', async () => {
    const view = await open(text)
    await find(view, 'foo')
    const letters = painted.filter((block) => block.color === 'var(--foreground)')
    expect(letters.length).toBeGreaterThan(0)
    for (const block of letters) {
      expect(block.alpha).toBeLessThan(1)
      expect(block.alpha).toBeGreaterThan(0.3)
    }
    expect(marks(FOUND)).toHaveLength(3)
  })

  it('draws a match over the text, the height of its row (ISC-935)', async () => {
    const view = await open(text)
    await find(view, 'foo')
    const match = painted.findLastIndex((block) => block.color === `var(--${FOUND})`)
    const letters = painted.findLastIndex((block) => block.color === 'var(--foreground)')
    expect(match).toBeGreaterThan(letters)
    expect(painted[match]?.height).toBe(2)
  })

  it('takes the marks off with the query (ISC-935)', async () => {
    const view = await open(text)
    await find(view, 'foo')
    expect(marks(FOUND)).toHaveLength(3)
    await find(view, '')
    expect(marks(FOUND)).toEqual([])
    expect(marks(FOUND, false)).toEqual([])
  })

  it('keeps a mark on its match as the text above it changes (ISC-935)', async () => {
    const view = await open(text)
    await find(view, 'foo')
    view.dispatch({ changes: { from: 0, insert: 'new line\n' } })
    // At once, from the search that is done, and again once the new text is searched.
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
    expect(marks(FOUND).map((mark) => mark.row)).toEqual([1, 3, 3])
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(marks(FOUND).map((mark) => mark.row)).toEqual([1, 3, 3])
  })

  it('marks the folder search hits, and takes them off with the search (ISC-935)', async () => {
    const view = await open(text)
    const last = view.state.doc.line(4)
    view.dispatch({
      // The folder search gives its hits in no set order.
      effects: setSearchHits.of([
        { from: last.from, to: last.from + 4 },
        { from: 0, to: 3 },
      ]),
    })
    await wait()
    expect(marks(FOUND)).toEqual([
      { row: 0, x: 0, width: 3 },
      { row: 3, x: 0, width: 4 },
    ])
    view.dispatch({ effects: setSearchHits.of([]) })
    await wait()
    expect(marks(FOUND)).toEqual([])
  })

  it('marks a match on the later rows of a wrapped line (ISC-935)', async () => {
    const view = await open(`${'a '.repeat(100)}foo`)
    await find(view, 'foo')
    // The first row holds as many letters as the minimap is wide.
    expect(marks(FOUND)).toEqual([{ row: 1, x: 200 - across, width: 3 }])
  })

  it('marks the row of a match past the width, with wrap off (ISC-935)', async () => {
    settings.editor.wordWrap = false
    const view = await open(`short\n${'a '.repeat(100)}foo`)
    await find(view, 'foo')
    expect(marks(FOUND)).toEqual([])
    expect(marks(FOUND, false)).toEqual([{ row: 1, x: 0, width: across }])
  })

  it('marks a selection within a line (ISC-936)', async () => {
    const view = await open(text)
    view.dispatch({ selection: { anchor: 4, head: 7 } })
    await wait()
    expect(marks('selection')).toEqual([{ row: 0, x: 4, width: 3 }])
    expect(marks('selection', false)).toEqual([{ row: 0, x: 0, width: across }])
    expect(marks(FOUND)).toEqual([])
  })

  it('marks a selection across lines, with the breaks it takes (ISC-936)', async () => {
    const view = await open('first line\n\nthird\nfourth')
    view.dispatch({ selection: { anchor: 6, head: view.state.doc.line(3).from + 2 } })
    await wait()
    expect(marks('selection')).toEqual([
      { row: 0, x: 6, width: 5 },
      { row: 1, x: 0, width: 1 },
      { row: 2, x: 0, width: 2 },
    ])
  })

  it('draws the selection behind the text (ISC-936)', async () => {
    const view = await open(text)
    view.dispatch({ selection: { anchor: 0, head: 7 } })
    await wait()
    const mark = painted.findLastIndex((block) => block.color === 'var(--selection)')
    const letters = painted.findIndex((block) => block.color === 'var(--foreground)')
    expect(mark).toBeGreaterThanOrEqual(0)
    expect(mark).toBeLessThan(letters)
  })

  it('draws again for a selection and not for a caret that only moves (ISC-936)', async () => {
    const view = await open(text)
    let before = drawings
    view.dispatch({ selection: { anchor: 5 } })
    await wait()
    expect(drawings).toBe(before)
    view.dispatch({ selection: { anchor: 5, head: 9 } })
    await wait()
    expect(drawings).toBeGreaterThan(before)
    before = drawings
    view.dispatch({ selection: { anchor: 9 } })
    await wait()
    expect(drawings).toBeGreaterThan(before)
    expect(marks('selection')).toEqual([])
  })

  it('takes the matches up again when the minimap is turned back on (ISC-935)', async () => {
    const view = await open(text)
    await find(view, 'foo')
    settings.editor.minimap = false
    refreshMinimap()
    await wait()
    expect(view.dom.querySelector('[data-minimap]')).toBeNull()
    painted = []
    settings.editor.minimap = true
    refreshMinimap()
    // A drawing, the search taken up again, and a drawing with it: more than one wait on a busy
    // machine.
    await vi.waitFor(() => {
      expect(marks(FOUND).map((mark) => mark.row)).toEqual([0, 2, 2])
    })
  })
})
