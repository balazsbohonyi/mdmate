/**
 * Where the preview panel is and how big, as plain numbers in the window's pixels (P9.2-T9). Every
 * function returns a rectangle that lies inside the bounds it is given and is at least `MIN_WIDTH` by
 * `MIN_HEIGHT` (less only when the bounds themselves are smaller), so a drag, a resize or a smaller
 * window can never leave the panel out of reach. The bounds are the window under its title bar and over
 * its status bar, so the panel cannot cover the window's own buttons.
 */

export interface PanelRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The area the panel may be in. */
export interface Bounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** The area the panel's first place is the bottom right of: an editor pane's box. */
export type PanelArea = Bounds

/** The smallest the panel is made, in px. */
export const MIN_WIDTH = 240
export const MIN_HEIGHT = 160
/** The size the panel opens at the first time, and the gap it keeps from the corner of its first place. */
export const DEFAULT_WIDTH = 380
export const DEFAULT_HEIGHT = 280
export const EDGE_GAP = 16

/** The side or corner of the panel a resize holds. */
export type PanelEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const between = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), Math.max(low, high))

/** `rect` made at least as big as the minimum, no bigger than the bounds, and inside them. */
export function clampRect(rect: PanelRect, bounds: Bounds): PanelRect {
  const width = Math.min(bounds.right - bounds.left, Math.max(MIN_WIDTH, rect.width))
  const height = Math.min(bounds.bottom - bounds.top, Math.max(MIN_HEIGHT, rect.height))
  return {
    x: between(rect.x, bounds.left, bounds.right - width),
    y: between(rect.y, bounds.top, bounds.bottom - height),
    width,
    height,
  }
}

/** The first place: the bottom right of `area`, the default size, inside the bounds. */
export function firstPlace(area: PanelArea, bounds: Bounds): PanelRect {
  const width = Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, area.right - area.left - 2 * EDGE_GAP))
  const height = Math.min(
    DEFAULT_HEIGHT,
    Math.max(MIN_HEIGHT, area.bottom - area.top - 2 * EDGE_GAP),
  )
  return clampRect(
    { x: area.right - EDGE_GAP - width, y: area.bottom - EDGE_GAP - height, width, height },
    bounds,
  )
}

/** `start` moved by (`dx`, `dy`), kept inside the bounds. */
export function moveRect(start: PanelRect, dx: number, dy: number, bounds: Bounds): PanelRect {
  return clampRect({ ...start, x: start.x + dx, y: start.y + dy }, bounds)
}

/**
 * `start` with the side or corner `edge` pulled by (`dx`, `dy`): the opposite side stays where it is,
 * and the pulled one stops at the bounds and at the minimum size.
 */
export function resizeRect(
  start: PanelRect,
  edge: PanelEdge,
  dx: number,
  dy: number,
  bounds: Bounds,
): PanelRect {
  const minWidth = Math.min(MIN_WIDTH, bounds.right - bounds.left)
  const minHeight = Math.min(MIN_HEIGHT, bounds.bottom - bounds.top)
  let left = start.x
  let top = start.y
  let right = start.x + start.width
  let bottom = start.y + start.height
  if (edge.includes('w')) left = between(left + dx, bounds.left, right - minWidth)
  if (edge.includes('e')) right = between(right + dx, left + minWidth, bounds.right)
  if (edge.includes('n')) top = between(top + dy, bounds.top, bottom - minHeight)
  if (edge.includes('s')) bottom = between(bottom + dy, top + minHeight, bounds.bottom)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** Whether a value read from a file is a rectangle of finite numbers. */
export function isRect(value: unknown): value is PanelRect {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return ['x', 'y', 'width', 'height'].every(
    (key) => typeof record[key] === 'number' && Number.isFinite(record[key]),
  )
}
