// P9.2-T11: the marks the preview minimap draws in the boxes of display math and diagrams (ISC-1024).
import { describe, expect, it } from 'vitest'
import {
  htmlRects,
  MERMAID_PATH,
  MERMAID_VIEWBOX,
  pictureRects,
  sigmaRects,
  type GlyphRect,
} from '@/editor/minimapGlyphs'

/** The squares of the grid that `rects` fill, as rows of text. */
function draw(rects: readonly GlyphRect[], size: number): string[] {
  const grid = Array.from({ length: size }, () => Array.from({ length: size }, () => '.'))
  for (const [left, top, width, height] of rects)
    for (let y = top; y < top + height; y++)
      for (let x = left; x < left + width; x++) {
        const row = grid[y]
        if (row === undefined || x < 0 || x >= size)
          throw new Error(`outside: ${String(x)},${String(y)}`)
        row[x] = '#'
      }
  return grid.map((row) => row.join(''))
}

describe('the minimap marks', () => {
  for (const size of [8, 12, 18, 24, 36]) {
    it(`stay inside a square of ${String(size)} px`, () => {
      expect(() => draw(sigmaRects(size), size)).not.toThrow()
    })
  }

  it('give a sigma a bar across the top and the bottom and a stroke that reaches the middle', () => {
    const rows = draw(sigmaRects(18), 18)
    expect(rows[0]).toBe('#'.repeat(18))
    expect(rows[17]).toBe('#'.repeat(18))
    // The strokes meet in the middle of the right side, further right than where they leave the bars.
    const reach = (row: string): number => row.lastIndexOf('#')
    const middle = Math.max(reach(rows[8] ?? ''), reach(rows[9] ?? ''))
    expect(middle).toBeGreaterThan(reach(rows[3] ?? ''))
    expect(middle).toBeGreaterThan(reach(rows[14] ?? ''))
    expect(middle).toBeGreaterThanOrEqual(8)
  })

  it('give the Mermaid logo as one closed path on a 24 unit square (ISC-1034)', () => {
    expect(MERMAID_VIEWBOX).toBe(24)
    expect(MERMAID_PATH.startsWith('M')).toBe(true)
    expect(MERMAID_PATH.endsWith('Z')).toBe(true)
    // The path is made of drawing commands and numbers only, and has more than a few of them.
    const numbers = (MERMAID_PATH.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    expect(numbers.length).toBeGreaterThan(10)
    expect(MERMAID_PATH).not.toMatch(/[^MmAaLlHhVvCcSsQqTtZz0-9.,\s-]/)
  })
})

describe('the picture and HTML marks (polish after the owner review)', () => {
  for (const size of [8, 10, 13, 18, 26]) {
    it(`stay inside a square of ${String(size)} px`, () => {
      expect(() => draw(pictureRects(size), size)).not.toThrow()
      expect(() => draw(htmlRects(size), size)).not.toThrow()
    })
  }

  it('give a picture a frame on all four sides, a hill and a sun', () => {
    const rows = draw(pictureRects(18), 18)
    expect(rows[0]).toBe('#'.repeat(18))
    expect(rows[17]).toBe('#'.repeat(18))
    for (const row of rows) {
      expect(row.startsWith('#')).toBe(true)
      expect(row.endsWith('#')).toBe(true)
    }
    // The hill widens toward the bottom and the sun is in the upper right quarter.
    const inner = (row: string): number => (row.slice(1, -1).match(/#/g) ?? []).length
    expect(inner(rows[15] ?? '')).toBeGreaterThan(inner(rows[10] ?? ''))
    const sun = rows.slice(1, 8).some((row) => row.slice(10, -1).includes('#'))
    expect(sun).toBe(true)
  })

  it('give HTML two brackets and a slash between them, on every row', () => {
    const rows = draw(htmlRects(18), 18)
    for (const row of rows) expect((row.match(/#/g) ?? []).length).toBeGreaterThanOrEqual(3)
    // The tip of the opening bracket is at the left edge and its arms are further right at the ends.
    const first = (row: string): number => row.indexOf('#')
    expect(first(rows[8] ?? '')).toBe(0)
    expect(first(rows[0] ?? '')).toBeGreaterThan(0)
    // The closing bracket's tip is at the right edge.
    expect((rows[8] ?? '').lastIndexOf('#')).toBe(17)
  })
})
