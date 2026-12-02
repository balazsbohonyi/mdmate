// @vitest-environment jsdom
// P9.1-T71: the minimap's drawing (ISC-922 to ISC-929). jsdom has no layout and no canvas, so the
// pane is given a width and a height, and the canvas is stood in for by one that keeps what is
// painted. What it looks like is the real window's to show.
import { Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowerState, createView } from '@/editor/create'
import { minimap, minimapWidth, refreshMinimap } from '@/editor/minimap'
import {
  layoutMinimap,
  MINIMAP_COLUMNS,
  MINIMAP_PANE_MIN,
  minimapSize,
  rowRuns,
  type Lines,
  type MinimapView,
} from '@/editor/minimapModel'
import { previewEffect } from '@/editor/previewMode'
import { refreshWordWrap } from '@/editor/wordWrap'
import { resetSettings, settings } from '@/lib/settings'

const linesOf = (count: number, line: (n: number) => string = (n) => `line ${n}`): Text =>
  Text.of(Array.from({ length: count }, (_, at) => line(at + 1)))

const at = (top: number, over: Partial<MinimapView> = {}): MinimapView => ({
  top,
  bottom: top + 40,
  columns: 120,
  wrap: true,
  capacity: 200,
  ...over,
})

describe('the minimap’s size (ISC-924, ISC-927)', () => {
  it('is gone under 400 px and there from 400 px', () => {
    expect(minimapSize(MINIMAP_PANE_MIN - 1, 8, 1)).toBeNull()
    expect(minimapSize(MINIMAP_PANE_MIN, 8, 1)).not.toBeNull()
  })

  it('takes columns in proportion to the pane, up to 120', () => {
    expect(minimapSize(540, 8, 1)).toMatchObject({ columns: 60, unit: 1, width: 64 })
    expect(minimapSize(2000, 8, 1)).toMatchObject({ columns: MINIMAP_COLUMNS, width: 124 })
  })

  it('draws a column on whole device pixels when the display is scaled', () => {
    expect(minimapSize(2000, 8, 2)).toMatchObject({ unit: 2, columns: 120, width: 124 })
    const scaled = minimapSize(2000, 8, 1.25)
    expect(scaled).toMatchObject({ unit: 1, columns: 120 })
    expect(scaled?.width).toBeCloseTo(120 / 1.25 + 4)
  })
})

describe('the rows of the minimap (ISC-925, ISC-926)', () => {
  const long = Text.of(['x'.repeat(1000), 'end'])

  it('gives a long line several rows with word wrap on, each of its own stretch', () => {
    const { rows } = layoutMinimap(long, at(0, { bottom: 2 }))
    expect(rows.map((row) => row.line)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 2])
    expect(rows[1]).toEqual({ line: 1, from: 120, to: 240 })
    expect(rows[8]).toEqual({ line: 1, from: 960, to: 1000 })
  })

  it('gives it one row, cut at the width, with word wrap off', () => {
    const { rows } = layoutMinimap(long, at(0, { bottom: 2, wrap: false }))
    expect(rows).toEqual([
      { line: 1, from: 0, to: 120 },
      { line: 2, from: 1001, to: 1004 },
    ])
  })

  it('shows a file that fits from its first line, wherever the screen is', () => {
    const doc = linesOf(60)
    for (const top of [0, 10, 20]) {
      const layout = layoutMinimap(doc, at(top))
      expect(layout.rows).toHaveLength(60)
      expect(layout.rows[0]?.line).toBe(1)
      expect(layout.shownFrom).toBe(top)
      expect(layout.shownRows).toBe(40)
    }
  })

  it('keeps what is on screen on the canvas from one end of a long file to the other', () => {
    const doc = linesOf(5000)
    for (const top of [0, 1, 37.5, 900, 2480, 4000.25, 4959, 4960]) {
      const layout = layoutMinimap(doc, at(top))
      expect(layout.rows).toHaveLength(200)
      const shown = layout.rows.slice(layout.shownFrom, layout.shownFrom + layout.shownRows)
      expect(shown[0]?.line).toBe(Math.floor(top) + 1)
      expect(shown.at(-1)?.line).toBe(Math.min(5000, Math.ceil(top + 40)))
    }
  })

  it('starts at the first line at the top of the file and ends with the last at its bottom', () => {
    const doc = linesOf(5000)
    expect(layoutMinimap(doc, at(0)).rows[0]?.line).toBe(1)
    expect(layoutMinimap(doc, at(4960)).rows.at(-1)?.line).toBe(5000)
  })

  it('moves down the file as the text is scrolled', () => {
    const doc = linesOf(5000)
    const firsts = Array.from({ length: 100 }, (_, step) => {
      return layoutMinimap(doc, at(step * 50)).rows[0]?.line ?? 0
    })
    expect(firsts).toEqual([...firsts].sort((a, b) => a - b))
    expect(new Set(firsts).size).toBeGreaterThan(90)
  })

  it('keeps a screen on it that starts part of the way down a line of many rows', () => {
    const doc = linesOf(300, () => 'y'.repeat(600))
    const layout = layoutMinimap(doc, at(150.5, { bottom: 153.25 }))
    const first = layout.rows[layout.shownFrom]
    expect(first).toMatchObject({ line: 151 })
    // Half way down a line of five rows: its third row.
    expect(first?.from).toBe(doc.line(151).from + 240)
    expect(layout.shownRows).toBe(3 + 5 + 5 + 2)
  })

  it('fills a canvas smaller than the screen from its top', () => {
    const doc = linesOf(500)
    const layout = layoutMinimap(doc, at(100, { capacity: 10 }))
    expect(layout.rows.map((row) => row.line)).toEqual([
      101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
    ])
    expect(layout).toMatchObject({ shownFrom: 0, shownRows: 10 })
  })
})

describe('what drawing reads of a file (ISC-929)', () => {
  const counted = (doc: Text): { lines: Lines; read: Set<number> } => {
    const read = new Set<number>()
    return {
      read,
      lines: {
        lines: doc.lines,
        line: (n) => {
          read.add(n)
          return doc.line(n)
        },
      },
    }
  }

  it.each([
    ['short lines', linesOf(200_000), 40],
    ['wrapped lines', linesOf(40_000, () => 'z'.repeat(260)), 12],
    ['one line of ten million letters', Text.of(['q'.repeat(10_000_000)]), 1],
  ])('reads no more lines than it has rows: %s', (_name, doc, screen) => {
    for (const share of [0, 0.001, 0.5, 0.999, 1]) {
      const top = share * Math.max(0, doc.lines - screen)
      const { lines, read } = counted(doc)
      const layout = layoutMinimap(lines, at(top, { bottom: Math.min(doc.lines, top + screen) }))
      expect(read.size).toBeLessThanOrEqual(layout.rows.length)
      expect(layout.rows.length).toBeLessThanOrEqual(200)
    }
  })
})

describe('the blocks of a row (ISC-924)', () => {
  it('is one block for each stretch of one color between blanks', () => {
    expect(rowRuns('ab cd', [], 120)).toEqual([
      { column: 0, length: 2, token: null },
      { column: 3, length: 2, token: null },
    ])
    expect(rowRuns('if (x)', [{ from: 0, to: 2, token: 'syntax-keyword' }], 120)).toEqual([
      { column: 0, length: 2, token: 'syntax-keyword' },
      { column: 3, length: 3, token: null },
    ])
    expect(rowRuns('abcd', [{ from: 2, to: 4, token: 'syntax-string' }], 120)).toEqual([
      { column: 0, length: 2, token: null },
      { column: 2, length: 2, token: 'syntax-string' },
    ])
  })

  it('moves a tab to the next stop and cuts at the width', () => {
    expect(rowRuns('a\tb', [], 120)).toEqual([
      { column: 0, length: 1, token: null },
      { column: 4, length: 1, token: null },
    ])
    expect(rowRuns('abcdef', [], 4)).toEqual([{ column: 0, length: 4, token: null }])
    expect(rowRuns('\t\tx', [], 4)).toEqual([])
  })
})

describe('the minimap in the editor', () => {
  interface Block {
    readonly color: string
    readonly x: number
    readonly y: number
    readonly width: number
  }
  let painted: Block[] = []
  let drawings = 0
  let paneWidth = 900
  const views: EditorView[] = []

  const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

  beforeEach(() => {
    resetSettings()
    painted = []
    drawings = 0
    paneWidth = 900
    const context = {
      fillStyle: '',
      clearRect: () => {
        drawings++
        painted = []
      },
      fillRect(x: number, y: number, width: number) {
        painted.push({ color: this.fillStyle, x, y, width })
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    )
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => paneWidth)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 400)
    // Taller than its pane: a text that fits has no minimap (minimapFit.test.ts).
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => 4000)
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
    document.documentElement.removeAttribute('data-theme')
    vi.restoreAllMocks()
    resetSettings()
  })

  async function open(doc: string, parser = true, extensions = [minimap()]): Promise<EditorView> {
    const parent = document.createElement('div')
    document.body.append(parent)
    const state = createFollowerState({
      doc: Text.of(doc.split('\n')),
      parser,
      extensions,
    })
    const view = createView(parent, state)
    views.push(view)
    // These claims are about the minimap of the text: live preview has its own (minimapPreview.test.ts).
    const raw = previewEffect(view.state, false)
    if (raw !== null) view.dispatch({ effects: raw })
    await wait()
    return view
  }

  const box = (view: EditorView): HTMLElement | null =>
    view.dom.querySelector<HTMLElement>('[data-minimap]')
  const colors = (): string[] => [...new Set(painted.map((block) => block.color))].sort()
  const rows = (): number => new Set(painted.map((block) => block.y)).size

  it('lies at the right of the editor and keeps room for itself in the scroller', async () => {
    const view = await open('# Title\n\nbody text')
    expect(box(view)).not.toBeNull()
    expect(box(view)?.parentElement).toBe(view.dom)
    expect(view.scrollDOM.contains(box(view))).toBe(false)
    expect(view.scrollDOM.style.paddingInlineEnd).toContain(box(view)?.style.width ?? '?')
    expect(minimapWidth(view)).toBe(Number.parseFloat(box(view)?.style.width ?? '0'))
    expect(rows()).toBe(2)
  })

  it('is not part of an editor that does not ask for it, as the theme preview', async () => {
    const view = await open('text', true, [])
    expect(box(view)).toBeNull()
    expect(minimapWidth(view)).toBe(0)
  })

  it('goes and comes with the setting in every view at once (ISC-922)', async () => {
    const one = await open('one')
    const two = await open('two', false)
    settings.editor.minimap = false
    refreshMinimap()
    await wait()
    expect([box(one), box(two)]).toEqual([null, null])
    expect(one.scrollDOM.style.paddingInlineEnd).toBe('')
    expect(minimapWidth(one)).toBe(0)
    settings.editor.minimap = true
    refreshMinimap()
    await wait()
    expect(box(one)).not.toBeNull()
    expect(box(two)).not.toBeNull()
  })

  it('is on unless the setting says otherwise (ISC-922)', () => {
    expect(settings.editor.minimap).toBe(true)
  })

  it('is gone in a pane under 400 px and back in a wider one (ISC-927)', async () => {
    const view = await open('text')
    paneWidth = 399
    refreshMinimap()
    await wait()
    expect(box(view)).toBeNull()
    expect(view.scrollDOM.style.paddingInlineEnd).toBe('')
    paneWidth = 400
    refreshMinimap()
    await wait()
    expect(box(view)).not.toBeNull()
  })

  it('colors parsed text by its syntax and the rest in the text color (ISC-924)', async () => {
    await open('# Title\n\nbody text')
    expect(colors().join()).toContain('--syntax-heading')
    expect(colors().join()).toContain('--foreground')
    painted = []
    await open('# Title\n\nbody text', false)
    expect(colors()).toHaveLength(1)
    expect(colors()[0]).toContain('--foreground')
  })

  it('draws again when the theme on the page changes (ISC-924)', async () => {
    await open('text')
    const before = drawings
    document.documentElement.dataset.theme = 'sepia'
    await wait()
    expect(drawings).toBeGreaterThan(before)
  })

  it('draws again after typing and after word wrap changes (ISC-925)', async () => {
    const view = await open('w'.repeat(500))
    expect(rows()).toBeGreaterThan(1)
    settings.editor.wordWrap = false
    refreshWordWrap()
    await wait()
    expect(rows()).toBe(1)
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nmore' } })
    await wait()
    expect(rows()).toBe(2)
  })

  it('leaves the keyboard and the caret alone when it is pressed', async () => {
    const view = await open('some text')
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    box(view)?.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
  })
})
