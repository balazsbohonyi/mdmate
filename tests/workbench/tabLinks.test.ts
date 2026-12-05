// @vitest-environment jsdom
/**
 * Linked tabs (P9.2-T31, ISC-1122 to ISC-1128): Ctrl+click on the view button opens the other view
 * to the right and links the two tabs; a link shows in both tab strips, is ended by a click on its
 * icon, by closing either tab and by sharing a pane, and never changes a view.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { runCommand } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import PaneView from '@/workbench/PaneView.vue'
import { findPane, panesOf, paneOfTab } from '@/workbench/splitTree'
import {
  closeTabById,
  dropTabOnEdge,
  moveTabTo,
  resetWorkbench,
  selectTab,
  setTabView,
  tabView,
  workbenchLayout,
} from '@/workbench/store'
import { isLinked, LINK_HINT, partnerOf, unlinkTab } from '@/workbench/tabLinks'
import { toggleReading } from '@/workbench/viewMode'

let app: App | undefined
let removeCommands: () => void

function mountPanes(): void {
  const parent = document.createElement('div')
  document.body.append(parent)
  const panes = () =>
    panesOf(workbenchLayout.value).map((pane) =>
      h(PaneView, {
        key: pane.id,
        pane,
        active: pane.id === workbenchLayout.value.activePane,
      }),
    )
  app = createApp({ render: () => h(TooltipProvider, null, { default: panes }) })
  app.mount(parent)
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function start(): Promise<string> {
  setHost(createMockHost({ files: { '/n/a.md': '# A\n\ntext\n', '/n/b.md': '# B\n\ntext\n' } }))
  const a = await openPath('/n/a.md')
  mountPanes()
  await settle()
  return a
}

/** The pane that shows the tab. */
function paneOf(tabId: string): string {
  const pane = paneOfTab(workbenchLayout.value, tabId)
  if (pane === undefined) throw new Error(`${tabId} is in no pane`)
  return pane.id
}

/** The view button of the pane that shows the tab, pressed with or without Ctrl. */
async function press(tabId: string, ctrl: boolean): Promise<void> {
  const button = document.querySelector<HTMLElement>(
    `[data-pane-id="${paneOf(tabId)}"] [data-view-toggle]`,
  )
  if (button === null) throw new Error('no button')
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: ctrl }))
  await settle()
}

/** The tabs of the layout in pane order. */
const paneTabs = (): string[][] => panesOf(workbenchLayout.value).map((pane) => [...pane.tabs])

/** Opens the other view of `a` to its right and returns the new tab. */
async function pair(a: string): Promise<string> {
  await press(a, true)
  const partner = partnerOf(a)
  if (partner === undefined) throw new Error('not linked')
  return partner
}

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  resetWorkbench()
  resetDocuments()
  removeCommands = registerDefaultCommands()
})

afterEach(() => {
  app?.unmount()
  app = undefined
  removeCommands()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
  document.body.replaceChildren()
})

describe('ISC-1122: Ctrl+click opens the other view to the right', () => {
  it('opens reading from live and from source, and leaves the first tab as it was', async () => {
    for (const first of ['live', 'source'] as const) {
      resetWorkbench()
      resetDocuments()
      app?.unmount()
      document.body.replaceChildren()
      const a = await start()
      setTabView(a, first)
      await settle()
      const before = findPane(workbenchLayout.value, paneOf(a))?.activeTab

      const b = await pair(a)
      expect(paneTabs()).toEqual([[a], [b]])
      expect(tabView(b)).toBe('reading')
      expect(tabView(a)).toBe(first)
      expect(before).toBe(a)
      expect(findPane(workbenchLayout.value, paneOf(a))?.activeTab).toBe(a)
    }
  })

  it('opens live from reading', async () => {
    const a = await start()
    toggleReading(a)
    await settle()
    const b = await pair(a)
    expect(tabView(b)).toBe('live')
    expect(tabView(a)).toBe('reading')
  })

  it('shows the same document in both tabs, and each press makes a new pane to the right', async () => {
    const a = await start()
    const b = await pair(a)
    expect(workbenchLayout.value.activePane).toBe(paneOf(b))
    unlinkTab(a)
    await press(a, true)
    expect(panesOf(workbenchLayout.value)).toHaveLength(3)
    expect(paneTabs()[1]).toEqual([partnerOf(a)])
    expect(paneTabs()[2]).toEqual([b])
  })
})

describe('ISC-1123, ISC-1124: the link icon', () => {
  it('is in both strips before the close icon, and a click on it unlinks the pair', async () => {
    const a = await start()
    const b = await pair(a)
    for (const tab of [a, b]) {
      const item = document.querySelector<HTMLElement>(`[data-tab-id="${tab}"]`)
      const link = item?.querySelector('[data-tab-link]')
      const close = item?.querySelector('[aria-label="Close tab"]')
      expect(link, tab).not.toBeNull()
      expect(
        link !== null && close !== null && link !== undefined && close !== undefined
          ? link.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING
          : 0,
      ).toBeTruthy()
    }

    const link = document.querySelector<HTMLElement>(`[data-tab-id="${b}"] [data-tab-link]`)
    // The icon changes to the broken link while the pointer is on it: both are drawn, one by hover.
    expect(link?.querySelector('.lucide-link')?.getAttribute('class')).toContain(
      'group-hover/link:hidden',
    )
    expect(link?.querySelector('.lucide-unlink')?.getAttribute('class')).toContain(
      'group-hover/link:block',
    )
    link?.click()
    await settle()
    expect(isLinked(a)).toBe(false)
    expect(isLinked(b)).toBe(false)
    expect(document.querySelectorAll('[data-tab-link]')).toHaveLength(0)
    expect(paneTabs()).toEqual([[a], [b]])
    expect([tabView(a), tabView(b)]).toEqual(['live', 'reading'])
  })

  it('has a two-line hint over the icon', async () => {
    expect(LINK_HINT.split('\n')).toEqual([
      'Linked: scrolls together with its partner',
      'Click to unlink',
    ])
    // The tooltip measures itself with a ResizeObserver, which jsdom does not have.
    const original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      observe = (): undefined => undefined
      unobserve = (): undefined => undefined
      disconnect = (): undefined => undefined
    }
    try {
      const a = await start()
      const b = await pair(a)
      const link = document.querySelector<HTMLElement>(`[data-tab-id="${b}"] [data-tab-link]`)
      link?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 900))
      await settle()
      const hint = document.body.querySelector('[data-hover-hint]')
      expect(hint?.textContent).toContain('Linked: scrolls together with its partner')
      expect(hint?.textContent).toContain('Click to unlink')
    } finally {
      globalThis.ResizeObserver = original
    }
  })

  it('is on no tab that is not linked', async () => {
    await start()
    expect(document.querySelectorAll('[data-tab-link]')).toHaveLength(0)
  })
})

describe('ISC-1125: a linked tab has one partner', () => {
  it('shows the partner on a Ctrl+click and opens no third tab', async () => {
    const a = await start()
    const b = await pair(a)
    selectTab(a)
    await settle()
    expect(workbenchLayout.value.activePane).toBe(paneOf(a))

    await press(a, true)
    expect(workbenchLayout.value.activePane).toBe(paneOf(b))
    expect(paneTabs()).toEqual([[a], [b]])
    expect(partnerOf(a)).toBe(b)
    expect(partnerOf(b)).toBe(a)
  })
})

describe('ISC-1126: closing either tab unlinks the pair', () => {
  it.each(['first', 'second'] as const)(
    'leaves the other open and unlinked when the %s closes',
    async (which) => {
      const a = await start()
      const b = await pair(a)
      const gone = which === 'first' ? a : b
      const stays = which === 'first' ? b : a
      closeTabById(gone)
      await settle()
      expect(isLinked(stays)).toBe(false)
      expect(isLinked(gone)).toBe(false)
      expect(paneOfTab(workbenchLayout.value, stays)).toBeDefined()
      expect(document.querySelectorAll('[data-tab-link]')).toHaveLength(0)
    },
  )
})

describe('ISC-1127: moving a linked tab', () => {
  it("into its partner's pane unlinks them", async () => {
    const a = await start()
    const b = await pair(a)
    moveTabTo(b, paneOf(a))
    await settle()
    expect(paneOf(a)).toBe(paneOf(b))
    expect(isLinked(a)).toBe(false)
    expect(isLinked(b)).toBe(false)
  })

  it('into any other pane keeps the link', async () => {
    const a = await start()
    const b = await pair(a)
    // A third pane to the right of the partner, holding a tab of its own.
    const c = await openPath('/n/b.md')
    dropTabOnEdge(c, paneOf(b), 'right')
    await settle()
    expect(panesOf(workbenchLayout.value)).toHaveLength(3)
    expect(paneOf(c)).not.toBe(paneOf(b))

    moveTabTo(a, paneOf(c))
    await settle()
    expect(paneOf(a)).toBe(paneOf(c))
    expect(partnerOf(a)).toBe(b)
    expect(partnerOf(b)).toBe(a)
  })

  it("onto the edge of its partner's pane makes a pane of its own and keeps the link", async () => {
    const a = await start()
    const b = await pair(a)
    dropTabOnEdge(a, paneOf(b), 'bottom')
    await settle()
    expect(paneOf(a)).not.toBe(paneOf(b))
    expect(partnerOf(a)).toBe(b)
  })
})

describe('ISC-1128: a view is changed on one tab only', () => {
  it('leaves the partner and the link alone, also when both show one view', async () => {
    const a = await start()
    const b = await pair(a)
    expect([tabView(a), tabView(b)]).toEqual(['live', 'reading'])

    // The button on the partner: it goes to live, the same view as the first tab.
    await press(b, false)
    expect([tabView(a), tabView(b)]).toEqual(['live', 'live'])
    expect(partnerOf(a)).toBe(b)

    // Toggle Raw Markdown on the active tab, which is the partner's.
    selectTab(b)
    await settle()
    await runCommand(COMMAND_IDS.toggleRawSource)
    expect([tabView(a), tabView(b)]).toEqual(['live', 'source'])
    await runCommand(COMMAND_IDS.toggleReadingView)
    expect([tabView(a), tabView(b)]).toEqual(['live', 'reading'])
    selectTab(a)
    await settle()
    await runCommand(COMMAND_IDS.toggleReadingView)
    expect([tabView(a), tabView(b)]).toEqual(['reading', 'reading'])
    expect(partnerOf(a)).toBe(b)
    expect(partnerOf(b)).toBe(a)
  })
})
