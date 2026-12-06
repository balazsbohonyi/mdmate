// @vitest-environment jsdom
/**
 * Files dragged from the sidebar open where they are released (P9.2-T41, ISC-1155 to ISC-1160): at
 * a place in a pane's tab strip, in a pane, or in a new pane on an edge. The real tree, workbench
 * and drag layer are mounted together, and every drag moves in small steps, as a hand does. jsdom
 * has no layout, so the boxes are given: the tree is left of x = 300, and the panes are side by side
 * right of it, 400 px wide each, with a 30 px strip over a 700 px body and tabs 100 px wide.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick, type App } from 'vue'
import { tooltipApp } from '../helpers/tooltips'
import { openPath, resetDocuments } from '@/documents/store'
import FileTree from '@/features/tree/FileTree.vue'
import {
  resetTree,
  restoreWorkspace,
  selectedFiles,
  toggleFolder,
  toggleSelected,
} from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { toasts } from '../helpers/toasts'
import { panesOf, type PaneNode } from '@/workbench/splitTree'
import { pinTabById, resetWorkbench, tabTitle, workbenchLayout } from '@/workbench/store'
import WorkbenchView from '@/workbench/WorkbenchView.vue'

class FakeObserver {
  observe = (): undefined => undefined
  unobserve = (): undefined => undefined
  disconnect = (): undefined => undefined
}
Object.assign(globalThis, { ResizeObserver: FakeObserver })

const TREE = 300
const PANE = 400
const STRIP = 30
const TAB = 100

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

let app: App | undefined
let host: MockHost

function boxOf(element: Element): DOMRect {
  const section = element.closest('section[data-pane-id]')
  if (section === null) return new DOMRect()
  const index = [...document.querySelectorAll('section[data-pane-id]')].indexOf(section)
  const left = TREE + index * PANE
  if (element.hasAttribute('data-tab-strip')) return new DOMRect(left, 0, PANE, STRIP)
  if (element.hasAttribute('data-pane-body')) return new DOMRect(left, STRIP, PANE, 700)
  if (element.hasAttribute('data-tab-id')) {
    const tabs = [...section.querySelectorAll('[data-tab-strip] [data-tab-id]')]
    return new DOMRect(left + tabs.indexOf(element) * TAB, 0, TAB, STRIP)
  }
  return new DOMRect()
}

beforeEach(async () => {
  resetTree()
  resetDocuments()
  resetWorkbench()
  host = createMockHost({
    files: {
      '/work/a.md': '# a\n',
      '/work/b.md': '# b\n',
      '/work/c.md': '# c\n',
      '/work/x.md': '# x\n',
      '/work/y.md': '# y\n',
      '/work/sub/d.md': '# d\n',
      '/work/dir/e.md': '# e\n',
      '/work/pic.png': 'png',
      '/work/tool.exe': 'MZ',
    },
    images: { '/work/pic.png': { url: 'data:image/png;base64,', bytes: 3 } },
    roots: ['/work'],
  })
  setHost(host)
  await restoreWorkspace(['/work'])
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return boxOf(this)
  })
  // Only the tree is looked into under the pointer: right of it there are no rows.
  Object.assign(document, {
    elementFromPoint: (x: number, y: number): Element | null =>
      x < TREE ? (rows()[Math.floor(y / 20)] ?? null) : null,
  })
  const root = document.createElement('div')
  document.body.append(root)
  app = tooltipApp({ render: () => [h(FileTree), h(WorkbenchView)] })
  app.mount(root)
  await flush()
})

afterEach(() => {
  app?.unmount()
  app = undefined
  Reflect.deleteProperty(document, 'elementFromPoint')
  document.documentElement.removeAttribute('data-tree-drag')
  document.body.replaceChildren()
  vi.restoreAllMocks()
  setHost(undefined)
  resetTree()
})

const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-row-path]')]
const row = (path: string): HTMLElement => {
  const found = rows().find((element) => element.dataset.rowPath === path)
  if (found === undefined) throw new Error(`no row for ${path}`)
  return found
}
const cursor = (): string | null => document.documentElement.getAttribute('data-tree-drag')
const preview = (): HTMLElement | null => document.querySelector('[data-drop-preview]')

const panes = (): readonly PaneNode[] => panesOf(workbenchLayout.value)
const names = (pane: number): string[] => (panes()[pane]?.tabs ?? []).map((id) => tabTitle(id))
const shown = (pane: number): string | null => {
  const id = panes()[pane]?.activeTab
  return id === null || id === undefined ? null : tabTitle(id)
}

interface Point {
  readonly x: number
  readonly y: number
}
const middle: Point = { x: TREE + PANE / 2, y: STRIP + 350 }

function pointer(target: EventTarget, type: string, at: Point): void {
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, clientX: at.x, clientY: at.y }),
  )
}

/** Presses the row and moves to the point in twelve steps, leaving the button down. */
async function dragTo(path: string, to: Point): Promise<void> {
  const from = { x: 60, y: rows().indexOf(row(path)) * 20 + 10 }
  pointer(row(path), 'pointerdown', from)
  for (let step = 1; step <= 12; step++) {
    pointer(window, 'pointermove', {
      x: from.x + ((to.x - from.x) * step) / 12,
      y: from.y + ((to.y - from.y) * step) / 12,
    })
    await nextTick()
  }
}

async function release(): Promise<void> {
  pointer(window, 'pointerup', { x: 0, y: 0 })
  await flush()
}

async function drop(path: string, to: Point): Promise<void> {
  await dragTo(path, to)
  await release()
}

/** Selects these rows, in the order given. */
function select(...paths: string[]): void {
  for (const path of paths) toggleSelected(path, '/work')
}

describe('a drop on a tab strip (ISC-1155)', () => {
  it('opens the file at the drop spot', async () => {
    await openPath('/work/x.md')
    await openPath('/work/y.md')
    await flush()
    // Just right of the middle of the first tab: between x and y.
    await drop('/work/a.md', { x: TREE + 60, y: 10 })
    expect(names(0)).toEqual(['x.md', 'a.md', 'y.md'])
    expect(shown(0)).toBe('a.md')
  })

  it('puts it after the pinned tabs when it is dropped among them', async () => {
    const x = await openPath('/work/x.md')
    await openPath('/work/y.md')
    pinTabById(x)
    await flush()
    await drop('/work/a.md', { x: TREE + 10, y: 10 })
    expect(names(0)).toEqual(['x.md', 'a.md', 'y.md'])
  })

  it('shows the insertion bar and a move cursor while it hovers', async () => {
    await openPath('/work/x.md')
    await flush()
    await dragTo('/work/a.md', { x: TREE + 80, y: 10 })
    expect(preview()?.className).toContain('bg-primary')
    expect(preview()?.style.left).toBe(`${String(TREE + TAB - 1)}px`)
    expect(cursor()).toBe('move')
    await release()
    expect(preview()).toBeNull()
    expect(cursor()).toBeNull()
  })
})

describe('a drop on a pane or its edge (ISC-1156)', () => {
  it('opens the file in the pane it is released on, which becomes active', async () => {
    await openPath('/work/x.md')
    await flush()
    await dragTo('/work/a.md', middle)
    expect(preview()?.className).toContain('bg-drop-preview')
    await release()
    expect(names(0)).toEqual(['x.md', 'a.md'])
    expect(panes()).toHaveLength(1)
    expect(workbenchLayout.value.activePane).toBe(panes()[0]?.id)
  })

  it.each([
    ['left', { x: TREE + 20, y: 380 }, 'row', 0],
    ['right', { x: TREE + PANE - 20, y: 380 }, 'row', 1],
    ['top', { x: TREE + 200, y: STRIP + 20 }, 'column', 0],
    ['bottom', { x: TREE + 200, y: STRIP + 680 }, 'column', 1],
  ])('opens all the files in one new split on the %s edge', async (_, at, direction, index) => {
    await openPath('/work/x.md')
    await flush()
    select('/work/a.md', '/work/b.md')
    await drop('/work/a.md', at)
    const { root } = workbenchLayout.value
    expect(root.kind === 'split' && root.direction).toBe(direction)
    expect(panes()).toHaveLength(2)
    expect(names(index)).toEqual(['a.md', 'b.md'])
    expect(names(1 - index)).toEqual(['x.md'])
  })

  it('opens in a pane that has no tabs, without splitting it, also near its edge', async () => {
    await dragTo('/work/a.md', { x: TREE + PANE - 20, y: 380 })
    expect(preview()?.style.width).toBe(`${String(PANE)}px`)
    await release()
    expect(panes()).toHaveLength(1)
    expect(names(0)).toEqual(['a.md'])
  })

  it('leaves no new pane when none of the files can be opened', async () => {
    await openPath('/work/x.md')
    await flush()
    const before = workbenchLayout.value
    await drop('/work/tool.exe', { x: TREE + PANE - 20, y: 380 })
    expect(workbenchLayout.value).toEqual(before)
    expect(toasts.messages.join(' ')).toContain('tool.exe')
  })
})

describe('a drag of several rows (ISC-1157)', () => {
  it('opens every selected file in sidebar order and shows the one that was grabbed', async () => {
    await toggleFolder('/work/dir', '/work')
    await flush()
    // Selected out of order, a folder among them and a file inside that folder.
    select('/work/c.md', '/work/dir', '/work/a.md', '/work/dir/e.md', '/work/b.md')
    expect(selectedFiles.value).toEqual([
      '/work/dir/e.md',
      '/work/a.md',
      '/work/b.md',
      '/work/c.md',
    ])
    await drop('/work/b.md', middle)
    expect(names(0)).toEqual(['e.md', 'a.md', 'b.md', 'c.md'])
    expect(shown(0)).toBe('b.md')
  })

  it('takes an unselected row alone', async () => {
    select('/work/a.md', '/work/b.md')
    await drop('/work/c.md', middle)
    expect(names(0)).toEqual(['c.md'])
  })

  it('does not open folders, and shows not allowed over a pane when it holds nothing else', async () => {
    select('/work/dir', '/work/sub')
    await dragTo('/work/dir', middle)
    expect(cursor()).toBe('blocked')
    expect(preview()).toBeNull()
    await release()
    expect(names(0)).toEqual([])
    expect(await host.listDir('/work/dir')).toHaveLength(1)
  })
})

describe('files that are already open (ISC-1158)', () => {
  it('keeps their one tab in the pane, and a strip drop moves it with the others', async () => {
    await openPath('/work/b.md')
    await openPath('/work/x.md')
    await openPath('/work/y.md')
    await flush()
    select('/work/a.md', '/work/b.md')
    // Between x and y; b is open before the spot.
    await drop('/work/a.md', { x: TREE + 2 * TAB + 10, y: 10 })
    expect(names(0)).toEqual(['x.md', 'a.md', 'b.md', 'y.md'])
  })

  it('leaves a pinned tab where it is', async () => {
    const a = await openPath('/work/a.md')
    const b = await openPath('/work/b.md')
    await openPath('/work/x.md')
    pinTabById(a)
    pinTabById(b)
    await flush()
    await drop('/work/a.md', { x: TREE + 3 * TAB, y: 10 })
    expect(names(0)).toEqual(['a.md', 'b.md', 'x.md'])
    expect(shown(0)).toBe('a.md')
  })

  it('shows the tab that is there for a drop on the pane', async () => {
    await openPath('/work/a.md')
    await openPath('/work/x.md')
    await flush()
    await drop('/work/a.md', middle)
    expect(names(0)).toEqual(['a.md', 'x.md'])
    expect(shown(0)).toBe('a.md')
  })

  it('gives a file shown in another pane a tab of its own here', async () => {
    await openPath('/work/a.md')
    await flush()
    await drop('/work/x.md', { x: TREE + PANE - 20, y: 380 })
    await drop('/work/a.md', { x: TREE + PANE + 200, y: 380 })
    expect(names(0)).toEqual(['a.md'])
    expect(names(1)).toEqual(['x.md', 'a.md'])
  })
})

describe('what a tree drag did before (ISC-1159)', () => {
  it('still moves a row released on a folder', async () => {
    const at = rows().indexOf(row('/work/sub')) * 20 + 10
    await drop('/work/a.md', { x: 80, y: at })
    expect((await host.listDir('/work/sub')).map((entry) => entry.name)).toContain('a.md')
    expect(names(0)).toEqual([])
  })

  it('opens nothing after Escape over a pane', async () => {
    await dragTo('/work/a.md', middle)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flush()
    expect(preview()).toBeNull()
    await release()
    expect(names(0)).toEqual([])
  })

  it('hands the rows to the OS past the window edge and keeps no preview', async () => {
    const out = vi.spyOn(host, 'dragOut')
    await dragTo('/work/a.md', middle)
    pointer(window, 'pointermove', { x: window.innerWidth + 10, y: 300 })
    await flush()
    expect(out).toHaveBeenCalledTimes(1)
    expect(preview()).toBeNull()
    expect(names(0)).toEqual([])
  })
})

describe('the files open as a tree click opens them (ISC-1160)', () => {
  it('gives an image an image tab and a binary its message and no tab', async () => {
    select('/work/pic.png', '/work/tool.exe')
    await drop('/work/pic.png', middle)
    expect(names(0)).toEqual(['pic.png'])
    expect(toasts.messages.join(' ')).toContain('tool.exe')
  })
})
