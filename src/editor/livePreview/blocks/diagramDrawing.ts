/**
 * The drawing inside a diagram's host, and what is laid over it.
 *
 * Pele lays a diagram out for the width of the box it was mounted in and draws it again when that
 * width changes (its README), so the host is always as wide as the room the block has: a `width=N`
 * word scales the drawing inside it and cannot change the layout. What the host clips and what is
 * drawn over the drawing (the selection's outline, the handle, the zoom controls) therefore has to
 * be sized to the drawing and not to the host: the overlay's box (`createChrome`) is kept as wide as
 * the drawing, and the host is clipped to it, by `fitChrome`.
 */
/** The drawn diagram inside the host, if there is one. */
export function drawnSvg(host: HTMLElement): SVGElement | null {
  const first = host.firstElementChild
  return first instanceof SVGElement ? first : null
}

/** The overlay over a diagram's host and the box in it that has the drawing's width. */
export function createChrome(): { readonly chrome: HTMLElement; readonly box: HTMLElement } {
  const chrome = document.createElement('div')
  chrome.className = 'cm-md-diagram-chrome'
  const box = document.createElement('div')
  box.className = 'cm-md-diagram-chrome-box'
  chrome.append(box)
  return { chrome, box }
}

/** The width the drawing has, before any zoom, or the host's if nothing is drawn or laid out yet. */
export function drawingWidth(host: HTMLElement): number {
  const svg = drawnSvg(host)
  const own = svg === null ? Number.NaN : Number.parseFloat(getComputedStyle(svg).width)
  return own > 0 ? own : host.clientWidth
}

/** Makes the overlay's box as wide as the drawing, and clips the host to it. */
export function fitChrome(host: HTMLElement, box: HTMLElement): void {
  if (drawnSvg(host) === null) return
  const width = drawingWidth(host)
  const room = host.clientWidth
  box.style.width = `${String(width)}px`
  // The drawing is at the left, so what is cut is the room to its right.
  host.style.clipPath = room - width > 1 ? `inset(0 ${String(room - width)}px 0 0)` : ''
}

/**
 * Calls `replaced` when the drawing is replaced, as Pele does when it draws again, and `resized` when
 * the host changes width (not height: a drawing scaled to another width changes the host's height).
 * Returns a function that stops.
 */
export function watchDrawing(
  host: HTMLElement,
  replaced: () => void,
  resized: () => void,
): () => void {
  const children = new MutationObserver(replaced)
  children.observe(host, { childList: true })
  let width = host.clientWidth
  const size =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          if (host.clientWidth === width) return
          width = host.clientWidth
          resized()
        })
  size?.observe(host)
  return () => {
    children.disconnect()
    size?.disconnect()
  }
}
