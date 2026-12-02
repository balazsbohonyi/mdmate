// @vitest-environment jsdom
// Restored tabs are parsed to the end in idle time (P9.1-T57), the shown ones first, never while
// the owner types, and without changing a byte. A tab that is not ready yet leaves its pane empty.
import { language, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Follower } from '@/documents/follower'
import { prepareTabs, QUIET_MS, stopPreparing } from '@/documents/prepare'
import { documentOfTab, followerOfTab, openPath, resetDocuments } from '@/documents/store'
import { endingsOf } from '@/editor/lineEndings'
import { parsedChars } from '@/editor/parsed'
import { blocksOf } from '@/editor/livePreview/blocks'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { PaneEditor } from '@/workbench/paneEditor'
import { allTabs } from '@/workbench/splitTree'
import { resetWorkbench, selectTab, splitActivePane, workbenchLayout } from '@/workbench/store'

// A small limit stands in for the real one, above the four files and below the one meant to pass it.
vi.mock('@/documents/largeFile', () => ({
  LARGE_FILE_BYTES: 600_000,
  isLargeFile: (bytes: number) => bytes > 600_000,
  largeFileNotice: () => 'Showing Markdown source: the file is large.',
}))

const SECTION = [
  '## Heading',
  '',
  'Some **bold** text and a [link](https://example.com) in a paragraph of ordinary length.',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  '',
  '',
].join('\n')
const LARGE = SECTION.repeat(2800)
const PATHS = ['a', 'b', 'c', 'd'].map((name) => `C:/notes/${name}.md`)

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  setHost(
    createMockHost({
      files: Object.fromEntries(
        // One file keeps CRLF endings, which preparing must leave as they are.
        PATHS.map((path, i) => [path, i === 1 ? LARGE.replaceAll('\n', '\r\n') : LARGE]),
      ),
    }),
  )
  resetWorkbench()
  resetDocuments()
})

afterEach(() => {
  stopPreparing()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
})

async function opened(): Promise<string[]> {
  const tabs: string[] = []
  for (const path of PATHS) tabs.push(await openPath(path))
  return tabs
}

function follower(tab: string): Follower {
  const found = followerOfTab(tab)
  if (found === undefined) throw new Error(`no document in ${tab}`)
  return found
}

function master(tab: string): EditorState {
  const doc = documentOfTab(tab)
  if (doc === undefined) throw new Error(`no document in ${tab}`)
  return doc.master
}

const whole = (tab: string): boolean =>
  syntaxTree(follower(tab).state).length === follower(tab).state.doc.length

/** Runs idle steps until `done`, noting the order in which tabs became whole. */
async function run(tabs: readonly string[], done: () => boolean): Promise<string[]> {
  const order: string[] = []
  for (let i = 0; i < 5000 && !done(); i++) {
    await vi.advanceTimersByTimeAsync(50)
    for (const tab of tabs) if (!order.includes(tab) && whole(tab)) order.push(tab)
  }
  return order
}

describe('ISC-843: restored tabs are parsed to the end', () => {
  it('does every tab, the ones the panes show first', async () => {
    const [a, b, c, d] = await opened()
    if (!a || !b || !c || !d) throw new Error('four tabs')
    selectTab(b)
    splitActivePane('row')
    const shown = workbenchLayout.value
    const tabs = allTabs(shown)
    const visible = [a, b, c, d].filter((tab) =>
      JSON.stringify(shown).includes(`"activeTab":"${tab}"`),
    )
    expect(visible.length).toBeGreaterThan(0)
    expect(tabs.some(whole)).toBe(false)
    vi.useFakeTimers()
    prepareTabs(tabs)
    const order = await run(tabs, () => tabs.every(whole))
    expect(order).toHaveLength(tabs.length)
    expect(new Set(order.slice(0, visible.length))).toEqual(new Set(visible))
    // The blocks are drawn from the longer tree too.
    expect(blocksOf(follower(a).state).length).toBeGreaterThan(2000)
  })

  it('turns to a tab the owner switches to', async () => {
    const [a, b, c, d] = await opened()
    if (!a || !b || !c || !d) throw new Error('four tabs')
    selectTab(a)
    vi.useFakeTimers()
    prepareTabs([a, b, c, d])
    await run([a], () => whole(a))
    selectTab(d)
    const order = await run([b, c, d], () => [b, c, d].every(whole))
    expect(order[0]).toBe(d)
  })
})

describe('ISC-843: fenced code', () => {
  it('does not keep a tab from being parsed to the end', async () => {
    const fenced = ['```ts', 'const a: number = 1', '```', '', '```rust', 'let b = 2;', '```', '']
    const text = [SECTION, ...fenced, ''].join('\n').repeat(1500)
    setHost(createMockHost({ files: { 'C:/notes/code.md': text } }))
    const tab = await openPath('C:/notes/code.md')
    expect(whole(tab)).toBe(false)
    vi.useFakeTimers()
    prepareTabs([tab])
    await run([tab], () => whole(tab))
    expect(whole(tab)).toBe(true)
  })
})

describe('ISC-844: preparing pauses while the owner types', () => {
  it('does nothing until the keys have been quiet', async () => {
    const tabs = await opened()
    vi.useFakeTimers()
    const parse = vi.spyOn(follower(tabs[0] ?? ''), 'prepare')
    prepareTabs(tabs)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(QUIET_MS - 100)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    }
    expect(parse).not.toHaveBeenCalled()
    expect(tabs.some(whole)).toBe(false)
    await run(tabs, () => tabs.every(whole))
    expect(tabs.every(whole)).toBe(true)
  })
})

describe('ISC-846: preparing changes nothing', () => {
  it('keeps text, endings and dirty marks, unsaved text included', async () => {
    const tabs = await opened()
    follower(tabs[2] ?? '').dispatch({ changes: { from: 0, insert: 'unsaved\n' } })
    const snapshot = () =>
      tabs.map((tab) => ({
        text: master(tab).doc.toString(),
        endings: JSON.stringify(endingsOf(master(tab))),
        follower: follower(tab).state.doc.toString(),
        dirty: documentOfTab(tab)?.dirty,
        caret: JSON.stringify(follower(tab).state.selection.toJSON()),
      }))
    const before = snapshot()
    expect(before.map((entry) => entry.dirty)).toEqual([false, false, true, false])
    vi.useFakeTimers()
    prepareTabs(tabs)
    await run(tabs, () => tabs.every(whole))
    expect(snapshot()).toEqual(before)
  })
})

describe('ISC-842: a tab that is not ready', () => {
  it('leaves the pane empty, not the last tab or source, until it is drawn', async () => {
    const [a, b] = await opened()
    if (!a || !b) throw new Error('two tabs')
    // A parser that cannot finish at once, as for a caret deep in a large file.
    const slow = follower(b)
    const real = slow.prepare.bind(slow)
    let ready = false
    vi.spyOn(slow, 'prepare').mockImplementation((budget, reach) =>
      ready ? real(budget, reach) : false,
    )
    const parent = document.createElement('div')
    document.body.append(parent)
    const pane = new PaneEditor(parent)
    pane.show(follower(a), true)
    expect(parent.textContent).toContain('Heading')
    vi.useFakeTimers()
    pane.show(slow, true)
    expect(pane.view?.state.doc.length).toBe(0)
    expect(parent.textContent).not.toContain('Heading')
    await vi.advanceTimersByTimeAsync(200)
    expect(pane.view?.state.doc.length).toBe(0)
    ready = true
    await vi.advanceTimersByTimeAsync(200)
    expect(pane.view?.state.doc.length).toBe(LARGE.replaceAll('\r\n', '\n').length)
    expect(pane.view?.hasFocus).toBe(true)
    pane.destroy()
  })

  it('is left alone by a pane that gave up waiting, once another pane shows it', async () => {
    const [a, b] = await opened()
    if (!a || !b) throw new Error('two tabs')
    const moved = follower(b)
    const real = moved.prepare.bind(moved)
    let ready = false
    vi.spyOn(moved, 'prepare').mockImplementation((budget, reach) =>
      ready ? real(budget, reach) : false,
    )
    const [first, second] = [document.createElement('div'), document.createElement('div')]
    document.body.append(first, second)
    const left = new PaneEditor(first)
    const right = new PaneEditor(second)
    vi.useFakeTimers()
    left.show(moved)
    ready = true
    right.show(moved)
    left.show(follower(a))
    expect(moved.view).toBe(right.view)
    left.destroy()
    right.destroy()
  })

  it('is dropped when another tab is chosen meanwhile', async () => {
    const [a, b] = await opened()
    if (!a || !b) throw new Error('two tabs')
    const slow = follower(b)
    vi.spyOn(slow, 'prepare').mockReturnValue(false)
    const parent = document.createElement('div')
    document.body.append(parent)
    const pane = new PaneEditor(parent)
    vi.useFakeTimers()
    pane.show(slow)
    expect(pane.view).toBeUndefined()
    pane.show(follower(a))
    await vi.advanceTimersByTimeAsync(500)
    expect(pane.view?.state.doc.toString()).toContain('Heading')
    expect(slow.shown).toBe(false)
    expect(follower(a).shown).toBe(true)
    pane.destroy()
  })
})

describe('ISC-889: preparing restored tabs and the size limit', () => {
  it('parses no tab above it, not even one that is being rendered', async () => {
    setHost(
      createMockHost({
        files: { '/n/within.md': LARGE, '/n/above.md': SECTION.repeat(8000) },
      }),
    )
    const within = await openPath('/n/within.md')
    const above = await openPath('/n/above.md')
    const large = follower(above)
    // Asked to render and not shown since: its parser is on, and only its own pane may run it.
    large.render(true)
    await vi.waitFor(() => {
      expect(large.state.facet(language)).not.toBeNull()
    })
    const before = parsedChars(large.state)
    const asked = vi.spyOn(large, 'prepare')
    prepareTabs([above, within])
    await vi.waitFor(
      () => {
        const state = follower(within).state
        expect(syntaxTree(state).length).toBe(state.doc.length)
      },
      { timeout: 4000 },
    )
    expect(asked).not.toHaveBeenCalled()
    expect(parsedChars(large.state)).toBe(before)
  })
})
