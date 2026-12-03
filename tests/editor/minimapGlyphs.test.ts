// P9.2-T11: the marks the preview minimap draws in the boxes of display math and diagrams (ISC-1024).
import { describe, expect, it } from 'vitest'
import { flowchartRects, sigmaRects, type GlyphRect } from '@/editor/minimapGlyphs'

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
      expect(() => draw(flowchartRects(size), size)).not.toThrow()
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

  it('give a flowchart a node on top and one at each lower corner, joined by lines', () => {
    const rows = draw(flowchartRects(18), 18)
    // Top node in the middle, lower nodes in the corners.
    expect(rows[0]?.indexOf('#')).toBeGreaterThan(3)
    expect(rows[0]?.lastIndexOf('#')).toBeLessThan(14)
    expect(rows[17]?.startsWith('#')).toBe(true)
    expect(rows[17]?.endsWith('#')).toBe(true)
    // A line runs across between them, and the nodes are joined to it.
    const across = rows.findIndex((row) => row.indexOf('#') === 2 && row.lastIndexOf('#') === 15)
    expect(across).toBeGreaterThan(5)
    expect(across).toBeLessThan(12)
    expect(rows[8]?.includes('#')).toBe(true)
  })
})
