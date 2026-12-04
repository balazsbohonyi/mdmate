/**
 * Where the drawing lies in the panel's viewport, and how it zooms and pans (P9.2-T9). The drawing is a
 * layer of `content` size, scaled by `scale` and moved by (`x`, `y`) in the viewport's pixels, from its
 * top-left corner. Its fitted placement is the natural size, not scaled up (D19) unless the maximized panel allows it, and scaled down only
 * as far as a diagram taller than the viewport needs to be seen whole; it sits in the middle. The limits
 * and the wheel's strength are those of the diagram in the page (`diagramZoom.ts`).
 */
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, wheelFactor } from '@/editor/livePreview/blocks/diagramZoom'

export { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, wheelFactor }

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Placement {
  readonly scale: number
  readonly x: number
  readonly y: number
}

/**
 * The largest size that shows the whole drawing, in the middle of the viewport, but no larger than `largest`
 * times its natural size: 1 (the default) never scales it up, and the maximized panel passes more, so a
 * small diagram fills the room it was given.
 */
export function fitPlacement(viewport: Size, content: Size, largest = 1): Placement {
  const scale = Math.min(largest, viewport.width / content.width, viewport.height / content.height)
  return {
    scale,
    x: (viewport.width - content.width * scale) / 2,
    y: (viewport.height - content.height * scale) / 2,
  }
}

/** `at` kept where the viewport is never left empty: a larger drawing covers it, a smaller one stays inside. */
function place(at: number, viewport: number, drawn: number): number {
  const room = viewport - drawn
  return Math.min(Math.max(at, Math.min(0, room)), Math.max(0, room))
}

/** `placement` with its scale inside the limits and the drawing held to the viewport. */
export function clampPlacement(
  placement: Placement,
  viewport: Size,
  content: Size,
  fit: Placement,
): Placement {
  const scale = Math.min(fit.scale * MAX_ZOOM, Math.max(fit.scale * MIN_ZOOM, placement.scale))
  return {
    scale,
    x: place(placement.x, viewport.width, content.width * scale),
    y: place(placement.y, viewport.height, content.height * scale),
  }
}

/** Whether `placement` is the fitted one, within a hair. */
export function isFitted(placement: Placement, fit: Placement): boolean {
  return (
    Math.abs(placement.scale - fit.scale) < 1e-3 &&
    Math.abs(placement.x - fit.x) < 0.5 &&
    Math.abs(placement.y - fit.y) < 0.5
  )
}

/** Scales by `factor`, keeping the viewport point (`cx`, `cy`) over the same spot of the drawing. */
export function zoomPlacement(
  placement: Placement,
  factor: number,
  cx: number,
  cy: number,
  viewport: Size,
  content: Size,
  fit: Placement,
): Placement {
  const scale = Math.min(
    fit.scale * MAX_ZOOM,
    Math.max(fit.scale * MIN_ZOOM, placement.scale * factor),
  )
  const ratio = scale / placement.scale
  return clampPlacement(
    { scale, x: cx - (cx - placement.x) * ratio, y: cy - (cy - placement.y) * ratio },
    viewport,
    content,
    fit,
  )
}

/** `placement` moved by (`dx`, `dy`). */
export function panPlacement(
  placement: Placement,
  dx: number,
  dy: number,
  viewport: Size,
  content: Size,
  fit: Placement,
): Placement {
  return clampPlacement(
    { scale: placement.scale, x: placement.x + dx, y: placement.y + dy },
    viewport,
    content,
    fit,
  )
}
