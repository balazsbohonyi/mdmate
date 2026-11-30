// @vitest-environment jsdom
/**
 * When the folder search's marks show (P9.1-T74): only with the Search panel on screen, until
 * Escape in the editor dismisses them, and not at all once the query box is emptied. The real
 * sidebar frame next to the real panes, on the browser mock's folder search.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { followerOfTab, openPath, resetDocuments } from '@/documents/store'
import type { Follower } from '@/documents/follower'
import { searchHitsOf } from '@/editor/matchTicks'
import { revealMarkEffect } from '@/editor/revealMark'
import { resetSearch, searchState } from '@/features/search/store'
import { resetTree, restoreWorkspace } from '@/features/tree/store'
import { setHost, type SearchBatch, type SearchSummary } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import SidebarFrame from '@/shell/SidebarFrame.vue'
import { clearCommands, runCommand } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { resetFind } from '@/workbench/find'
import { resetSidebar, showSidebar, toggleSidebar } from '@/workbench/sidebar'
import { findPane } from '@/workbench/splitTree'
import { resetWorkbench, workbenchLayout } from '@/workbench/store'
import WorkbenchView from '@/workbench/WorkbenchView.vue'

class FakeObserver {
  observe = (): undefined => undefined
  unobserve = (): undefined => undefined
  disconnect = (): undefined => undefined
}
Object.assign(globalThis, { ResizeObserver: FakeObserver })

beforeAll(() => {
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
async function flush(): Promise<void> {
  for (let round = 0; round < 8; round++) {
    await settle()
    await nextTick()
  }
}
async function until(ready: () => boolean): Promise<void> {
  for (let tries = 0; tries < 400 && !ready(); tries++) await settle()
  await flush()
}

const FILES: Record<string, string> = {
  '/work/a.md': 'one needle\ntwo\nthree Needle here\n',
  '/work/b.md': 'no match\n  indented needle\n',
}

let host: MockHost
let mounted: { app: App; root: HTMLElement } | undefined
let removeCommands: (() => void) | undefined

async function start(): Promise<void> {
  host = createMockHost({ files: FILES, roots: ['/work'] })
  setHost(host)
  await restoreWorkspace([])
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () =>
      h(TooltipProvider, { delayDuration: 0 }, () => [h(SidebarFrame), h(WorkbenchView)]),
  })
  app.mount(root)
  mounted = { app, root }
  await flush()
}

const box = (): HTMLInputElement => {
  const element = document.querySelector<HTMLInputElement>('[data-search-input]')
  if (element === null) throw new Error('no query box')
  return element
}
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-search-hit]')]
const summary = (): string =>
  document.querySelector('[data-search-summary]')?.textContent?.trim() ?? ''

async function openSearch(): Promise<void> {
  await runCommand(COMMAND_IDS.findInFolders)
  await until(() => document.querySelector('[data-search-input]') !== null)
}
async function type(text: string): Promise<void> {
  box().value = text
  box().dispatchEvent(new Event('input', { bubbles: true }))
  await flush()
}
async function enter(): Promise<void> {
  box().dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  await flush()
}
async function search(text: string): Promise<void> {
  await openSearch()
  await type(text)
  await enter()
}
/** Clicks a result: 0 and 1 are in a.md, 2 is in b.md. */
async function click(index: number): Promise<Follower> {
  const row = rows()[index]
  if (row === undefined) throw new Error(`no result ${String(index)}`)
  row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  await flush()
  return shown()
}
function shown(): Follower {
  const tab = findPane(workbenchLayout.value, workbenchLayout.value.activePane)?.activeTab
  const follower = followerOfTab(tab ?? '')
  if (follower === undefined) throw new Error('no tab shown')
  return follower
}
async function escape(): Promise<KeyboardEvent> {
  const content = document.querySelector('.cm-content')
  if (content === null) throw new Error('no editor')
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    keyCode: 27,
    bubbles: true,
    cancelable: true,
  })
  content.dispatchEvent(event)
  await flush()
  return event
}

/** The words under each mark on screen. */
const marked = (selector: string): string[] =>
  [...document.querySelectorAll(selector)].map((e) => e.textContent ?? '')
const hitWords = (): string[] => marked('.cm-md-hit')
const revealed = (): string[] => marked('.cm-md-reveal')
const wordsAt = (follower: Follower): string[] =>
  searchHitsOf(follower.state).map((hit) => follower.state.sliceDoc(hit.from, hit.to))

beforeEach(() => {
  resetTree()
  resetDocuments()
  resetWorkbench()
  resetSidebar()
  resetSearch()
  resetFind()
  clearCommands()
  removeCommands = registerDefaultCommands()
})

afterEach(() => {
  mounted?.app.unmount()
  mounted?.root.remove()
  mounted = undefined
  document.body.replaceChildren()
  removeCommands?.()
  clearCommands()
  setHost(undefined)
  resetTree()
  resetSearch()
})

describe('the marks and the Search panel (ISC-942)', () => {
  it('go when another panel is shown and come back with Search', async () => {
    await start()
    await search('needle')
    const a = await click(1)
    expect(hitWords().join()).toContain('needle')
    expect(revealed()).toEqual(['Needle'])
    showSidebar('folders')
    await flush()
    expect(hitWords()).toEqual([])
    expect(revealed()).toEqual([])
    expect(searchHitsOf(a.state)).toEqual([])
    showSidebar('search')
    await flush()
    expect(wordsAt(a)).toEqual(['needle', 'Needle'])
    expect(revealed()).toEqual(['Needle'])
  })

  it('go with the sidebar hidden, and a file opened meanwhile has none', async () => {
    await start()
    await search('needle')
    await click(0)
    toggleSidebar()
    await flush()
    expect(hitWords()).toEqual([])
    await openPath('/work/b.md')
    await flush()
    expect(searchHitsOf(shown().state)).toEqual([])
    expect(hitWords()).toEqual([])
    toggleSidebar()
    await flush()
    expect(wordsAt(shown())).toEqual(['needle'])
  })

  it('come back on the same words after typing while they were hidden', async () => {
    await start()
    await search('needle')
    const a = await click(0)
    showSidebar('folders')
    await flush()
    a.dispatch({ changes: { from: 0, insert: 'XXXX\n' } })
    await flush()
    showSidebar('search')
    await flush()
    expect(wordsAt(a)).toEqual(['needle', 'Needle'])
  })

  it('stay on their words through a change of tab after an edit (ISC-309)', async () => {
    await start()
    await search('needle')
    const a = await click(0)
    a.dispatch({ changes: { from: 0, insert: 'XXXX\n' } })
    await openPath('/work/b.md')
    await flush()
    await openPath('/work/a.md')
    await flush()
    expect(wordsAt(a)).toEqual(['needle', 'Needle'])
  })
})

describe('a result in a file edited since the search (ISC-306, ISC-309)', () => {
  it('opens on its match, not on the line and column the search read', async () => {
    await start()
    await search('needle')
    const a = await click(0)
    a.dispatch({ changes: { from: 0, insert: 'XXXX\n' } })
    await flush()
    await click(1)
    expect(revealed()).toEqual(['Needle'])
    expect(a.state.selection.main.head).toBe(a.state.doc.line(4).from + 6)
  })

  it('marks its words in a second tab of the file too', async () => {
    await start()
    await search('needle')
    const a = await click(0)
    a.dispatch({ changes: { from: 0, insert: 'XXXX\n' } })
    await flush()
    await runCommand(COMMAND_IDS.splitRight)
    await flush()
    const second = shown()
    expect(second).not.toBe(a)
    expect(wordsAt(second)).toEqual(['needle', 'Needle'])
    expect(wordsAt(a)).toEqual(['needle', 'Needle'])
  })

  it('opens at the start of a match that was deleted, with no mark', async () => {
    await start()
    await search('needle')
    const a = await click(0)
    a.dispatch({ changes: { from: 4, to: 10 } })
    await flush()
    await click(0)
    expect(a.state.selection.main.head).toBe(4)
    expect(revealed()).toEqual([])
  })
})

describe('Escape in the editor (ISC-943)', () => {
  it('removes the marks from every file and keeps the list; a result brings them back', async () => {
    await start()
    await search('needle')
    const a = await click(1)
    const event = await escape()
    expect(event.defaultPrevented).toBe(true)
    expect(hitWords()).toEqual([])
    expect(revealed()).toEqual([])
    expect(rows()).toHaveLength(3)
    await openPath('/work/b.md')
    await flush()
    expect(searchHitsOf(shown().state)).toEqual([])
    await click(0)
    expect(wordsAt(a)).toEqual(['needle', 'Needle'])
    expect(revealed()).toEqual(['needle'])
  })

  it('stays so through a change of panel, until a search runs again', async () => {
    await start()
    await search('needle')
    const a = await click(0)
    await escape()
    showSidebar('folders')
    await flush()
    showSidebar('search')
    await flush()
    expect(searchHitsOf(a.state)).toEqual([])
    await until(() => document.querySelector('[data-search-input]') !== null)
    await enter()
    expect(wordsAt(a)).toEqual(['needle', 'Needle'])
    // The clicked match of the dismissed search does not come back by itself.
    expect(revealed()).toEqual([])
  })
})

describe('what Escape and leaving Search leave alone (ISC-944)', () => {
  it('a selection is collapsed first, and the marks go with the next Escape', async () => {
    await start()
    await search('needle')
    const a = await click(0)
    a.dispatch({ selection: { anchor: 0, head: 3 } })
    await flush()
    await escape()
    expect(a.state.selection.main.empty).toBe(true)
    expect(wordsAt(a)).toEqual(['needle', 'Needle'])
    await escape()
    expect(searchHitsOf(a.state)).toEqual([])
  })

  it('an Escape with no mark to remove is not taken', async () => {
    await start()
    await openPath('/work/a.md')
    await flush()
    expect((await escape()).defaultPrevented).toBe(false)
    await search('needle')
    await click(0)
    showSidebar('folders')
    await flush()
    expect((await escape()).defaultPrevented).toBe(false)
    // That Escape dismissed nothing: the marks are there again with Search.
    showSidebar('search')
    await flush()
    expect(wordsAt(shown())).toEqual(['needle', 'Needle'])
  })

  it('the mark of another jump stays', async () => {
    await start()
    await openSearch()
    await openPath('/work/a.md')
    await flush()
    // As Go to line marks its line.
    shown().dispatch({ effects: revealMarkEffect.of({ from: 11, to: 14 }) })
    await flush()
    showSidebar('folders')
    await flush()
    expect(revealed()).toEqual(['two'])
    expect((await escape()).defaultPrevented).toBe(false)
    expect(revealed()).toEqual(['two'])
  })
})

describe('an emptied query box (ISC-945)', () => {
  it('clears the list, the summary and the marks at once', async () => {
    await start()
    await search('needle')
    const a = await click(1)
    await type('')
    expect(rows()).toHaveLength(0)
    expect(summary()).toBe('Press Enter to search')
    expect(searchHitsOf(a.state)).toEqual([])
    expect(revealed()).toEqual([])
  })

  it('stops a running search and drops what it still sends', async () => {
    await start()
    let send: ((batch: SearchBatch) => void) | undefined
    let finish: ((summary: SearchSummary) => void) | undefined
    let asked = -1
    let cancels = 0
    host.searchFolders = (request, _buffers, onBatch) => {
      asked = request.id
      send = onBatch
      return new Promise((resolve) => {
        finish = resolve
      })
    }
    host.searchCancel = () => {
      cancels += 1
      return Promise.resolve()
    }
    await search('needle')
    expect(searchState.value.phase).toBe('searching')
    await type('')
    expect(cancels).toBe(1)
    const late = {
      path: '/work/a.md',
      line: 1,
      column: 4,
      length: 6,
      text: 'one needle',
      start: 4,
    }
    send?.({ id: asked, scanned: 1, hits: [late] })
    finish?.({
      id: asked,
      scanned: 1,
      files: 1,
      hits: 1,
      skipped: 0,
      truncated: false,
      stopped: true,
      error: null,
      errorField: null,
    })
    await flush()
    expect(rows()).toHaveLength(0)
    expect(searchState.value.phase).toBe('idle')
  })
})
