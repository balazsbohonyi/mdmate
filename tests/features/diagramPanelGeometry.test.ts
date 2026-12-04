/**
 * Where the preview panel is, how it moves and resizes, and how a diagram is placed in it
 * (P9.2-T9: ISC-1000 and ISC-1001, the numbers behind them). Plain functions; the mounted panel and
 * the real window are checked elsewhere.
 */
import { describe, expect, it } from 'vitest'
import {
  clampRect,
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  EDGE_GAP,
  firstPlace,
  isRect,
  MIN_HEIGHT,
  MIN_WIDTH,
  moveRect,
  resizeRect,
  type PanelRect,
} from '@/features/diagramPanel/geometry'
import {
  clampPlacement,
  fitPlacement,
  isFitted,
  panPlacement,
  zoomPlacement,
} from '@/features/diagramPanel/placement'

const WIN = { left: 0, top: 0, right: 1200, bottom: 800 }
/** The window under a 40 px title bar, for the tests of a window that has one. */
const BELOW_TITLE = { left: 0, top: 40, right: 1200, bottom: 780 }
const inside = (rect: PanelRect, win = WIN): boolean =>
  rect.x >= win.left &&
  rect.y >= win.top &&
  rect.x + rect.width <= win.right &&
  rect.y + rect.height <= win.bottom

describe('where the panel is', () => {
  const rect: PanelRect = { x: 300, y: 200, width: 400, height: 300 }

  it('has its first place at the bottom right of the pane, at its default size', () => {
    const pane = { left: 280, top: 40, right: 1180, bottom: 760 }
    const first = firstPlace(pane, WIN)
    expect(first).toEqual({
      x: pane.right - EDGE_GAP - DEFAULT_WIDTH,
      y: pane.bottom - EDGE_GAP - DEFAULT_HEIGHT,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
    })
  })

  it('is smaller than the default in a small pane, never below the minimum, and always inside', () => {
    const small = firstPlace({ left: 0, top: 0, right: 250, bottom: 180 }, WIN)
    expect(small.width).toBe(MIN_WIDTH)
    expect(small.height).toBe(MIN_HEIGHT)
    expect(inside(small)).toBe(true)
    // A window smaller than the minimum gets the window.
    const tiny = clampRect(rect, { left: 0, top: 0, right: 200, bottom: 100 })
    expect(tiny).toEqual({ x: 0, y: 0, width: 200, height: 100 })
  })

  it('moves with the pointer and stops at every edge of the window', () => {
    expect(moveRect(rect, 50, -20, WIN)).toEqual({ ...rect, x: 350, y: 180 })
    expect(moveRect(rect, 5000, 5000, WIN)).toEqual({ ...rect, x: 800, y: 500 })
    expect(moveRect(rect, -5000, -5000, WIN)).toEqual({ ...rect, x: 0, y: 0 })
  })

  it('is pulled back inside by a smaller window, and by a place that was saved for a larger one', () => {
    const saved: PanelRect = { x: 1500, y: 900, width: 600, height: 500 }
    const back = clampRect(saved, WIN)
    expect(inside(back)).toBe(true)
    expect(back).toEqual({ x: 600, y: 300, width: 600, height: 500 })
    const narrow = clampRect(back, { left: 0, top: 0, right: 500, bottom: 400 })
    expect(narrow).toEqual({ x: 0, y: 0, width: 500, height: 400 })
  })

  it('resizes from each side and corner, holding the opposite one still', () => {
    expect(resizeRect(rect, 'e', 100, 0, WIN)).toEqual({ ...rect, width: 500 })
    expect(resizeRect(rect, 's', 0, 100, WIN)).toEqual({ ...rect, height: 400 })
    expect(resizeRect(rect, 'w', -100, 0, WIN)).toEqual({ ...rect, x: 200, width: 500 })
    expect(resizeRect(rect, 'n', 0, -100, WIN)).toEqual({ ...rect, y: 100, height: 400 })
    expect(resizeRect(rect, 'se', 50, 50, WIN)).toEqual({ ...rect, width: 450, height: 350 })
    expect(resizeRect(rect, 'nw', -50, -50, WIN)).toEqual({
      x: 250,
      y: 150,
      width: 450,
      height: 350,
    })
    expect(resizeRect(rect, 'ne', 50, -50, WIN)).toEqual({
      ...rect,
      y: 150,
      width: 450,
      height: 350,
    })
    expect(resizeRect(rect, 'sw', -50, 50, WIN)).toEqual({
      ...rect,
      x: 250,
      width: 450,
      height: 350,
    })
  })

  it('cannot be made smaller than the minimum or pulled out of the window', () => {
    const squeezed = resizeRect(rect, 'se', -5000, -5000, WIN)
    expect(squeezed).toEqual({ ...rect, width: MIN_WIDTH, height: MIN_HEIGHT })
    const squeezedW = resizeRect(rect, 'w', 5000, 0, WIN)
    expect(squeezedW.width).toBe(MIN_WIDTH)
    expect(squeezedW.x + squeezedW.width).toBe(rect.x + rect.width)
    const grown = resizeRect(rect, 'se', 5000, 5000, WIN)
    expect(inside(grown)).toBe(true)
    expect(grown).toEqual({ ...rect, width: WIN.right - rect.x, height: WIN.bottom - rect.y })
    const grownNW = resizeRect(rect, 'nw', -5000, -5000, WIN)
    expect(grownNW).toEqual({
      x: 0,
      y: 0,
      width: rect.x + rect.width,
      height: rect.y + rect.height,
    })
  })

  it('keeps the panel under the title bar and over the status bar when the bounds say so', () => {
    expect(moveRect(rect, -5000, -5000, BELOW_TITLE)).toEqual({ ...rect, x: 0, y: 40 })
    expect(moveRect(rect, 5000, 5000, BELOW_TITLE)).toEqual({ ...rect, x: 800, y: 480 })
    const grown = resizeRect(rect, 'nw', -5000, -5000, BELOW_TITLE)
    expect(grown).toEqual({ x: 0, y: 40, width: rect.x + rect.width, height: 460 })
    const place = firstPlace({ left: 280, top: 40, right: 1180, bottom: 800 }, BELOW_TITLE)
    expect(inside(place, BELOW_TITLE)).toBe(true)
  })

  it('reads a saved place only when it is four finite numbers', () => {
    expect(isRect(rect)).toBe(true)
    expect(isRect({ x: 1, y: 2, width: 3 })).toBe(false)
    expect(isRect({ x: 1, y: 2, width: 3, height: Number.NaN })).toBe(false)
    expect(isRect({ x: '1', y: 2, width: 3, height: 4 })).toBe(false)
    expect(isRect(null)).toBe(false)
    expect(isRect('x')).toBe(false)
  })
})

describe('where the diagram is in the panel (ISC-1001)', () => {
  const viewport = { width: 400, height: 300 }
  const content = { width: 400, height: 200 }
  const fit = fitPlacement(viewport, content)

  it('fits at its natural size, centred, and never larger than that', () => {
    expect(fit).toEqual({ scale: 1, x: 0, y: 50 })
    const small = fitPlacement(viewport, { width: 400, height: 100 })
    expect(small.scale).toBe(1)
  })

  it('fits larger than the natural size only when told how much larger is allowed (ISC-1054)', () => {
    const room = { width: 1200, height: 900 }
    expect(fitPlacement(room, content).scale).toBe(1)
    expect(fitPlacement(room, content, 3)).toEqual({ scale: 3, x: 0, y: 150 })
    // The room is the limit when it is smaller than that: the width of 800 gives 2.
    expect(fitPlacement({ width: 800, height: 900 }, content, 3).scale).toBe(2)
    // And a diagram bigger than the room is scaled down as before.
    expect(fitPlacement(viewport, { width: 400, height: 600 }, 3).scale).toBe(0.5)
  })

  it('fits a diagram taller than the panel by scaling it down to be seen whole', () => {
    const tall = fitPlacement(viewport, { width: 400, height: 600 })
    expect(tall.scale).toBe(0.5)
    expect(tall.x).toBe(100)
    expect(tall.y).toBe(0)
  })

  it('zooms about the pointer: the point under it stays over the same spot of the drawing', () => {
    const at = { x: 250, y: 120 }
    const zoomed = zoomPlacement(fit, 2, at.x, at.y, viewport, content, fit)
    expect(zoomed.scale).toBe(2)
    const spot = (view: { scale: number; x: number; y: number }): { x: number; y: number } => ({
      x: (at.x - view.x) / view.scale,
      y: (at.y - view.y) / view.scale,
    })
    expect(spot(zoomed).x).toBeCloseTo(spot(fit).x, 6)
    expect(spot(zoomed).y).toBeCloseTo(spot(fit).y, 6)
  })

  it('keeps within a quarter and eight times the fitted size', () => {
    expect(zoomPlacement(fit, 1000, 0, 0, viewport, content, fit).scale).toBe(8)
    expect(zoomPlacement(fit, 0.0001, 0, 0, viewport, content, fit).scale).toBe(0.25)
  })

  it('pans a zoomed drawing, and never leaves the panel empty or the drawing out of it', () => {
    const zoomed = zoomPlacement(fit, 2, 200, 150, viewport, content, fit)
    const moved = panPlacement(zoomed, -30, -10, viewport, content, fit)
    expect(moved.x).toBe(zoomed.x - 30)
    const far = panPlacement(zoomed, -99999, -99999, viewport, content, fit)
    expect(far.x).toBe(viewport.width - content.width * 2)
    expect(far.y).toBe(viewport.height - content.height * 2)
    const away = panPlacement(zoomed, 99999, 99999, viewport, content, fit)
    expect(away).toEqual({ scale: 2, x: 0, y: 0 })
  })

  it('keeps a drawing smaller than the panel inside it, and calls the fitted placement fitted', () => {
    const smaller = zoomPlacement(fit, 0.5, 200, 150, viewport, content, fit)
    expect(smaller.scale).toBe(0.5)
    const placed = clampPlacement({ scale: 0.5, x: 9999, y: -9999 }, viewport, content, fit)
    expect(placed.x).toBe(viewport.width - content.width * 0.5)
    expect(placed.y).toBe(0)
    expect(isFitted(fit, fit)).toBe(true)
    expect(isFitted({ ...fit, scale: 1.01 }, fit)).toBe(false)
    expect(isFitted({ ...fit, x: fit.x + 0.2 }, fit)).toBe(true)
  })
})
