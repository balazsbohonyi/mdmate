/**
 * The pane handle between two split panes (P1-T4, P8-T6, ISC-663, P9.2-T40, ISC-1153): a 1px line
 * at rest, and a 4px band, as wide as the sidebar edge, while the pointer is over it or it is
 * dragged; the box the pointer can grab is wider than the line. jsdom does not run Tailwind, so the
 * contract is read from the classes; the look in the real window is the owner's claim (ISC-664,
 * ISC-1154), and the real grab width was measured in a browser (see the ISA).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../..')
const view = readFileSync(resolve(root, 'src/workbench/SplitNodeView.vue'), 'utf8')
const handle = readFileSync(
  resolve(root, 'src/components/ui/resizable/ResizableHandle.vue'),
  'utf8',
)
const classes = /<ResizableHandle[\s\S]*?class="([^"]*)"/.exec(view)?.[1]?.split(/\s+/) ?? []

describe('the pane handle (ISC-663)', () => {
  it('draws one pixel at rest, in the handle color, and takes one pixel of layout', () => {
    expect(handle).toContain('w-px')
    expect(classes).toContain('bg-handle')
    // The color is painted in the content box only, which the padding leaves one pixel wide.
    expect(classes).toContain('bg-clip-content')
    const size = grab()
    expect(size.box - size.before - size.after, 'drawn').toBe(1)
    expect(size.box - size.marginBefore - size.marginAfter, 'laid out').toBe(1)
  })

  it('draws a 4px band in the active colour that shows on hover and while dragging, and by keyboard focus', () => {
    expect(classes).toContain('before:w-1')
    expect(classes).toContain('before:bg-handle-active')
    expect(classes).toContain('before:opacity-0')
    expect(classes).toContain('hover:before:opacity-100')
    expect(classes).toContain('data-[state=drag]:before:opacity-100')
    expect(classes).toContain('focus-visible:before:opacity-100')
  })

  it('has the band across a column split too, 4px high', () => {
    expect(classes).toContain('data-[orientation=vertical]:before:h-1')
    expect(classes).toContain('data-[orientation=vertical]:before:w-full')
  })

  it('leaves no focus ring behind after a drag: the band is the focus mark', () => {
    expect(classes).toContain('focus-visible:ring-0')
  })

  it('does not move the layout: the band is a pseudo-element laid over the line', () => {
    expect(classes).toContain('before:absolute')
    expect(classes).toContain('before:pointer-events-none')
  })
})

/** The sizes in pixels the classes give the box of the handle across a row split and a column split. */
function grab(): {
  box: number
  before: number
  after: number
  marginBefore: number
  marginAfter: number
  boxColumn: number
  beforeColumn: number
  afterColumn: number
  marginBeforeColumn: number
  marginAfterColumn: number
} {
  /** The pixels of the class that starts with `prefix` and ends in `px]`, such as `w-[14px]`. */
  const px = (prefix: string): number => {
    const found = classes.find((name) => name.startsWith(`${prefix}-[`) && name.endsWith('px]'))
    if (found === undefined) throw new Error(`no ${prefix}-[Npx] class`)
    return Number.parseFloat(found.slice(prefix.length + 2, -3))
  }
  const column = 'data-[orientation=vertical]:'
  return {
    box: px('w'),
    before: px('pl'),
    after: px('pr'),
    marginBefore: px('-ml'),
    marginAfter: px('-mr'),
    boxColumn: px(`${column}h`),
    beforeColumn: px(`${column}pt`),
    afterColumn: px(`${column}pb`),
    marginBeforeColumn: px(`${column}-mt`),
    marginAfterColumn: px(`${column}-mb`),
  }
}

describe('the pane handle can be grabbed over a wider strip than it draws (P9.2-T40, ISC-1153)', () => {
  it('has a box wider than the old 11 pixels in a column split and than the old 9 in a row split', () => {
    const size = grab()
    expect(size.box).toBeGreaterThanOrEqual(12)
    expect(size.boxColumn).toBeGreaterThanOrEqual(12)
  })

  it('reaches only a few pixels into the pane before it, where a scrollbar can sit, and further into the one after', () => {
    const size = grab()
    expect(size.before).toBeLessThanOrEqual(4)
    expect(size.after).toBeGreaterThan(size.before)
    expect(size.beforeColumn).toBeLessThanOrEqual(6)
    expect(size.marginBefore).toBe(size.before)
    expect(size.marginAfter).toBe(size.after)
    expect(size.marginBeforeColumn).toBe(size.beforeColumn)
    expect(size.marginAfterColumn).toBe(size.afterColumn)
  })

  it('stays off the tab strip of the pane under a column split, which starts 7.5 px below the line', () => {
    expect(grab().afterColumn).toBeLessThanOrEqual(7)
  })

  it('is one pixel in the layout and one drawn, in a row split and in a column split', () => {
    const size = grab()
    expect(size.box - size.before - size.after, 'drawn').toBe(1)
    expect(size.box - size.marginBefore - size.marginAfter, 'laid out').toBe(1)
    expect(size.boxColumn - size.beforeColumn - size.afterColumn, 'drawn in a column').toBe(1)
    expect(
      size.boxColumn - size.marginBeforeColumn - size.marginAfterColumn,
      'laid out in a column',
    ).toBe(1)
  })

  it('is over the panes next to it, so what is in them does not take the press', () => {
    expect(classes).toContain('z-10')
  })

  it('has the pointer area of the splitter be exactly that box on a fine pointer, and no wider strip than before on a touch one', () => {
    // Bound to a constant of the script; why it must be one is in splitDrag.test.ts.
    expect(view).toContain(':hit-area-margins="HIT_AREA"')
    const margins = /const HIT_AREA = (\{[^}]*\})/.exec(view)?.[1] ?? ''
    const found = /^\{coarse:(\d+),fine:0\}$/.exec(margins.replaceAll(/\s+/g, ''))
    expect(found).not.toBeNull()
    // The old strip on a touch pointer was the line and 15 px a side.
    expect(grab().box + 2 * Number(found?.[1])).toBeLessThanOrEqual(31)
  })

  it('shows the line and the band when the pointer is anywhere in the grab strip, not only over the line', () => {
    expect(classes).toContain('data-[state=hover]:bg-handle-active')
    expect(classes).toContain('data-[state=hover]:before:opacity-100')
  })

  it('keeps the band centred on the line, in both split directions', () => {
    const size = grab()
    expect(classes).toContain(`before:left-[${String(size.before + 0.5)}px]`)
    expect(classes).toContain(
      `data-[orientation=vertical]:before:top-[${String(size.beforeColumn + 0.5)}px]`,
    )
  })
})
