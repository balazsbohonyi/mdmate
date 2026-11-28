// @vitest-environment jsdom
// The progress bar of a tab that takes long to draw (P9.1-T63): when it shows, what it says, and
// that the figure comes from the parser.
import { EditorState } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import type { Follower } from '@/documents/follower'
import { documentOfTab, followerOfTab, openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { PaneEditor } from '@/workbench/paneEditor'
import ParseProgress from '@/workbench/ParseProgress.vue'
import { resetWorkbench } from '@/workbench/store'

/** The clock the pane reads. Only the parsing of the stand-in tab moves it. */
let now = 0

/**
 * A tab whose parse takes as long as the test says: `shareAt` gives the part of the text parsed
 * after so many milliseconds, and 1 means ready.
 */
function slowTab(shareAt: (ms: number) => number): Follower {
  const state = EditorState.create({ doc: 'text' })
  let spent = 0
  const tab = {
    state,
    view: null,
    prepare(budget: number): boolean {
      for (let i = 0; i < budget && shareAt(spent) < 1; i++) {
        spent += 1
        now += 1
      }
      return shareAt(spent) >= 1
    },
    parseShare: () => Math.min(1, shareAt(spent)),
    park: () => undefined,
    rendered: false,
    render: () => undefined,
    show: () => undefined,
    reconfigure: () => undefined,
  }
  return tab as unknown as Follower
}

/** Shows `tab` and parses it to the end; what was reported, with the time of each report. */
async function waited(tab: Follower): Promise<{ at: number; percent: number | null }[]> {
  const told: { at: number; percent: number | null }[] = []
  const parent = document.createElement('div')
  document.body.append(parent)
  const pane = new PaneEditor(parent, (percent) => told.push({ at: now, percent }))
  pane.show(tab)
  while (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync()
  pane.destroy()
  return told
}

const numbers = (told: { percent: number | null }[]): number[] =>
  told.flatMap((one) => (one.percent === null ? [] : [one.percent]))

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  now = 0
  vi.useFakeTimers()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('ISC-873: a wait of 200 ms with much parsing still ahead', () => {
  it('shows the bar then, and keeps it until the tab is drawn', async () => {
    const told = await waited(slowTab((ms) => ms / 1000))
    const first = told.find((one) => one.percent !== null)
    expect(first?.at).toBeGreaterThanOrEqual(200)
    expect(first?.at).toBeLessThan(240)
    // Taken away once, at the end, and never in between.
    expect(told.at(-1)).toEqual({ at: 1000, percent: null })
    expect(told.filter((one) => one.percent === null)).toHaveLength(1)
  })

  it('shows it later when an early guess of a short wait proves wrong', async () => {
    // 60% in 200 ms promises 133 ms more; then the parse slows to a crawl.
    const told = await waited(slowTab((ms) => (ms < 200 ? ms * 0.003 : 0.6 + (ms - 200) / 5000)))
    const first = told.find((one) => one.percent !== null)
    expect(first?.at).toBeGreaterThan(240)
    expect(first?.at).toBeLessThan(2200)
  })

  it('takes the bar away when another tab is chosen meanwhile', async () => {
    const told: (number | null)[] = []
    const parent = document.createElement('div')
    document.body.append(parent)
    const pane = new PaneEditor(parent, (percent) => told.push(percent))
    pane.show(slowTab((ms) => ms / 10_000))
    while (told.length === 0) await vi.advanceTimersToNextTimerAsync()
    pane.show(slowTab(() => 1))
    expect(told.at(-1)).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(told.at(-1)).toBeNull()
    pane.destroy()
  })
})

describe('ISC-874: a tab drawn within 200 ms', () => {
  it('never shows the bar', async () => {
    expect(numbers(await waited(slowTab((ms) => ms / 190)))).toEqual([])
  })
})

describe('ISC-909: less than 300 ms of parsing expected to remain', () => {
  it('keeps the bar away, here for a parse of 450 ms in all', async () => {
    expect(numbers(await waited(slowTab((ms) => ms / 450)))).toEqual([])
  })
})

describe('ISC-875: the percentage', () => {
  it('follows the parse', async () => {
    const percents = numbers(await waited(slowTab((ms) => ms / 1000)))
    expect(percents.length).toBeGreaterThan(10)
    expect(percents[0]).toBeGreaterThanOrEqual(20)
    expect(percents.at(-1)).toBeGreaterThanOrEqual(95)
    expect(Math.max(...percents)).toBeLessThanOrEqual(99)
  })

  it('never goes down, also when the parse falls back', async () => {
    const told = await waited(
      slowTab((ms) => (ms > 400 && ms < 600 ? 0.1 : Math.min(1, ms / 1000))),
    )
    const percents = numbers(told)
    expect(percents).toEqual([...percents].sort((a, b) => a - b))
  })

  it('is read from the parser itself, slice by slice, for a real document', async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    const text = '## Heading\n\nSome **bold** text and a [link](https://example.com).\n\n'.repeat(
      40_000,
    )
    setHost(createMockHost({ files: { '/n/large.md': text } }))
    resetWorkbench()
    resetDocuments()
    const tab = await openPath('/n/large.md')
    const follower = followerOfTab(tab)
    if (follower === undefined) throw new Error('no follower')
    follower.dispatch({ selection: { anchor: follower.state.doc.length } })
    const shares = [follower.parseShare()]
    while (!follower.prepare(5)) shares.push(follower.parseShare())
    shares.push(follower.parseShare())
    expect(shares.filter((share) => share > 0.1 && share < 0.9).length).toBeGreaterThan(0)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    expect(shares.at(-1)).toBe(1)
    resetDocuments()
    resetWorkbench()
    setHost(undefined)
  })
})

describe('ISC-875: two tabs of one file', () => {
  it('counts for each only what it parsed itself', async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    const text = '## Heading and **bold** text.'.concat(String.fromCharCode(10, 10)).repeat(60_000)
    setHost(createMockHost({ files: { '/n/large.md': text } }))
    resetWorkbench()
    resetDocuments()
    const tab = await openPath('/n/large.md')
    const first = followerOfTab(tab)
    const second = documentOfTab(tab)?.followerFor('tab-copy')
    if (first === undefined || second === undefined) throw new Error('no follower')
    for (const follower of [first, second]) {
      follower.dispatch({ selection: { anchor: follower.state.doc.length } })
    }
    while (!first.prepare(5));
    expect(first.parseShare()).toBe(1)
    expect(second.parseShare()).toBeLessThan(0.5)
    resetDocuments()
    resetWorkbench()
    setHost(undefined)
  })
})

describe('the bar itself', () => {
  it('says the percentage in words and to a screen reader', async () => {
    const percent = ref(42)
    const parent = document.createElement('div')
    document.body.append(parent)
    const app = createApp({ render: () => h(ParseProgress, { percent: percent.value }) })
    app.mount(parent)
    const bar = parent.querySelector('[role="progressbar"]')
    expect(parent.textContent).toContain('42%')
    expect(bar?.getAttribute('aria-valuenow')).toBe('42')
    percent.value = 77
    await nextTick()
    expect(parent.textContent).toContain('77%')
    app.unmount()
  })
})
