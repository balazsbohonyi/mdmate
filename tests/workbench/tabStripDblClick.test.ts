// @vitest-environment jsdom
/**
 * A double-click on blank space in a tab strip opens a new untitled tab in that pane (P9.2-T47,
 * ISC-1178), through the real workbench. Blank space is the strip's scroller itself: a tab, a
 * button on a tab, and the buttons at the end of the strip are other targets and open nothing.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { panesOf } from '@/workbench/splitTree'
import { pinTabById, resetWorkbench, splitActivePane, workbenchLayout } from '@/workbench/store'
import { linkTabs } from '@/workbench/tabLinks'
import WorkbenchView from '@/workbench/WorkbenchView.vue'

class FakeObserver {
  observe = (): undefined => undefined
  unobserve = (): undefined => undefined
  disconnect = (): undefined => undefined
}
Object.assign(globalThis, { ResizeObserver: FakeObserver })

beforeAll(() => {
  // jsdom has no layout; CodeMirror asks ranges for their boxes.
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

afterAll(() => {
  document.body.replaceChildren()
})

let app: App | null = null

async function flush(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}

beforeEach(async () => {
  setHost(createMockHost({ files: { 'C:/n/a.md': '# A\n', 'C:/n/b.md': '# B\n' } }))
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.hasAttribute('data-panel-group') ? new DOMRect(0, 0, 1000, 1000) : new DOMRect()
  })
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp({ render: () => h(TooltipProvider, null, { default: () => h(WorkbenchView) }) })
  app.mount(root)
  await openPath('C:/n/a.md')
})

afterEach(() => {
  app?.unmount()
  app = null
  document.body.replaceChildren()
  resetWorkbench()
  resetDocuments()
  vi.restoreAllMocks()
})

function doubleClick(target: Element): void {
  target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
}

/** The tab ids a pane shows, as the strip draws them. */
function tabsIn(paneId: string): string[] {
  return [...document.querySelectorAll(`[data-pane-id="${paneId}"] [data-tab-id]`)].map(
    (element) => element.getAttribute('data-tab-id') ?? '',
  )
}

function blank(paneId: string): Element {
  const found = document.querySelector(`[data-pane-id="${paneId}"] [role="tablist"]`)
  if (found === null) throw new Error(`no tab strip in ${paneId}`)
  return found
}

function one(selector: string): Element {
  const found = document.querySelector(selector)
  if (found === null) throw new Error(`nothing matches ${selector}`)
  return found
}

describe('a double-click on blank space in a tab strip (ISC-1178)', () => {
  it('opens a new untitled tab in a single pane, and makes it the one shown', async () => {
    expect(tabsIn('p1')).toHaveLength(1)
    doubleClick(blank('p1'))
    await flush()
    const tabs = tabsIn('p1')
    expect(tabs).toHaveLength(2)
    const pane = panesOf(workbenchLayout.value)[0]
    expect(pane?.activeTab).toBe(tabs[1])
  })

  it('opens it in the pane whose strip was double-clicked, not in the focused one', async () => {
    splitActivePane('row')
    await flush()
    const [first, second] = panesOf(workbenchLayout.value)
    if (!first || !second) throw new Error('two panes')
    const before = { first: tabsIn(first.id), second: tabsIn(second.id) }

    doubleClick(blank(first.id))
    await flush()
    expect(tabsIn(first.id)).toHaveLength(before.first.length + 1)
    expect(tabsIn(second.id)).toEqual(before.second)

    doubleClick(blank(second.id))
    await flush()
    expect(tabsIn(first.id)).toHaveLength(before.first.length + 1)
    expect(tabsIn(second.id)).toHaveLength(before.second.length + 1)
  })

  it('opens nothing for a double-click on a tab', async () => {
    const before = tabsIn('p1')
    doubleClick(one('[data-pane-id="p1"] [data-tab-id]'))
    await flush()
    expect(tabsIn('p1')).toEqual(before)
  })

  it('opens nothing for a double-click on the label inside a tab', async () => {
    const before = tabsIn('p1')
    const tab = one('[data-pane-id="p1"] [data-tab-id]')
    const inner = tab.firstElementChild
    expect(inner).not.toBeNull()
    if (inner) doubleClick(inner)
    await flush()
    expect(tabsIn('p1')).toEqual(before)
  })

  it('opens nothing for a double-click on the close button of a tab', async () => {
    await openPath('C:/n/b.md')
    await flush()
    const before = tabsIn('p1')
    doubleClick(one('[data-pane-id="p1"] [aria-label="Close tab"]'))
    await flush()
    // The two clicks of a real double-click would each close a tab; a lone dblclick event
    // closes none, and above all opens none.
    expect(tabsIn('p1')).toEqual(before)
  })

  it('opens nothing for a double-click on the pin icon of a pinned tab', async () => {
    const [id] = tabsIn('p1')
    if (id === undefined) throw new Error('a tab')
    pinTabById(id)
    await flush()
    const before = tabsIn('p1')
    doubleClick(one('[data-pane-id="p1"] [aria-label="Unpin tab"]'))
    await flush()
    expect(tabsIn('p1')).toEqual(before)
  })

  it('opens nothing for a double-click on the link icon of a linked tab', async () => {
    await openPath('C:/n/b.md')
    await flush()
    const [a, b] = tabsIn('p1')
    if (a === undefined || b === undefined) throw new Error('two tabs')
    linkTabs(a, b)
    await flush()
    const before = tabsIn('p1')
    doubleClick(one('[data-pane-id="p1"] [aria-label="Unlink tab"]'))
    await flush()
    expect(tabsIn('p1')).toEqual(before)
  })

  it('opens nothing for a double-click on the Open tabs chevron', async () => {
    const before = tabsIn('p1')
    doubleClick(one('[data-pane-id="p1"] [aria-label="Open tabs"]'))
    await flush()
    expect(tabsIn('p1')).toEqual(before)
  })

  it('opens nothing for a double-click on the New file button beyond what its own click does', async () => {
    const before = tabsIn('p1')
    // A dblclick event alone is not a click: the button's handler is on click, and the button
    // is outside the scroller, so nothing opens.
    doubleClick(one('[data-pane-id="p1"] [aria-label="New file"]'))
    await flush()
    expect(tabsIn('p1')).toEqual(before)
  })
})
