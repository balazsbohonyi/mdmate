/**
 * The two marks the preview minimap draws in the top right corner of the boxes of display math and of
 * diagrams (P9.2-T11, T13), so a box reads as what it is: a sigma for a formula, the Mermaid logo for a
 * diagram. The sigma is a list of filled rectangles on a square of `size` pixels, painted with the same
 * `fill` the minimap uses for everything else; the logo is a path, which the minimap fills as a shape.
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

/** The side of the square the logo's path is drawn on. */
export const MERMAID_VIEWBOX = 24

/**
 * The Mermaid logo, the mermaid's tail and head as one shape, from the Simple Icons set
 * (https://simpleicons.org, icon "Mermaid", path data under CC0 1.0; the logo itself is the Mermaid
 * project's mark and its trademark rights are not waived). Drawn on a `MERMAID_VIEWBOX` square.
 */
export const MERMAID_PATH =
  'M23.99 2.115A12.223 12.223 0 0 0 12 10.149 12.223 12.223 0 0 0 .01 2.115a12.23 12.23 0 0 0 5.32 10.604 6.562 6.562 0 0 1 2.845 5.423v3.754h7.65v-3.754a6.561 6.561 0 0 1 2.844-5.423 12.223 12.223 0 0 0 5.32-10.604Z'
