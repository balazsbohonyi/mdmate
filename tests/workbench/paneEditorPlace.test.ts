// @vitest-environment jsdom
/**
 * A pane given other room keeps its place (P9.2-T46 follow-up). In the real window a pane made much
 * narrower by a maximize and then wide again kept a viewport worked out for the old width: lines
 * drawn above the screen, no minimap, an empty page until the next scroll. The editors are told
 * before the panes change size and again once they have, and measure again then. jsdom has no
 * layout, so the size the view reports is set by hand.
 */
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { openPath, followerOfTab, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { holdPlaces, PaneEditor, putPlacesBack } from '@/workbench/paneEditor'
import { resetWorkbench } from '@/workbench/store'

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  setHost(createMockHost({ files: { 'C:/n/a.md': '# A\n\ntext\n' } }))
  resetWorkbench()
  resetDocuments()
})

afterEach(() => {
  document.body.replaceChildren()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
  vi.restoreAllMocks()
})

const frames = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

async function shown(): Promise<{
  pane: PaneEditor
  measure: MockInstance<EditorView['requestMeasure']>
}> {
  const tab = await openPath('C:/n/a.md')
  const parent = document.createElement('div')
  document.body.append(parent)
  const pane = new PaneEditor(parent)
  const follower = followerOfTab(tab)
  if (follower === undefined) throw new Error('no document')
  pane.show(follower)
  const view = pane.view
  if (view === undefined) throw new Error('no view')
  // The editor measures on its own while it starts; only what comes after is of interest.
  await frames()
  const measure = vi.spyOn(view, 'requestMeasure')
  measure.mockClear()
  return { pane, measure }
}

/** Records every value given to the `white-space` of an element's style, in order. */
function recordWhiteSpace(element: HTMLElement): string[] {
  const given: string[] = []
  let value = element.style.whiteSpace
  Object.defineProperty(element.style, 'whiteSpace', {
    configurable: true,
    get: () => value,
    set: (next: string) => {
      value = next
      given.push(next)
    },
  })
  return given
}

function widen(pane: PaneEditor, width: number): void {
  const view = pane.view
  if (view === undefined) throw new Error('no view')
  Object.defineProperty(view.scrollDOM, 'clientWidth', { configurable: true, value: width })
}

describe('an editor whose pane changed size', () => {
  it('measures again once the room is other than it was', async () => {
    const { pane, measure } = await shown()
    widen(pane, 600)
    holdPlaces()
    widen(pane, 150)
    putPlacesBack()
    await frames()
    expect(measure).toHaveBeenCalled()
    pane.destroy()
  })

  it('works the heights out again for a new width, and leaves the white-space of the content as it was', async () => {
    const { pane } = await shown()
    const content = pane.view?.contentDOM
    if (content === undefined) throw new Error('no view')
    content.style.whiteSpace = 'pre-wrap'
    const seen = recordWhiteSpace(content)
    widen(pane, 600)
    holdPlaces()
    widen(pane, 150)
    putPlacesBack()
    await frames()
    // It was flipped to `pre` for one pass of the view's measure loop, and put back.
    expect(seen).toContain('pre')
    expect(content.style.whiteSpace).toBe('pre-wrap')
    pane.destroy()
  })

  it('does not keep the content flipped when two settlings come before the view measures', async () => {
    // Real window: a maximize makes the panes settle twice in a frame (the layout, then the sizes the
    // splitter reports). The second flip read the first one's `pre` as the white-space to go back to,
    // so the pane stopped wrapping for good, with the wrap setting still on.
    const { pane } = await shown()
    const content = pane.view?.contentDOM
    if (content === undefined) throw new Error('no view')
    const seen = recordWhiteSpace(content)
    widen(pane, 600)
    holdPlaces()
    widen(pane, 150)
    putPlacesBack()
    putPlacesBack()
    await frames()
    expect(content.style.whiteSpace).toBe('')
    expect(seen.filter((value) => value === 'pre')).toHaveLength(1)
    // And the next change of width flips and restores as before.
    widen(pane, 600)
    putPlacesBack()
    await frames()
    expect(content.style.whiteSpace).toBe('')
    pane.destroy()
  })

  it('does not flip it when only the height changed', async () => {
    const { pane } = await shown()
    const view = pane.view
    if (view === undefined) throw new Error('no view')
    const seen = recordWhiteSpace(view.contentDOM)
    widen(pane, 600)
    holdPlaces()
    Object.defineProperty(view.scrollDOM, 'clientHeight', { configurable: true, value: 120 })
    putPlacesBack()
    await frames()
    expect(seen).not.toContain('pre')
    pane.destroy()
  })

  it('leaves an editor alone when its pane kept its size', async () => {
    const { pane, measure } = await shown()
    widen(pane, 600)
    holdPlaces()
    putPlacesBack()
    await frames()
    expect(measure).not.toHaveBeenCalled()
    pane.destroy()
  })

  it('does nothing without a note taken first, and nothing after the editor is gone', async () => {
    const { pane, measure } = await shown()
    widen(pane, 600)
    putPlacesBack()
    await frames()
    expect(measure).not.toHaveBeenCalled()
    holdPlaces()
    widen(pane, 150)
    pane.destroy()
    putPlacesBack()
    await frames()
    expect(measure).not.toHaveBeenCalled()
  })
})
