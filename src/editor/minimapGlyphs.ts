/**
 * The two marks the preview minimap draws in the boxes of display math and of diagrams (P9.2-T11), so a
 * box reads as what it is: a sigma for a formula, three linked nodes for a diagram. Each is a list of
 * filled rectangles on a square of `size` pixels, so the minimap paints them with the same `fill` it uses
 * for everything else and they need no canvas drawing of their own.
 */

/** A filled rectangle: its left and top, from the square's, and its width and height. */
export type GlyphRect = readonly [left: number, top: number, width: number, height: number]

/** The thickness of a stroke on a square of `size` pixels. */
const stroke = (size: number): number => Math.max(1, Math.round(size / 9))

/** A capital sigma: a bar on top and below, joined by two strokes that meet at the middle of the right side. */
export function sigmaRects(size: number): readonly GlyphRect[] {
  const t = stroke(size)
  const rects: GlyphRect[] = [
    [0, 0, size, t],
    [0, size - t, size, t],
  ]
  const half = size / 2
  // The strokes run from the left edge at the bars to the point at 0.6 of the width on the middle line.
  const reach = size * 0.6 - t
  for (let row = t; row < size - t; row++) {
    const along = row < half ? (row - t) / (half - t) : (size - t - 1 - row) / (half - t)
    const left = Math.round(Math.max(0, Math.min(1, along)) * reach)
    rects.push([left, row, t + 1, 1])
  }
  return rects
}

/** Three nodes, one above two, joined by lines: a top square over a bar that forks to a square at each side. */
export function flowchartRects(size: number): readonly GlyphRect[] {
  const t = stroke(size)
  const node = Math.max(2, Math.round(size * 0.34))
  const top = Math.round((size - node) / 2)
  const middle = Math.round((size - t) / 2)
  const below = size - node
  const reach = size - node
  const centre = (at: number): number => at + Math.floor((node - t) / 2)
  return [
    [top, 0, node, node],
    [0, below, node, node],
    [reach, below, node, node],
    // The stem under the top node, the bar across, and a drop to each lower node.
    [centre(top), node, t, Math.max(0, middle - node + t)],
    [centre(0), middle, centre(reach) - centre(0) + t, t],
    [centre(0), middle + t, t, Math.max(0, below - middle - t)],
    [centre(reach), middle + t, t, Math.max(0, below - middle - t)],
  ]
}
