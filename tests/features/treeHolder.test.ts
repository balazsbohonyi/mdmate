// @vitest-environment jsdom
/**
 * A folder that is, or holds, a workspace folder. A rename, a move, a delete or a replacing copy of
 * it would take the workspace folder along: the host refuses (ISC-831), the tree's menu does not
 * offer what it would refuse (ISC-832), and the keys and a drag say why (ISC-833).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick, type App } from 'vue'
import { tooltipApp } from '../helpers/tooltips'
import { toasts } from '../helpers/toasts'
import { resetDocuments } from '@/documents/store'
import FileTree from '@/features/tree/FileTree.vue'
import { deletePrompt, moveProblem, moveRow, moveRows } from '@/features/tree/ops'
import { naming, resetTree, restoreWorkspace, toggleFolder } from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { resetWorkbench } from '@/workbench/store'

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
async function flush(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    await settle()
    await nextTick()
  }
}

const FILES: Record<string, string> = {
  '/work/a.md': 'a',
  '/work/b.md': 'b',
  '/work/dest/x.md': 'x',
  '/work/holder/note.md': 'note',
  '/work/holder/inner/in.md': 'in',
  '/outside/holder/new.md': 'new',
  '/outside/inner/new.md': 'new',
}
const KEPT = '/work/holder/inner/in.md'

let host: MockHost
let mounted: { app: App; root: HTMLElement } | undefined

beforeEach(async () => {
  resetTree()
  resetDocuments()
  resetWorkbench()
  host = createMockHost({ files: FILES, roots: ['/work', '/work/holder/inner'] })
  setHost(host)
  await restoreWorkspace([])
  await toggleFolder('/work/holder', '/work')
  await flush()
})

afterEach(() => {
  mounted?.app.unmount()
  mounted?.root.remove()
  mounted = undefined
  document.body.innerHTML = ''
  setHost(undefined)
  resetTree()
})

describe('the host refuses (ISC-831)', () => {
  it('a rename and a move of a folder that holds a workspace folder', async () => {
    const refused = { kind: 'invalid' }
    await expect(host.renameEntry('/work/holder', 'kept')).rejects.toMatchObject(refused)
    await expect(host.moveEntry('/work/holder', '/work/dest')).rejects.toMatchObject(refused)
    expect(host.files.has(KEPT)).toBe(true)
  })

  it.each([
    ['a folder that holds one', '/outside/holder', '/work'],
    ['a workspace folder itself', '/outside/inner', '/work/holder'],
  ])('a copy that would replace %s', async (_what, source, into) => {
    host.simulateDrop([source])
    const name = source.slice(source.lastIndexOf('/') + 1)
    const report = await host.copyDropped(into, [source], [{ name, answer: 'replace' }])
    expect(report.copied).toEqual([])
    expect(report.failed.map((failure) => failure.name)).toEqual([name])
    expect(report.failed[0]?.message).toContain('workspace folder')
    expect(host.files.has(KEPT)).toBe(true)
    expect(host.recycled).toEqual([])
  })
})

describe('what the tree offers (ISC-832, ISC-833)', () => {
  let root: HTMLElement

  beforeEach(async () => {
    const element = document.createElement('div')
    document.body.append(element)
    const app = tooltipApp(FileTree)
    app.mount(element)
    mounted = { app, root: element }
    root = element
    await flush()
  })

  /** The row of a path as it stands under the outer root. */
  function row(path: string): HTMLElement {
    const found = root.querySelector<HTMLElement>(
      `[data-row-path="${path}"][data-row-root="/work"]`,
    )
    if (found === null) throw new Error(`no row ${path}`)
    return found
  }

  async function pick(...paths: string[]): Promise<void> {
    for (const [index, path] of paths.entries()) {
      row(path).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: index > 0 }))
      await flush()
    }
  }

  async function menuOn(...paths: string[]): Promise<string[]> {
    await pick(...paths)
    row(paths.at(-1) ?? '').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }),
    )
    await flush()
    return [...document.body.querySelectorAll<HTMLElement>('[role=menuitem]')].map((item) =>
      item.textContent.replace(/\s+/g, ' ').trim(),
    )
  }

  async function press(key: string, shiftKey = false): Promise<void> {
    root
      .querySelector('[data-file-tree]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }))
    await flush()
  }

  const risky = (items: string[]): string[] => items.filter((item) => /^(Rename|Delete)/.test(item))

  it.each([
    ['a folder that holds a workspace folder', '/work/holder'],
    ['a workspace folder seen inside another', '/work/holder/inner'],
  ])('offers no Rename and no Delete on %s', async (_what, path) => {
    const items = await menuOn(path)
    expect(items).toContain('New File')
    expect(risky(items)).toEqual([])
  })

  it('keeps Rename and both deletes on any other folder', async () => {
    expect(risky(await menuOn('/work/dest'))).toHaveLength(3)
  })

  it('opens no menu on a selection with such a folder and one file', async () => {
    expect(await menuOn('/work/holder', '/work/a.md')).toEqual([])
  })

  it('offers Open All alone on a selection with such a folder and two files', async () => {
    expect(await menuOn('/work/holder', '/work/a.md', '/work/b.md')).toEqual(['Open All Enter'])
  })

  it.each([
    ['alone', ['/work/holder']],
    ['among files', ['/work/a.md', '/work/holder']],
  ])('warns on Delete and Shift+Delete with it %s, and asks nothing', async (_what, paths) => {
    await pick(...paths)
    await press('Delete')
    await press('Delete', true)
    expect(toasts.all.map((toast) => toast.level)).toEqual(['warning', 'warning'])
    expect(toasts.last).toContain('holds a workspace folder')
    expect(deletePrompt.value).toBeNull()
    expect(host.recycled).toEqual([])
  })

  it('warns on F2 and opens no name box', async () => {
    await pick('/work/holder')
    await press('F2')
    expect(naming.value).toBeNull()
    expect(toasts.lastLevel).toBe('warning')
    expect(toasts.last).toContain('holds a workspace folder')
  })

  it('takes no drag: the move is refused with a warning before the host is asked', async () => {
    let asked = 0
    const real = host.moveEntry.bind(host)
    host.moveEntry = (path, into) => {
      asked++
      return real(path, into)
    }
    expect(moveProblem('/work/holder', '/work/dest')).not.toBeNull()
    expect(moveProblem('/work/holder/inner', '/work/dest')).not.toBeNull()
    expect(moveProblem('/work/a.md', '/work/dest')).toBeNull()
    await moveRow('/work/holder', '/work/dest')
    expect(toasts.lastLevel).toBe('warning')
    expect(asked).toBe(0)
    await moveRows(['/work/holder', '/work/a.md'], '/work/dest')
    expect(host.files.has('/work/dest/a.md')).toBe(true)
    expect(host.files.has(KEPT)).toBe(true)
    expect(toasts.last).toContain('Moved 1 of 2')
  })
})
