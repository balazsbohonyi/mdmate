// P9.2-T11: the marks the preview minimap draws in the boxes of display math and diagrams (ISC-1024).
import { describe, expect, it } from 'vitest'
import { MERMAID_PATH, MERMAID_VIEWBOX, sigmaRects, type GlyphRect } from '@/editor/minimapGlyphs'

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
