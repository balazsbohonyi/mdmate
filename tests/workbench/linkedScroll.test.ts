// @vitest-environment jsdom
/**
 * Linked tabs scroll together (P9.2-T32, ISC-1129 to ISC-1131). jsdom has no layout, so each pane's
 * editor gets line heights of its own and a scroll offset that reports its events as a browser does,
 * a moment after it is set; the real editors, the real link and the wiring `EditorHost` uses are
 * what is under test. Heights that really differ between views are checked in the dev page.
 */
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openPath, resetDocuments, followerOfTab } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { alignPartnerOf, followLink, resetLinkedScroll } from '@/workbench/linkedScroll'
import { PaneEditor } from '@/workbench/paneEditor'
import type { TabId } from '@/workbench/splitTree'
import { resetWorkbench } from '@/workbench/store'
import { openOtherView, partnerOf, unlinkTab } from '@/workbench/tabLinks'
import type { TabView } from '@/workbench/tabs'

const TEXT = Array.from({ length: 300 }, (_, i) => `line ${String(i)} of the page`).join('\n')
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
/** Longer than the time a tab just shown leaves its first scrolls alone. */
const SHOWN = 260

const panes: PaneEditor[] = []

interface Rig {
  readonly editor: PaneEditor
  readonly tab: TabId
  /** How many times the scroll offset was set, by anyone. */
  sets: number
  /** How tall each line is now; it may change, as heights do while a page is measured. */
  height: number
  leave: () => void
}

/** An editor with lines `height` tall and an offset that fires its scroll event after it is set. */
function rig(tab: TabId, height: number, view: TabView, whole = false): Rig {
  const parent = document.createElement('div')
  document.body.append(parent)
  const editor = new PaneEditor(parent)
  panes.push(editor)
  const follower = followerOfTab(tab)
  if (follower === undefined) throw new Error('no follower')
  editor.show(follower, false, false, view)
  const shown = editor.view
  if (shown === undefined) throw new Error('nothing shown')
  const made: Rig = { editor, tab, sets: 0, height, leave: () => undefined }
  geometry(shown, () => made.height)
  Object.defineProperty(shown.scrollDOM, 'scrollTop', {
    configurable: true,
    get: () => offset.get(shown) ?? 0,
    set: (value: number) => {
      // A browser keeps a scroll offset to a device pixel, which is not the one that was asked for.
      offset.set(shown, whole ? Math.round(value) : value)
      made.sets++
      setTimeout(() => shown.scrollDOM.dispatchEvent(new Event('scroll')), 0)
    },
  })
  made.leave = followLink(tab, editor)
  return made
}

const offset = new WeakMap<EditorView, number>()

/** Every line `height` tall, from the top of the page. */
function geometry(view: EditorView, heightNow: () => number): void {
  const blockOf = (number: number) => {
    const line = view.state.doc.line(number)
    const height = heightNow()
    return { from: line.from, to: line.to, top: (number - 1) * height, height }
  }
  Object.assign(view, {
    lineBlockAt: (pos: number) => blockOf(view.state.doc.lineAt(pos).number),
    lineBlockAtHeight: (y: number) =>
      blockOf(Math.min(view.state.doc.lines, Math.max(1, Math.floor(y / heightNow()) + 1))),
  })
}

/** The reader scrolls `rig` to this offset. */
function scrollTo(target: Rig, top: number): void {
  const view = target.editor.view
  if (view === undefined) throw new Error('nothing shown')
  // The reader's hand on the page ends any settling a move made for the link was still doing.
  view.dom.dispatchEvent(new Event('wheel', { bubbles: true }))
  view.scrollDOM.scrollTop = top
}

const offsetOf = (target: Rig): number => target.editor.view?.scrollDOM.scrollTop ?? -1

async function pair(
  first: [number, TabView],
  second: [number, TabView],
  whole = false,
): Promise<[Rig, Rig]> {
  setHost(createMockHost({ files: { '/n/a.md': TEXT } }))
  const a = await openPath('/n/a.md')
  const b = openOtherView(a)
  if (b === undefined) throw new Error('not opened')
  const one = rig(a, first[0], first[1])
  const two = rig(b, second[0], second[1], whole)
  await sleep(SHOWN)
  // The two pages are on the same line before anything is scrolled.
  return [one, two]
}

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  resetWorkbench()
  resetDocuments()
  resetLinkedScroll()
})

afterEach(() => {
  for (const pane of panes.splice(0)) pane.destroy()
  document.body.replaceChildren()
  resetWorkbench()
  resetDocuments()
  resetLinkedScroll()
  setHost(undefined)
})

const VIEWS: TabView[] = ['live', 'source', 'reading']
/** A line height for each view, so a pair of views is a pair of heights. */
const HEIGHT: Record<TabView, number> = { live: 24, source: 16, reading: 30 }

describe('ISC-1129: the partner has the line on top', () => {
  for (const first of VIEWS) {
    for (const second of VIEWS) {
      it(`goes from ${first} to ${second}, to within a line`, async () => {
        const [one, two] = await pair([HEIGHT[first], first], [HEIGHT[second], second])
        // Line 101 on top, a quarter of the way down its block.
        scrollTo(one, 100 * HEIGHT[first] + HEIGHT[first] / 4)
        await sleep(60)
        expect(offsetOf(two)).toBeCloseTo(100 * HEIGHT[second] + HEIGHT[second] / 4, 0)
        // And the other way.
        scrollTo(two, 40 * HEIGHT[second])
        await sleep(60)
        expect(offsetOf(one)).toBeCloseTo(40 * HEIGHT[first], 0)
      })
    }
  }

  it('leaves the partner alone once the link is gone', async () => {
    const [one, two] = await pair([20, 'live'], [20, 'reading'])
    const before = offsetOf(two)
    unlinkTab(one.tab)
    scrollTo(one, 500)
    await sleep(60)
    expect(offsetOf(two)).toBe(before)
  })
})

describe('ISC-1130: a scroll moves the partner once and not back', () => {
  it('sets the partner one time and the first tab only by the reader', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    const sets = [one.sets, two.sets]
    scrollTo(one, 24 * 80)
    await sleep(300)
    expect(one.sets - sets[0]!).toBe(1)
    expect(two.sets - sets[1]!).toBe(1)
    expect(offsetOf(one)).toBe(24 * 80)
    expect(offsetOf(two)).toBe(30 * 80)
  })

  it('does not take the rounded offset of the partner for a scroll of the reader', async () => {
    // 7 px lines against 24: the partner's offset is rounded to a pixel, and read back it is a
    // different place on the first page, by more than a pixel.
    const [one, two] = await pair([24, 'live'], [7, 'source'], true)
    const before = one.sets
    scrollTo(one, 24 * 100 + 12)
    await sleep(300)
    expect(one.sets - before).toBe(1)
    expect(offsetOf(one)).toBe(24 * 100 + 12)
    expect(offsetOf(two)).toBe(704)
  })

  it('moves one way at a time when the reader goes from one tab to the other', async () => {
    const [one, two] = await pair([24, 'live'], [16, 'source'])
    scrollTo(one, 24 * 20)
    await sleep(300)
    scrollTo(two, 16 * 150)
    await sleep(300)
    expect(offsetOf(one)).toBe(24 * 150)
    expect(offsetOf(two)).toBe(16 * 150)
  })
})

describe('ISC-1130: a scroll that comes with an edit waits for typing to pause', () => {
  it('moves the partner after the pause, and a plain scroll at once', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    // A first scroll with nothing typed is followed at once.
    scrollTo(one, 24 * 20)
    await sleep(SHOWN)
    await sleep(40)
    expect(offsetOf(two)).toBeCloseTo(30 * 20, 0)

    // A scroll that comes with a change of the text is not.
    one.editor.view?.dispatch({ changes: { from: 0, insert: 'x' } })
    scrollTo(one, 24 * 80)
    await sleep(60)
    expect(offsetOf(two)).toBeCloseTo(30 * 20, 0)
    await sleep(300)
    expect(offsetOf(two)).toBeCloseTo(30 * 80, 0)
  })

  it('does not move the page that is typed in when the partner scrolls from the edit', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    scrollTo(one, 24 * 40)
    await sleep(SHOWN + 60)
    const first = offsetOf(one)
    // The edit shifts the partner's heights, and its page reports a scroll nobody made.
    one.editor.view?.dispatch({ changes: { from: 0, insert: 'x' } })
    two.editor.view?.scrollDOM.dispatchEvent(new Event('scroll'))
    await sleep(300)
    expect(offsetOf(one)).toBe(first)
  })

  it('does not move the partner while keys keep coming', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    const before = two.sets
    for (let i = 0; i < 6; i++) {
      one.editor.view?.dispatch({ changes: { from: 0, insert: 'x' } })
      scrollTo(one, 24 * (30 + i * 3))
      await sleep(40)
    }
    expect(two.sets).toBe(before)
    await sleep(300)
    expect(two.sets).toBeGreaterThan(before)
  })

  it('keeps waiting while the text goes on changing, though the page no longer scrolls', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    one.editor.view?.dispatch({ changes: { from: 0, insert: 'x' } })
    scrollTo(one, 24 * 60)
    const before = two.sets
    for (let i = 0; i < 8; i++) {
      await sleep(60)
      one.editor.view?.dispatch({ changes: { from: 0, insert: 'y' } })
    }
    // About 480 ms of keys with no scroll: longer than one pause, and the partner has not moved.
    expect(two.sets).toBe(before)
    await sleep(400)
    expect(offsetOf(two)).toBeCloseTo(30 * 60, 0)
  })
})

describe('ISC-1130: a scroll that leaves the top line where it was sends nothing', () => {
  it('does not move the partner for a scroll within the same line', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    scrollTo(one, 24 * 40 + 6)
    await sleep(SHOWN)
    const sets = two.sets
    scrollTo(one, 24 * 40 + 6.2)
    await sleep(100)
    expect(two.sets).toBe(sets)
  })

  it('moves the partner when the first tab comes back to a line the pair left', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    scrollTo(one, 24 * 50)
    await sleep(SHOWN)
    scrollTo(two, 30 * 10)
    await sleep(SHOWN)
    expect(offsetOf(one)).toBeCloseTo(24 * 10, 0)
    scrollTo(one, 24 * 50)
    await sleep(SHOWN)
    expect(offsetOf(two)).toBeCloseTo(30 * 50, 0)
  })
})

describe('ISC-1129: the line stays on top while heights change', () => {
  it('goes on setting the partner until its heights stop changing', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    // The partner's lines grow for six frames, as lines are measured and parsed after a jump.
    let frame = 0
    const tick = (): void => {
      frame++
      if (frame <= 6) two.height = 30 + frame * 2
      if (frame < 14) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    scrollTo(one, 24 * 100 + 12)
    await sleep(500)
    expect(two.height).toBe(42)
    expect(offsetOf(two)).toBeCloseTo(100 * 42 + 21, 0)
  })

  it('stops when the text of the page changes, so typing is not slowed by it', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    // The partner's heights change every frame, so it would be set again every frame.
    let running = true
    const grow = (): void => {
      two.height += 0.5
      if (running) requestAnimationFrame(grow)
    }
    requestAnimationFrame(grow)
    scrollTo(one, 24 * 100)
    await sleep(60)
    one.editor.view?.dispatch({ changes: { from: 0, insert: 'x' } })
    await sleep(60)
    const sets = two.sets
    await sleep(400)
    running = false
    expect(two.sets).toBe(sets)
  })

  it('stops when the reader takes the page over', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    // The partner's heights are still changing when the reader takes its page.
    two.height = 33
    scrollTo(one, 24 * 100)
    await sleep(5)
    two.height = 36
    scrollTo(two, 36 * 10)
    await sleep(300)
    expect(offsetOf(two)).toBe(36 * 10)
    expect(offsetOf(one)).toBe(24 * 10)
  })
})

describe('ISC-1131: a partner that is not shown catches up when it is', () => {
  it('is not moved by a line kept for a link that is gone', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    two.leave()
    scrollTo(one, 24 * 120)
    await sleep(100)
    unlinkTab(one.tab)
    const before = offsetOf(two)
    two.leave = followLink(two.tab, two.editor)
    await sleep(120)
    expect(offsetOf(two)).toBe(before)
  })

  it('waits for a tab that is still being parsed, and is put on the line when it shows', async () => {
    setHost(createMockHost({ files: { '/n/a.md': TEXT } }))
    const a = await openPath('/n/a.md')
    const one = rig(a, 24, 'live')
    await sleep(SHOWN)
    scrollTo(one, 24 * 70)
    await sleep(60)
    const b = openOtherView(a)
    if (b === undefined) throw new Error('not opened')
    alignPartnerOf(a)

    // A page with lines 30 tall and an offset that can be set, for the view made when b is put.
    const own = new WeakMap<Element, number>()
    const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) {
        return own.get(this) ?? 0
      },
      set(this: Element, value: number) {
        own.set(this, value)
      },
    })
    const block = (view: EditorView, number: number) => ({
      from: view.state.doc.line(number).from,
      to: view.state.doc.line(number).to,
      top: (number - 1) * 30,
      height: 30,
    })
    const at = vi.spyOn(EditorView.prototype, 'lineBlockAt').mockImplementation(function (
      this: EditorView,
      pos: number,
    ) {
      return block(this, this.state.doc.lineAt(pos).number) as ReturnType<EditorView['lineBlockAt']>
    })
    try {
      // The partner's text is not parsed far enough yet: it takes four tries before it is.
      const follower = followerOfTab(b)
      if (follower === undefined) throw new Error('no follower')
      let tries = 0
      const prepare = follower.prepare.bind(follower)
      follower.prepare = (ms: number) => ++tries > 4 && prepare(ms)
      const parent = document.createElement('div')
      document.body.append(parent)
      const editor = new PaneEditor(parent)
      panes.push(editor)
      editor.show(follower, false, false, 'reading')
      expect(editor.waiting).toBe(true)
      const leave = followLink(b, editor)
      await sleep(400)
      expect(editor.waiting).toBe(false)
      expect(editor.view?.scrollDOM.scrollTop).toBe(30 * 70)
      leave()
    } finally {
      at.mockRestore()
      if (scrollTop !== undefined) Object.defineProperty(Element.prototype, 'scrollTop', scrollTop)
    }
  })

  it('is on the line of the other tab when its pane shows it again', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    two.leave()
    scrollTo(one, 24 * 120)
    await sleep(100)
    // The pane that showed the partner shows another tab; the partner's own place is elsewhere.
    expect(offsetOf(two)).not.toBe(30 * 120)

    two.leave = followLink(two.tab, two.editor)
    await sleep(80)
    expect(offsetOf(two)).toBe(30 * 120)
    expect(partnerOf(one.tab)).toBe(two.tab)
  })

  it('does not take the place a tab comes back with for a scroll of the reader', async () => {
    const [one, two] = await pair([24, 'live'], [30, 'reading'])
    scrollTo(one, 24 * 60)
    await sleep(200)
    two.leave()
    two.leave = followLink(two.tab, two.editor)
    // Its own saved place coming back, within the time just after it is shown.
    scrollTo(two, 30 * 5)
    await sleep(100)
    expect(offsetOf(one)).toBe(24 * 60)
  })
})

describe('the first view opened to the right', () => {
  it('starts on the line the first tab is on', async () => {
    setHost(createMockHost({ files: { '/n/a.md': TEXT } }))
    const a = await openPath('/n/a.md')
    const one = rig(a, 20, 'live')
    await sleep(SHOWN)
    scrollTo(one, 20 * 70)
    await sleep(60)
    const { openLinkedView } = await import('@/workbench/linkedScroll')
    openLinkedView(a)
    const b = partnerOf(a)
    if (b === undefined) throw new Error('not opened')
    const two = rig(b, 30, 'reading')
    await sleep(120)
    expect(offsetOf(two)).toBe(30 * 70)
  })
})
