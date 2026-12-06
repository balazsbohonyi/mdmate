// @vitest-environment jsdom
/**
 * A picture dragged from the sidebar onto a document's text becomes a link where it is released, as
 * an Explorer drop does (P9.2-T42, ISC-1162 to ISC-1164). The real tree, workbench and editor are
 * mounted. jsdom has no layout, so the boxes and the text position are given: the tree is left of
 * x = 300; the panes are 400 px wide with a 30 px strip; the text of a pane's editor reaches to
 * 8 px from the pane's sides, so a point 20 px in is both on the text and in the edge zone.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick, type App } from 'vue'
import { tooltipApp } from '../helpers/tooltips'
import { documentOfTab, openPath, resetDocuments } from '@/documents/store'
import { newUntitledTab, resetUntitled } from '@/documents/untitled'
import FileTree from '@/features/tree/FileTree.vue'
import { isImageName } from '@/features/tree/model'
import { resetTree, restoreWorkspace, toggleFolder, toggleSelected } from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { panesOf, type PaneNode } from '@/workbench/splitTree'
import { resetWorkbench, setTabView, tabTitle, workbenchLayout } from '@/workbench/store'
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

const sections = (): Element[] => [...document.querySelectorAll('section[data-pane-id]')]

function boxOf(element: Element): DOMRect {
  const section = element.closest('section[data-pane-id]')
  if (section === null) return new DOMRect()
  const left = TREE + sections().indexOf(section) * PANE
  if (element.hasAttribute('data-tab-strip')) return new DOMRect(left, 0, PANE, STRIP)
  if (element.hasAttribute('data-pane-body')) return new DOMRect(left, STRIP, PANE, 700)
  if (element.hasAttribute('data-tab-id')) {
    const tabs = [...section.querySelectorAll('[data-tab-strip] [data-tab-id]')]
    return new DOMRect(left + tabs.indexOf(element) * TAB, 0, TAB, STRIP)
  }
  return new DOMRect()
}

function under(x: number, y: number): Element | null {
  if (x < TREE) return rows()[Math.floor(y / 20)] ?? null
  const index = Math.floor((x - TREE) / PANE)
  const section = sections()[index]
  if (section === undefined) return null
  if (y < STRIP) return section.querySelector('[data-tab-strip]')
  const body = section.querySelector('[data-pane-body]')
  const inset = x - TREE - index * PANE
  const text = inset >= 8 && inset < PANE - 8 ? body?.querySelector('.cm-content') : null
  return text ?? body
}

beforeEach(async () => {
  resetTree()
  resetDocuments()
  resetWorkbench()
  resetUntitled()
  host = createMockHost({
    files: {
      '/work/doc.md': 'text\n',
      '/work/latin.md': 'old\n',
      '/work/notes.md': '# notes\n',
      '/work/img/two.png': 'second picture',
      '/work/pic.png': 'first picture',
      '/other/far.png': 'far picture',
    },
    images: {
      '/work/pic.png': { url: 'data:image/png;base64,', bytes: 13 },
      '/work/img/two.png': { url: 'data:image/png;base64,', bytes: 14 },
      '/other/far.png': { url: 'data:image/png;base64,', bytes: 11 },
    },
    roots: ['/work', '/other'],
  })
  host.files.markUnsupported('/work/latin.md')
  setHost(host)
  await restoreWorkspace(['/work', '/other'])
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return boxOf(this)
  })
  // The point lands at the start of the text; the real position is the browser's to work out.
  vi.spyOn(EditorView.prototype, 'posAtCoords').mockImplementation(() => 0)
  vi.spyOn(EditorView.prototype, 'coordsAtPos').mockImplementation(() => ({
    left: 350,
    right: 350,
    top: 40,
    bottom: 60,
  }))
  Object.assign(document, { elementFromPoint: under })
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
const preview = (): HTMLElement | null => document.querySelector('[data-drop-preview]')
const panes = (): readonly PaneNode[] => panesOf(workbenchLayout.value)
const names = (pane: number): string[] => (panes()[pane]?.tabs ?? []).map((id) => tabTitle(id))
const textOf = (tab: string): string => documentOfTab(tab)?.master.doc.toString() ?? ''

interface Point {
  readonly x: number
  readonly y: number
}
const middle: Point = { x: TREE + PANE / 2, y: STRIP + 350 }
/** On the text, and inside the right edge zone. */
const textNearEdge: Point = { x: TREE + PANE - 20, y: 380 }
/** Beside the text, inside the right edge zone. */
const margin: Point = { x: TREE + PANE - 4, y: 380 }

function pointer(target: EventTarget, type: string, at: Point): void {
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, clientX: at.x, clientY: at.y }),
  )
}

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

async function drop(path: string, to: Point): Promise<void> {
  await dragTo(path, to)
  pointer(window, 'pointerup', to)
  await flush()
}

async function open(path = '/work/doc.md'): Promise<string> {
  const tab = await openPath(path)
  await flush()
  return tab
}

describe('a picture on the text of a document (ISC-1162)', () => {
  it('becomes a link where it is released, with the insertion point shown and no tab', async () => {
    const tab = await open()
    await dragTo('/work/pic.png', middle)
    expect(preview()?.className).toContain('bg-primary')
    expect(preview()?.style.width).toBe('2px')
    expect(preview()?.style.top).toBe('40px')
    expect(document.documentElement.getAttribute('data-tree-drag')).toBe('move')
    pointer(window, 'pointerup', middle)
    await flush()
    expect(textOf(tab)).toBe('![](pic.png)text\n')
    expect(names(0)).toEqual(['doc.md'])
  })

  it('wins over the edge zone', async () => {
    const tab = await open()
    await drop('/work/pic.png', textNearEdge)
    expect(textOf(tab)).toBe('![](pic.png)text\n')
    expect(panes()).toHaveLength(1)
  })

  it('links every picture and opens the other files in that pane', async () => {
    await toggleFolder('/work/img', '/work')
    await flush()
    const tab = await open()
    for (const path of ['/work/pic.png', '/work/notes.md', '/work/img/two.png']) {
      toggleSelected(path, '/work')
    }
    await drop('/work/pic.png', middle)
    expect(textOf(tab)).toContain('![](img/two.png)')
    expect(textOf(tab)).toContain('![](pic.png)')
    expect(names(0)).toEqual(['doc.md', 'notes.md'])
  })

  it('is copied into assets when it is outside the folder of the document', async () => {
    const tab = await open()
    await drop('/other/far.png', middle)
    expect(textOf(tab)).toBe('![](assets/far.png)text\n')
    expect(host.copiedImages).toEqual(['/work/assets/far.png'])
  })

  it('is copied into the draft folder of an untitled document', async () => {
    await newUntitledTab()
    const tab = panes()[0]?.activeTab ?? ''
    await flush()
    await drop('/work/pic.png', middle)
    expect(textOf(tab)).toBe('![](assets/pic.png)')
    expect(host.copiedImages).toHaveLength(1)
    expect(host.copiedImages[0]).not.toContain('/work/')
  })
})

describe('where a picture opens as a tab or splits instead (ISC-1163)', () => {
  it('opens on the tab strip', async () => {
    const tab = await open()
    await drop('/work/pic.png', { x: TREE + 90, y: 10 })
    expect(names(0)).toEqual(['doc.md', 'pic.png'])
    expect(textOf(tab)).toBe('text\n')
  })

  it('opens from a reading view, whose edges still split', async () => {
    const tab = await open()
    setTabView(tab, 'reading')
    await flush()
    await drop('/work/pic.png', middle)
    expect(names(0)).toEqual(['doc.md', 'pic.png'])
    expect(textOf(tab)).toBe('text\n')
    await drop('/work/img', { x: 60, y: 10 })
    await drop('/work/notes.md', textNearEdge)
    expect(panes()).toHaveLength(2)
  })

  it('opens from a document that cannot be edited', async () => {
    const tab = await open('/work/latin.md')
    await drop('/work/pic.png', middle)
    expect(names(0)).toEqual(['latin.md', 'pic.png'])
    expect(textOf(tab)).toBe('old\n')
  })

  it('splits on an edge beside the text', async () => {
    const tab = await open()
    await drop('/work/pic.png', margin)
    expect(panes()).toHaveLength(2)
    expect(names(1)).toEqual(['pic.png'])
    expect(textOf(tab)).toBe('text\n')
  })

  it('leaves the edge zones to files that are not pictures, also over the text', async () => {
    await open()
    await drop('/work/notes.md', textNearEdge)
    expect(panes()).toHaveLength(2)
    expect(names(1)).toEqual(['notes.md'])
  })
})

describe('what the page may link (ISC-1164)', () => {
  it('goes through linkImage, which refuses a file outside the workspace folders', async () => {
    const dropped = vi.spyOn(host, 'dropImage')
    const linked = vi.spyOn(host, 'linkImage')
    const tab = await open()
    await drop('/work/pic.png', middle)
    expect(linked).toHaveBeenCalledTimes(1)
    expect(dropped).not.toHaveBeenCalled()
    const id = documentOfTab(tab)?.id ?? -1
    await expect(host.linkImage(id, '/secret/x.png', '20261207-120000')).rejects.toMatchObject({
      kind: 'not-allowed',
    })
    await expect(host.dropImage(id, '/work/pic.png', '20261207-120000')).rejects.toMatchObject({
      kind: 'not-allowed',
    })
  })

  it('knows a picture by the same names as Rust', () => {
    const rust = readFileSync(join(process.cwd(), 'src-tauri/src/fs/kind.rs'), 'utf8')
    const list = /const IMAGES: &\[&str\] = &\[([^\]]*)\]/.exec(rust)?.[1] ?? ''
    const extensions = [...list.matchAll(/"(\w+)"/g)].map((match) => match[1] ?? '')
    expect(extensions.length).toBeGreaterThan(5)
    for (const extension of extensions) expect(isImageName(`a.${extension}`), extension).toBe(true)
    for (const name of ['a.md', 'a.txt', 'png', 'a.pdf']) expect(isImageName(name)).toBe(false)
  })
})
