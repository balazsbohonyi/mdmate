// @vitest-environment jsdom
/**
 * Copy on drop (P6-T2): ISC-197 (files dropped on a tree folder are copied into it), ISC-198
 * (a folder is copied whole), ISC-199 (a name that is taken offers Replace, Keep both and Skip) and
 * ISC-835 and ISC-836 (no Replace where it would take a workspace folder along, or where a file
 * meets a folder), from the page's side. A native drop is simulated by the mock host, which records
 * the paths the way Rust's drop record does; the folder under the pointer is found through the row it is over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, type App, type Component } from 'vue'
import { tooltipApp } from '../helpers/tooltips'
import { resetDocuments } from '@/documents/store'
import { handleDrop, installFileDrop } from '@/features/drop'
import CopyBanner from '@/features/tree/CopyBanner.vue'
import { answerClash, cancelCopy, copyDropInto, copyPrompt } from '@/features/tree/ops'
import {
  resetTree,
  restoreWorkspace,
  selectedPath,
  treeRows,
  workspaceRoots,
} from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { resetWorkbench } from '@/workbench/store'
import { toasts } from '../helpers/toasts'

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
async function flush(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    await settle()
    await nextTick()
  }
}

const FILES: Record<string, string> = {
  '/work/dest/keep.md': 'old keep',
  '/work/dest/rep.md': 'old rep',
  '/work/dest/skip.md': 'old skip',
  '/work/dest/sub/inner.md': 'inner',
  '/work/top.md': 'top',
  '/outside/new.md': 'new',
  '/outside/keep.md': 'new keep',
  '/outside/rep.md': 'new rep',
  '/outside/skip.md': 'new skip',
  '/outside/tree/one.md': '1',
  '/outside/tree/sub/two.md': '2',
  '/outside/tree/sub/deeper/three.png': '3',
  '/elsewhere/never.md': 'never dropped',
}

let host: MockHost
let hit: Element | null = null
let mounted: { app: App; root: HTMLElement }[] = []

/** A row of the tree as the drop handler reads it: a path and a kind, inside the tree. */
function treeRow(path: string, kind: 'file' | 'folder' | 'root'): Element {
  const tree = document.createElement('div')
  tree.dataset.fileTree = ''
  const row = document.createElement('div')
  row.dataset.rowPath = path
  row.dataset.kind = kind
  tree.append(row)
  return row
}

function mount(component: Component): HTMLElement {
  const root = document.createElement('div')
  document.body.append(root)
  const app = tooltipApp(component)
  app.mount(root)
  mounted.push({ app, root })
  return root
}

async function start(
  more: { roots?: string[]; files?: Record<string, string> } = {},
): Promise<void> {
  host = createMockHost({ files: { ...FILES, ...more.files }, roots: more.roots ?? ['/work'] })
  setHost(host)
  await restoreWorkspace(['/work/dest'])
  await flush()
  await installFileDrop()
  document.elementFromPoint = () => hit
}

function dropOn(target: Element | null, paths: string[]): Promise<void> {
  hit = target
  host.simulateDrop(paths, { x: 5, y: 5 })
  return flush()
}

function names(): string[] {
  return treeRows.value.map((row) => `${'  '.repeat(row.depth)}${row.name}`)
}

beforeEach(() => {
  resetTree()
  resetDocuments()
  resetWorkbench()
  copyPrompt.value = null
})

afterEach(() => {
  for (const { app, root } of mounted) {
    app.unmount()
    root.remove()
  }
  mounted = []
  Reflect.deleteProperty(document, 'elementFromPoint')
  hit = null
  setHost(undefined)
  resetTree()
  copyPrompt.value = null
  vi.restoreAllMocks()
})

describe('dropping files on a folder of the tree (ISC-197)', () => {
  it('copies them in, leaves the sources, shows and selects the copies, and opens nothing', async () => {
    await start()
    await dropOn(treeRow('/work/dest', 'folder'), ['/outside/new.md'])
    expect(host.files.read('/work/dest/new.md')).toBe('new')
    expect(host.files.read('/outside/new.md')).toBe('new')
    expect(names()).toContain('    new.md')
    expect(selectedPath.value).toBe('/work/dest/new.md')
    expect(host.openDocuments().size).toBe(0)
    expect(toasts.last).toBeNull()
  })

  it('copies several at once', async () => {
    await start()
    await dropOn(
      treeRow('/work/dest', 'folder'),
      ['/outside/new.md', '/elsewhere/never.md'].slice(0, 1),
    )
    await dropOn(treeRow('/work', 'root'), ['/outside/new.md'])
    expect(host.files.read('/work/new.md')).toBe('new')
  })

  it('a drop on a file copies into the folder holding it', async () => {
    await start()
    await dropOn(treeRow('/work/dest/keep.md', 'file'), ['/outside/new.md'])
    expect(host.files.read('/work/dest/new.md')).toBe('new')
  })

  it('a drop on a root copies into the root', async () => {
    await start()
    await dropOn(treeRow('/work', 'root'), ['/outside/new.md'])
    expect(host.files.read('/work/new.md')).toBe('new')
  })

  it('refuses a path no drop delivered, however the page asks', async () => {
    await start()
    await handleDrop(['/elsewhere/never.md'], { x: 5, y: 5 })
    await copyDropInto('/work/dest', ['/elsewhere/never.md'])
    expect(host.files.has('/work/dest/never.md')).toBe(false)
    expect(toasts.last).toContain('not allowed')
  })

  it('refuses a folder outside the workspace as the place to copy to', async () => {
    await start()
    host.simulateDrop(['/outside/new.md'])
    await flush()
    await copyDropInto('/outside/tree', ['/outside/new.md'])
    expect(host.files.has('/outside/tree/new.md')).toBe(false)
    expect(toasts.last).toContain('not allowed')
  })
})

describe('dropping a folder on a folder of the tree (ISC-198)', () => {
  it('copies it whole, every file at every depth', async () => {
    await start()
    await dropOn(treeRow('/work', 'root'), ['/outside/tree'])
    expect(host.files.read('/work/tree/one.md')).toBe('1')
    expect(host.files.read('/work/tree/sub/two.md')).toBe('2')
    expect(host.files.read('/work/tree/sub/deeper/three.png')).toBe('3')
    expect(host.files.read('/outside/tree/sub/two.md')).toBe('2')
    expect(workspaceRoots.value).toEqual(['/work'])
    expect(selectedPath.value).toBe('/work/tree')
  })

  it('a folder dropped on the empty space of the tree still becomes a root', async () => {
    await start()
    const blank = document.createElement('div')
    blank.dataset.fileTree = ''
    await dropOn(blank, ['/outside/tree'])
    expect(workspaceRoots.value).toEqual(['/work', '/outside/tree'])
    expect(host.files.has('/work/tree/one.md')).toBe(false)
  })
})

describe('a name that is taken (ISC-199)', () => {
  const drop = (): Promise<void> =>
    dropOn(treeRow('/work/dest', 'folder'), [
      '/outside/keep.md',
      '/outside/rep.md',
      '/outside/skip.md',
      '/outside/new.md',
    ])

  it('asks about each taken name and copies nothing until every one is answered', async () => {
    await start()
    await drop()
    expect(copyPrompt.value?.clashes).toEqual(['keep.md', 'rep.md', 'skip.md'])
    expect(host.files.has('/work/dest/new.md')).toBe(false)
    expect(host.files.read('/work/dest/keep.md')).toBe('old keep')
    await answerClash('keep-both')
    await answerClash('replace')
    expect(copyPrompt.value).not.toBeNull()
    expect(host.files.has('/work/dest/new.md')).toBe(false)
    await answerClash('skip')
    await flush()
    expect(copyPrompt.value).toBeNull()
  })

  it('does what each answer says: Replace recycles the old file first, Keep both numbers the copy, Skip leaves it', async () => {
    await start()
    await drop()
    await answerClash('keep-both')
    await answerClash('replace')
    await answerClash('skip')
    await flush()
    expect(host.files.read('/work/dest/keep.md')).toBe('old keep')
    expect(host.files.read('/work/dest/keep (2).md')).toBe('new keep')
    expect(host.files.read('/work/dest/rep.md')).toBe('new rep')
    expect(host.recycled).toEqual([{ path: '/work/dest/rep.md', raw: 'old rep' }])
    expect(host.files.read('/work/dest/skip.md')).toBe('old skip')
    expect(host.files.read('/work/dest/new.md')).toBe('new')
  })

  it('apply to all answers every name left the same way', async () => {
    await start()
    await drop()
    await answerClash('keep-both', true)
    await flush()
    expect(copyPrompt.value).toBeNull()
    expect(host.files.read('/work/dest/keep (2).md')).toBe('new keep')
    expect(host.files.read('/work/dest/rep (2).md')).toBe('new rep')
    expect(host.files.read('/work/dest/skip (2).md')).toBe('new skip')
    expect(host.recycled).toEqual([])
  })

  it('apply to all only covers the names after the one answered first', async () => {
    await start()
    await drop()
    await answerClash('replace')
    await answerClash('skip', true)
    await flush()
    expect(host.files.read('/work/dest/keep.md')).toBe('new keep')
    expect(host.files.read('/work/dest/rep.md')).toBe('old rep')
    expect(host.files.read('/work/dest/skip.md')).toBe('old skip')
  })

  it('Cancel copies nothing, not even the names that were free', async () => {
    await start()
    await drop()
    cancelCopy()
    await flush()
    expect(copyPrompt.value).toBeNull()
    expect(host.files.has('/work/dest/new.md')).toBe(false)
    expect(host.files.read('/work/dest/rep.md')).toBe('old rep')
    expect(host.recycled).toEqual([])
  })

  it('a copy that is never answered replaces nothing', async () => {
    await start()
    const h = host
    await h.copyDropped('/work/dest', ['/outside/rep.md'], []).catch(() => undefined)
    // Not delivered by a drop yet, so refused; then delivered and sent without an answer.
    h.simulateDrop(['/outside/rep.md', '/outside/keep.md'])
    const report = await h.copyDropped('/work/dest', ['/outside/rep.md', '/outside/keep.md'], [])
    expect(report.skipped).toEqual(['rep.md', 'keep.md'])
    expect(report.copied).toEqual([])
    expect(h.files.read('/work/dest/rep.md')).toBe('old rep')
    expect(h.recycled).toEqual([])
  })

  it('a second drop while a question is open is ignored', async () => {
    await start()
    await drop()
    const before = copyPrompt.value
    await dropOn(treeRow('/work', 'root'), ['/outside/tree'])
    expect(copyPrompt.value).toBe(before)
    expect(host.files.has('/work/tree/one.md')).toBe(false)
    expect(toasts.last).toContain('earlier drop')
  })

  it('copying a file onto itself keeps both, never replaces', async () => {
    await start()
    await dropOn(treeRow('/work/dest', 'folder'), ['/work/dest/keep.md'])
    expect(copyPrompt.value?.clashes).toEqual(['keep.md'])
    await answerClash('replace')
    await flush()
    expect(host.files.read('/work/dest/keep.md')).toBe('old keep')
    expect(host.files.read('/work/dest/keep (2).md')).toBe('old keep')
    expect(host.recycled).toEqual([])
  })

  it('the host refuses to put a file in place of a folder, and the old one stays', async () => {
    await start()
    host.files.write('/outside/sub', 'a file named like a folder')
    host.simulateDrop(['/outside/sub'])
    const answers = [{ name: 'sub', answer: 'replace' as const }]
    const report = await host.copyDropped('/work/dest', ['/outside/sub'], answers)
    expect(report.failed[0]?.message).toContain('cannot replace each other')
    expect(host.files.read('/work/dest/sub/inner.md')).toBe('inner')
    expect(host.recycled).toEqual([])
  })

  it('the banner names the file and its buttons answer', async () => {
    await start()
    const banner = mount(CopyBanner)
    await drop()
    expect(banner.textContent).toContain('keep.md')
    expect(banner.textContent).toContain('dest')
    expect(banner.querySelector('[data-apply-all]')).not.toBeNull()
    banner.querySelector<HTMLElement>('[data-answer="skip"]')?.click()
    await flush()
    expect(banner.textContent).toContain('rep.md')
    banner.querySelector<HTMLElement>('[data-answer="cancel"]')?.click()
    await flush()
    expect(banner.querySelector('[data-copy-banner]')).toBeNull()
    expect(host.files.has('/work/dest/new.md')).toBe(false)
  })

  it('the banner offers apply to all only while more than one name waits', async () => {
    await start()
    const banner = mount(CopyBanner)
    await dropOn(treeRow('/work/dest', 'folder'), ['/outside/keep.md'])
    expect(banner.querySelector('[data-apply-all]')).toBeNull()
  })
})

describe('a taken name that stands for a workspace folder (ISC-835)', () => {
  const NESTED: Record<string, string> = {
    '/work/dest/holder/inner/in.md': 'in',
    '/outside/holder/new.md': 'new',
    '/outside/inner/new.md': 'new',
  }
  const inner = '/work/dest/holder/inner'

  async function open(paths: string[], into = '/work/dest'): Promise<HTMLElement> {
    await start({ roots: ['/work', inner], files: NESTED })
    const banner = mount(CopyBanner)
    await dropOn(treeRow(into, 'folder'), paths)
    return banner
  }

  const button = (banner: HTMLElement, answer: string): HTMLElement | null =>
    banner.querySelector<HTMLElement>(`[data-answer="${answer}"]`)

  it.each([
    ['a folder that holds one', '/outside/holder', '/work/dest', 'holds a workspace folder'],
    ['a workspace folder', '/outside/inner', '/work/dest/holder', 'is a workspace folder'],
  ])('offers no Replace for %s, and says why', async (_what, source, into, why) => {
    const banner = await open([source], into)
    expect(button(banner, 'replace')).toBeNull()
    expect(button(banner, 'keep-both')).not.toBeNull()
    expect(button(banner, 'skip')).not.toBeNull()
    expect(banner.textContent).toContain(why)
    expect(banner.textContent).not.toContain('Recycle Bin')
  })

  it('asks about those names first, so Replace for all never reaches one', async () => {
    const banner = await open(['/outside/rep.md', '/outside/holder', '/outside/keep.md'])
    expect(banner.textContent).toContain('holder already exists')
    button(banner, 'skip')?.click()
    await flush()
    expect(banner.textContent).toContain('rep.md')
    expect(banner.textContent).toContain('Recycle Bin')
    banner.querySelector<HTMLInputElement>('[data-apply-all]')?.click()
    await flush()
    button(banner, 'replace')?.click()
    await flush()
    expect(copyPrompt.value).toBeNull()
    expect(host.files.read('/work/dest/rep.md')).toBe('new rep')
    expect(host.files.read('/work/dest/keep.md')).toBe('new keep')
    expect(host.files.has(`${inner}/in.md`)).toBe(true)
    expect(toasts.last).toBeNull()
  })
})

describe('a taken name where a file meets a folder (ISC-836)', () => {
  const MIXED: Record<string, string> = {
    '/outside/Sub': 'a file named like a folder',
    '/other/skip.md/x.md': 'x',
  }

  async function open(paths: string[]): Promise<HTMLElement> {
    await start({ files: MIXED })
    const banner = mount(CopyBanner)
    await dropOn(treeRow('/work/dest', 'folder'), paths)
    return banner
  }

  const button = (banner: HTMLElement, answer: string): HTMLElement | null =>
    banner.querySelector<HTMLElement>(`[data-answer="${answer}"]`)

  it.each([
    ['a file onto a folder, whatever the case', '/outside/Sub', 'A file cannot replace a folder'],
    ['a folder onto a file', '/other/skip.md', 'A folder cannot replace a file'],
  ])('offers no Replace for %s, and says why', async (_what, source, why) => {
    const banner = await open([source])
    expect(button(banner, 'replace')).toBeNull()
    expect(button(banner, 'keep-both')).not.toBeNull()
    expect(button(banner, 'skip')).not.toBeNull()
    expect(banner.textContent).toContain(why)
    expect(banner.textContent).not.toContain('Recycle Bin')
  })

  // The mock has no links; Rust's own checks cover which answer a link gets.
  it('words a folder dropped onto a link as the host reports it', async () => {
    await start()
    host.copyClashes = () => Promise.resolve([{ name: 'keep.md', refusal: 'folder-onto-link' }])
    const banner = mount(CopyBanner)
    await dropOn(treeRow('/work/dest', 'folder'), ['/outside/keep.md'])
    expect(button(banner, 'replace')).toBeNull()
    expect(banner.textContent).toContain('A folder cannot replace a link')
  })

  it('offers Replace wherever the host refuses none, whatever the listing shows', async () => {
    await start({ files: MIXED })
    // A file onto a link to a folder: the listing calls it a folder, and the copy replaces it.
    host.copyClashes = () => Promise.resolve([{ name: 'sub' }])
    const banner = mount(CopyBanner)
    await dropOn(treeRow('/work/dest', 'folder'), ['/outside/Sub'])
    expect(button(banner, 'replace')).not.toBeNull()
  })

  it('asks about those names first, so Replace for all never reaches one', async () => {
    const banner = await open(['/outside/rep.md', '/other/skip.md', '/outside/keep.md'])
    expect(banner.textContent).toContain('skip.md already exists')
    button(banner, 'skip')?.click()
    await flush()
    expect(banner.textContent).toContain('rep.md')
    banner.querySelector<HTMLInputElement>('[data-apply-all]')?.click()
    await flush()
    button(banner, 'replace')?.click()
    await flush()
    expect(copyPrompt.value).toBeNull()
    expect(host.files.read('/work/dest/rep.md')).toBe('new rep')
    expect(host.files.read('/work/dest/keep.md')).toBe('new keep')
    expect(host.files.read('/work/dest/skip.md')).toBe('old skip')
    expect(toasts.last).toBeNull()
  })
})
