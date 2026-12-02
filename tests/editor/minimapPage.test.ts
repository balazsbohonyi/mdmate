// P9.1-T76: the rules of the preview minimap that need no page (ISC-946, ISC-947, ISC-949,
// ISC-954, ISC-955): where the minimap's window and shade are, how a line wraps into rows, where a
// mark lands in them, and the columns of a table.
import { describe, expect, it } from 'vitest'
import {
  draggedPlace,
  fitted,
  flowLine,
  marksIn,
  pageTop,
  pressedPlace,
  runsOf,
  shadeOf,
  tableShares,
  type Part,
} from '@/editor/minimapPage'

/** A page 20,000 px tall on a screen of 600, drawn an eighth as large on a canvas 600 px tall. */
const screen = (above: number): { above: number; height: number; total: number } => ({
  above,
  height: 600,
  total: 20_000,
})
const SCALE = 0.125
const CANVAS = 600

describe('the window of the preview minimap (ISC-926, ISC-946, ISC-955)', () => {
  it('shows a page that fits from its top, wherever the screen is', () => {
    const short = { above: 900, height: 600, total: 3000 }
    expect(pageTop(short, SCALE, CANVAS)).toBe(0)
    expect(shadeOf(short, SCALE, 0)).toEqual({ top: 112.5, height: 75 })
  })

  it('moves down a long page with the screen, from its start to its end', () => {
    expect(pageTop(screen(0), SCALE, CANVAS)).toBe(0)
    // 4800 px of page fill the canvas; at the end it ends with the page.
    expect(pageTop(screen(19_400), SCALE, CANVAS)).toBe(15_200)
    expect(pageTop(screen(30_000), SCALE, CANVAS)).toBe(15_200)
    for (const above of [0, 1, 700, 9000, 15_000, 19_400]) {
      const shade = shadeOf(screen(above), SCALE, pageTop(screen(above), SCALE, CANVAS))
      expect(shade.top).toBeGreaterThanOrEqual(0)
      expect(shade.top + shade.height).toBeLessThanOrEqual(CANVAS)
    }
  })

  it('finds the height of the page that is pressed, within the page', () => {
    const top = pageTop(screen(9000), SCALE, CANVAS)
    expect(pressedPlace(screen(9000), SCALE, top, 100)).toBe(top + 800)
    expect(pressedPlace(screen(0), SCALE, 0, -5)).toBe(0)
    expect(pressedPlace(screen(0), SCALE, 16_000, 599)).toBe(20_000)
  })

  it('takes the screen to where the shade is dragged, and draws the shade there', () => {
    expect(draggedPlace(screen(0), SCALE, CANVAS, -20)).toBe(0)
    expect(draggedPlace(screen(0), SCALE, CANVAS, CANVAS)).toBe('end')
    for (const top of [1, 50, 200, 400, 520]) {
      const above = draggedPlace(screen(0), SCALE, CANVAS, top)
      if (above === 'end') throw new Error('not the end')
      const moved = screen(above)
      expect(shadeOf(moved, SCALE, pageTop(moved, SCALE, CANVAS)).top).toBeCloseTo(top)
    }
  })

  it('drags the shade one to one over a page that fits the minimap', () => {
    const short = { above: 0, height: 600, total: 3000 }
    expect(draggedPlace(short, SCALE, CANVAS, 100)).toBe(800)
    expect(draggedPlace(short, SCALE, CANVAS, 300)).toBe('end')
  })

  it('stays at the top of a page that does not scroll', () => {
    expect(draggedPlace({ above: 0, height: 600, total: 400 }, SCALE, CANVAS, 40)).toBe(0)
  })
})

const words = (text: string, from = 0, token: string | null = null): Part => ({
  from,
  to: from + text.length,
  text,
  token,
})

describe('a line of the page in rows (ISC-946, ISC-947, ISC-954)', () => {
  const texts = (parts: Part[], columns: number, wrap = true): string[] => {
    const flow = flowLine(parts, columns, wrap)
    return flow.rows.map((row) => flow.shown.slice(row.from, row.to))
  }

  it('breaks after a blank, as the page does', () => {
    expect(texts([words('one two three four')], 9)).toEqual(['one two ', 'three ', 'four'])
  })

  it('cuts a word longer than the column', () => {
    expect(texts([words('abcdefghij')], 4)).toEqual(['abcd', 'efgh', 'ij'])
  })

  it('is one row, cut at the width, with word wrap off', () => {
    expect(texts([words('one two three four')], 9, false)).toEqual(['one two t'])
  })

  it('holds only the parts it is given, so hidden syntax takes no room', () => {
    // `**bold** text` with its marks hidden.
    expect(texts([words('bold', 2), words(' text', 8)], 40)).toEqual(['bold text'])
  })

  it('moves a tab to the next stop', () => {
    expect(texts([words('a\tb')], 40)).toEqual(['a   b'])
  })

  it('keeps a box whole, on a row of its own where it does not fit', () => {
    const box: Part = { from: 3, to: 9, box: { columns: 6, height: 50, id: 'x' } }
    const flow = flowLine([words('ab '), box, words(' cd', 9)], 8, true)
    expect(flow.rows).toHaveLength(3)
    expect(flow.boxes).toEqual([{ row: 1, column: 0, columns: 6, height: 50, id: 'x' }])
    // The row with the box is as tall as it; the others are a line.
    expect(flow.rows.map((row) => row.box)).toEqual([0, 50, 0])
  })

  it('keeps a box that runs past the width in its one row with word wrap off', () => {
    const box: Part = { from: 3, to: 9, box: { columns: 6, height: 50, id: 'z' } }
    expect(flowLine([words('ab '), box], 8, false).boxes).toMatchObject([{ row: 0, column: 3 }])
  })

  it('cuts a box wider than the column to the column', () => {
    const box: Part = { from: 0, to: 4, box: { columns: 30, height: 40, id: 'y' } }
    expect(flowLine([box], 10, true).boxes[0]).toMatchObject({ columns: 10 })
  })

  it('colours a row in stretches of one token between blanks', () => {
    const flow = flowLine([words('if ', 0, 'k'), words('(x)', 3)], 40, true)
    expect(runsOf(flow, 0)).toEqual([
      { column: 0, length: 2, token: 'k' },
      { column: 3, length: 3, token: null },
    ])
  })

  it('puts a mark on the columns of its words, over the rows it spans', () => {
    // `see **the word** here`, its marks hidden: positions 0..4, 6..14, 16..21.
    const flow = flowLine([words('see ', 0), words('the word', 6), words(' here', 16)], 8, true)
    expect(marksIn(flow, 6, 14, 21)).toEqual([
      { row: 0, column: 4, length: 4 },
      { row: 1, column: 0, length: 4 },
    ])
  })

  it('marks the line break one column past the text', () => {
    const flow = flowLine([words('ab')], 8, true)
    expect(marksIn(flow, 1, 3, 2)).toEqual([
      { row: 0, column: 1, length: 1 },
      { row: 0, column: 2, length: 1 },
    ])
  })

  it('says which row holds a mark that lies in hidden text only', () => {
    const flow = flowLine([words('one two ', 0), words('link', 9)], 8, true)
    // Positions 13 to 20 are a hidden address after the link’s text.
    expect(marksIn(flow, 13, 20, 20)).toEqual([{ row: 1, column: 4, length: 0 }])
  })

  it('marks across a tab', () => {
    const flow = flowLine([words('a\tbc')], 40, true)
    expect(marksIn(flow, 1, 3, 4)).toEqual([{ row: 0, column: 1, length: 4 }])
  })
})

describe('a table in the preview minimap (ISC-949)', () => {
  it('gives a narrow table the width of its text and not the whole column', () => {
    expect(tableShares([4, 2], 100)).toEqual([6, 4])
  })

  it('shares a column too narrow for it by the length of the text', () => {
    const shares = tableShares([100, 20], 64)
    expect(shares.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(64)
    expect(shares[0]).toBeGreaterThan(shares[1] ?? 0)
    expect(shares[1]).toBeGreaterThanOrEqual(1)
  })
})

describe('a picture in the preview minimap (ISC-950)', () => {
  it('keeps its proportions inside the room it has', () => {
    expect(fitted(1200, 600, 900, 1000)).toEqual({ width: 900, height: 450 })
    expect(fitted(1200, 600, 900, 160)).toEqual({ width: 320, height: 160 })
    expect(fitted(100, 50, 900, 1000)).toEqual({ width: 100, height: 50 })
  })
})
