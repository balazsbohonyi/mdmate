// @vitest-environment jsdom
/**
 * Blocks in reading view (P9.2-T29, ISC-1111, ISC-1137): a diagram still zooms in place and its
 * expand control still hands its text on to the preview panel, its show-source control is not
 * drawn, and an image has no selection frame. The panel's own zoom, fit and pan are the same code
 * in every view (`tests/features/diagramPanel.test.ts`).
 */
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadEngines } from '@/editor/diagram'
import { selectedImageOf, selectImage } from '@/editor/livePreview/blocks'
import { diagramExpand } from '@/editor/livePreview/blocks/diagramZoom'
import { readingEffect, readingSlot } from '@/editor/readingView'
import { resetSettingsState } from '@/features/settings/store'
import { resetSettings } from '@/lib/settings'
import { mountPreview } from '../helpers/blocks'

vi.setConfig({ testTimeout: 30_000 })

const BOX = { width: 400, height: 200 }
const clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')
const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')

beforeAll(async () => {
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  for (const [name, size] of [
    ['clientWidth', BOX.width],
    ['clientHeight', BOX.height],
  ] as const)
    Object.defineProperty(Element.prototype, name, {
      configurable: true,
      get(this: Element) {
        return this.classList.contains('cm-md-diagram') ? size : 0
      },
    })
  await loadEngines()
})

afterAll(() => {
  if (clientWidth !== undefined)
    Object.defineProperty(Element.prototype, 'clientWidth', clientWidth)
  if (clientHeight !== undefined)
    Object.defineProperty(Element.prototype, 'clientHeight', clientHeight)
})

const views: EditorView[] = []
beforeEach(() => {
  resetSettings()
  resetSettingsState()
})
afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
  resetSettings()
  resetSettingsState()
})

let counter = 0
const diagram = (): string =>
  `top\n\n\`\`\`mermaid\nflowchart LR\n  A[Read ${String(++counter)}] --> B[Done]\n\`\`\`\n\nbottom\n`

const svgOf = (view: EditorView): SVGElement | null =>
  view.dom.querySelector<SVGElement>('.cm-md-diagram > svg')

const control = (view: EditorView, name: string): HTMLElement => {
  const found = view.contentDOM.querySelector<HTMLElement>(`[data-control="${name}"]`)
  if (found === null) throw new Error(`no control ${name}`)
  return found
}

const clickOn = (element: HTMLElement): void => {
  element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
  element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }))
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
}

/** A drawn diagram in a tab that is in reading view. */
async function reading(doc: string, extensions: Extension = [], drawn = true): Promise<EditorView> {
  const view = mountPreview(doc, 0, [readingSlot(), extensions])
  views.push(view)
  const effect = readingEffect(view.state, true)
  if (effect === null) throw new Error('no reading slot')
  view.dispatch({ effects: effect })
  if (drawn)
    await vi.waitFor(
      () => {
        expect(svgOf(view)).not.toBeNull()
      },
      { timeout: 10_000 },
    )
  return view
}

describe('ISC-1111, ISC-1137: a diagram in reading view', () => {
  it('hands its text to the preview panel from the expand control', async () => {
    const open = vi.fn()
    const view = await reading(diagram(), diagramExpand.of(open))
    expect(control(view, 'expand').hasAttribute('data-disabled')).toBe(false)
    clickOn(control(view, 'expand'))
    expect(open).toHaveBeenCalledTimes(1)
    expect(String(open.mock.calls[0]?.[0])).toMatch(/^flowchart LR\n {2}A\[Read \d+\]/)
  })

  it('still zooms in place and fits again', async () => {
    const view = await reading(diagram())
    const svg = svgOf(view)
    expect(svg?.style.transform ?? '').toBe('')
    clickOn(control(view, 'in'))
    expect(svg?.style.transform).toMatch(/scale\(1\.\d+\)/)
    clickOn(control(view, 'out'))
    clickOn(control(view, 'reset'))
    expect(svg?.style.transform).toBe('')
  })

  it('does not draw the show-source control, and leaves the document alone', async () => {
    const doc = diagram()
    const view = await reading(doc)
    expect(getComputedStyle(control(view, 'source')).display).toBe('none')
    clickOn(control(view, 'source'))
    expect(view.state.doc.toString()).toBe(doc)
    expect(view.state.selection.main.head).toBe(0)
  })

  it('draws the show-source control in the other views', async () => {
    const view = mountPreview(diagram(), 0)
    views.push(view)
    await vi.waitFor(() => {
      expect(svgOf(view)).not.toBeNull()
    })
    expect(getComputedStyle(control(view, 'source')).display).not.toBe('none')
  })
})

describe('ISC-1111: an image in reading view', () => {
  it('has no selection frame', async () => {
    const view = await reading('![a picture](pic.png)\n\ntext\n', [], false)
    view.dispatch({ effects: selectImage.of({ from: 0, to: '![a picture](pic.png)'.length }) })
    expect(selectedImageOf(view.state)).toBeNull()
    expect(view.dom.classList.contains('cm-image-selected')).toBe(false)
  })
})
