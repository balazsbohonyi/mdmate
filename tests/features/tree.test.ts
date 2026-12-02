// @vitest-environment jsdom
/**
 * The sidebar tree (P6-T1): ISC-97 (several roots), ISC-99 (a big folder draws few rows), ISC-580
 * (no file dimmed), ISC-132 (a file made elsewhere shows up) and ISC-192 and ISC-193 from the
 * page's side. The files live in the mock host, which keeps what Rust keeps: the roots, and the
 * rule that only a folder inside a root can be listed.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick, type App } from 'vue'
import { tooltipApp } from '../helpers/tooltips'
import { resetDocuments } from '@/documents/store'
import { BUILT_IN_HIDDEN_NAMES, cloneSettings, DEFAULT_SETTINGS, settings } from '@/lib/settings'
import {
  FALLBACK_VIEWPORT_HEIGHT,
  flatten,
  isMarkdownName,
  joinPath,
  keyAction,
  pathKeyer,
  placeKey,
  ROW_HEIGHT,
  visibleWindow,
  type Listing,
  type TreeRow,
} from '@/features/tree/model'
import { newFileIn, renameRow } from '@/features/tree/ops'
import FileTree from '@/features/tree/FileTree.vue'
import {
  cancelNaming,
  expandedFolderPaths,
  isHiddenByName,
  expandedPlaces,
  loadFolder,
  openFolderDialog,
  removeRootFolder,
  resetTree,
  restoreWorkspace,
  revealFolder,
  revealPath,
  scrollRequest,
  select,
  selectedPath,
  toggleFolder,
  treeRows,
  workspaceRoots,
} from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { findPane } from '@/workbench/splitTree'
import { resetWorkbench, tabRecord, workbenchLayout } from '@/workbench/store'
import { toasts } from '../helpers/toasts'

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** Lets every pending listing answer and the page draw what they brought. */
async function flush(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    await settle()
    await nextTick()
  }
}

const FILES: Record<string, string> = {
  '/work/notes/a.md': '# a\n',
  '/work/notes/b.md': '# b\n',
  '/work/notes/pic.png': 'png',
  '/work/notes/deep/c.md': '# c\n',
  '/work/readme.md': '# readme\n',
  '/work/Zeta.txt': 'z',
  '/other/x.md': '# x\n',
}

/** What a mouse over an element does to its tooltip trigger. */
async function hover(element: Element | null | undefined): Promise<void> {
  if (!element) throw new Error('nothing to hover')
  element.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }))
  await flush()
}
const hint = (): string | undefined =>
  document.body.querySelector('[data-hover-hint]')?.textContent?.trim()

let host: MockHost
let mounted: { app: App; root: HTMLElement } | undefined

function mountTree(): HTMLElement {
  const root = document.createElement('div')
  document.body.append(root)
  const app = tooltipApp(FileTree)
  app.mount(root)
  mounted = { app, root }
  return root
}

function names(): string[] {
  return treeRows.value.map((row) => `${'  '.repeat(row.depth)}${row.name}`)
}

beforeEach(() => {
  resetTree()
  resetDocuments()
  resetWorkbench()
  Object.assign(settings.workspace, cloneSettings(DEFAULT_SETTINGS).workspace)
})

afterEach(() => {
  mounted?.app.unmount()
  mounted?.root.remove()
  mounted = undefined
  setHost(undefined)
  resetTree()
})

function start(options: Parameters<typeof createMockHost>[0] = {}): MockHost {
  host = createMockHost({ files: FILES, ...options })
  setHost(host)
  return host
}

describe('the rows of the tree', () => {
  const keyOf = pathKeyer(true)
  const entries = (...list: [string, 'file' | 'folder'][]): Listing => ({
    entries: list.map(([name, kind]) => ({ name, kind })),
    error: null,
  })

  it('lists a root, then what is inside each open folder, with depth', () => {
    const open = new Map([
      [placeKey(keyOf, '/w', '/w'), '/w'],
      [placeKey(keyOf, '/w', '/w/sub'), '/w/sub'],
    ])
    const listings = new Map<string, Listing>([
      [keyOf('/w'), entries(['sub', 'folder'], ['a.md', 'file'])],
      [keyOf('/w/sub'), entries(['deep.md', 'file'])],
    ])
    const rows = flatten(['/w'], open, listings, keyOf)
    expect(rows.map((row) => [row.kind, row.name, row.depth])).toEqual([
      ['root', 'w', 0],
      ['folder', 'sub', 1],
      ['file', 'deep.md', 2],
      ['file', 'a.md', 1],
    ])
  })

  it('shows nothing under a folder that is closed', () => {
    const listings = new Map<string, Listing>([[keyOf('/w'), entries(['a.md', 'file'])]])
    const rows = flatten(['/w'], new Map(), listings, keyOf)
    expect(rows.map((row) => row.name)).toEqual(['w'])
    expect(rows[0]).toMatchObject({ kind: 'root', expanded: false })
  })

  it('says loading while an open folder has no listing, and why when it failed', () => {
    const open = new Map([[placeKey(keyOf, '/w', '/w'), '/w']])
    const loading = flatten(['/w'], open, new Map(), keyOf)
    expect(loading[1]).toMatchObject({ kind: 'note', name: 'Loading…', tone: 'muted' })
    const failed = flatten(
      ['/w'],
      open,
      new Map([[keyOf('/w'), { entries: null, error: 'access is not allowed' }]]),
      keyOf,
    )
    expect(failed[1]).toMatchObject({ kind: 'note', name: 'access is not allowed', tone: 'error' })
  })

  it('keeps the entries a folder had when a later listing fails', () => {
    const open = new Map([[placeKey(keyOf, '/w', '/w'), '/w']])
    const kept = flatten(
      ['/w'],
      open,
      new Map([
        [keyOf('/w'), { entries: [{ name: 'a.md', kind: 'file' as const }], error: 'gone' }],
      ]),
      keyOf,
    )
    expect(kept.map((row) => row.kind)).toEqual(['root', 'note', 'file'])
  })

  it('marks Markdown files and nothing else as Markdown', () => {
    for (const name of ['a.md', 'A.MD', 'x.markdown', 'y.mdown', 'z.mkd', 'w.mdx']) {
      expect(isMarkdownName(name), name).toBe(true)
    }
    for (const name of ['a.txt', 'md', '.md', 'a.md.bak', 'pic.png', 'noext']) {
      expect(isMarkdownName(name), name).toBe(false)
    }
  })

  it('joins a name to a folder with the separator the folder uses', () => {
    expect(joinPath('C:\\work', 'a.md')).toBe('C:\\work\\a.md')
    expect(joinPath('/work', 'a.md')).toBe('/work/a.md')
    expect(joinPath('C:\\', 'a.md')).toBe('C:\\a.md')
    expect(joinPath('/', 'a.md')).toBe('/a.md')
  })

  it('draws only the rows in view plus a margin', () => {
    expect(visibleWindow(0, 240, 10_000)).toEqual({ start: 0, end: 19 })
    const middle = visibleWindow(ROW_HEIGHT * 5000, 240, 10_000)
    expect(middle.start).toBe(5000 - 8)
    expect(middle.end - middle.start).toBeLessThan(40)
    expect(visibleWindow(0, 240, 3)).toEqual({ start: 0, end: 3 })
    expect(visibleWindow(-50, 240, 100).start).toBe(0)
  })
})

describe('names the tree hides (ISC-646, ISC-647)', () => {
  const PROJECT: Record<string, string> = {
    '/p/.git/config': 'c',
    '/p/.git/hooks/pre-commit': 'h',
    '/p/.idea/workspace.xml': 'x',
    '/p/.idea/todo-notes.md': '# todo\n',
    '/p/.vscode/settings.json': '{}',
    '/p/.github/workflows/ci.yml': 'y',
    '/p/.gitignore': 'dist\n',
    '/p/.env': 'A=1\n',
    '/p/Thumbs.db': 'db',
    '/p/node_modules/dep/index.js': 'j',
    '/p/src/.git/inner': 'nested',
    '/p/src/main.md': '# m\n',
    '/p/src/Thumbs.DB': 'db',
    '/p/readme.md': '# r\n',
  }

  async function open(roots: string[] = ['/p'], deep = ['/p', '/p/src']): Promise<void> {
    start({ files: PROJECT, roots })
    await restoreWorkspace([])
    for (const folder of deep)
      if (!expandedFolderPaths.value.includes(folder)) await toggleFolder(folder)
    await flush()
  }

  it('hides the default names at the top and at depth, files and folders alike, case aside', async () => {
    await open()
    expect(names()).toEqual([
      'p',
      '  .github',
      '  node_modules',
      '  src',
      '    main.md',
      '  .env',
      '  .gitignore',
      '  readme.md',
    ])
  })

  it('keeps what the list does not name: other dotfiles, node_modules, the files inside', async () => {
    await open()
    const shown = names().map((line) => line.trim())
    for (const name of ['.github', '.gitignore', '.env', 'node_modules', 'readme.md'])
      expect(shown, name).toContain(name)
    for (const name of ['.git', '.idea', '.vscode', 'Thumbs.db', 'Thumbs.DB'])
      expect(shown, name).not.toContain(name)
  })

  it('follows the setting live: a name added goes at once, a name taken out comes back', async () => {
    await open()
    settings.workspace.hiddenNames = [...settings.workspace.hiddenNames, 'README.MD']
    await nextTick()
    expect(names().map((line) => line.trim())).not.toContain('readme.md')
    settings.workspace.hiddenNames = settings.workspace.hiddenNames.filter(
      (name) => name !== '.git' && name !== 'README.MD',
    )
    await nextTick()
    const shown = names().map((line) => line.trim())
    expect(shown).toContain('.git')
    expect(shown).toContain('readme.md')
    expect(shown).not.toContain('.idea')
  })

  it('never hides a root, whatever its name, and still hides the names inside it', async () => {
    await open(['/p/.git', '/p'], ['/p/.git', '/p/.git/hooks'])
    const lines = names()
    expect(lines[0]).toBe('.git')
    expect(lines).toContain('  config')
    expect(lines).toContain('  hooks')
    expect(lines).toContain('    pre-commit')
    // The other root, /p, is open and lists its children, and its own child named .git is hidden there.
    expect(lines).toContain('p')
    expect(lines).toContain('  .github')
    expect(lines).toContain('  readme.md')
    expect(lines.filter((line) => line.trim() === '.git')).toEqual(['.git'])
  })

  it('lets go of a selected row that becomes hidden, and of one inside a hidden folder', async () => {
    await open()
    select('/p/src', '/p')
    expect(selectedPath.value).toBe('/p/src')
    settings.workspace.hiddenNames = [...settings.workspace.hiddenNames, 'SRC']
    await nextTick()
    expect(selectedPath.value).toBeNull()
    // A file inside the hidden folder goes with it.
    settings.workspace.hiddenNames = [...BUILT_IN_HIDDEN_NAMES]
    await nextTick()
    select('/p/src/main.md', '/p')
    settings.workspace.hiddenNames = [...settings.workspace.hiddenNames, 'src']
    await nextTick()
    expect(selectedPath.value).toBeNull()
  })

  it('keeps a selected row that stays visible when another name is hidden', async () => {
    await open()
    select('/p/readme.md', '/p')
    settings.workspace.hiddenNames = [...settings.workspace.hiddenNames, 'src']
    await nextTick()
    expect(selectedPath.value).toBe('/p/readme.md')
  })

  it('does not reveal a file inside a hidden folder: nothing is opened, selected or scrolled to', async () => {
    await open()
    const before = scrollRequest.value
    await revealPath('/p/.idea/todo-notes.md')
    await flush()
    expect(selectedPath.value).toBeNull()
    expect(scrollRequest.value).toBe(before)
    expect(expandedFolderPaths.value).not.toContain('/p/.idea')
    expect(toasts.last).toBeNull()
    // The same call on a file that is shown still reveals it.
    await revealPath('/p/src/main.md')
    expect(selectedPath.value).toBe('/p/src/main.md')
  })

  it('tells a hidden path from a shown one under a Windows root, with either slash, and never counts the root', () => {
    expect(isHiddenByName('C:\\p\\.git\\config', 'C:\\p')).toBe(true)
    expect(isHiddenByName('C:\\p\\src\\.IDEA\\x.md', 'C:\\p\\')).toBe(true)
    expect(isHiddenByName('C:/p/Thumbs.db', 'C:\\p')).toBe(true)
    expect(isHiddenByName('C:\\p\\src\\a.md', 'C:\\p')).toBe(false)
    expect(isHiddenByName('C:\\p\\.github\\ci.yml', 'C:\\p')).toBe(false)
    // The root's own name is never tested, only what is below it.
    expect(isHiddenByName('C:\\w\\.git', 'C:\\w\\.git')).toBe(false)
    expect(isHiddenByName('C:\\w\\.git\\a.md', 'C:\\w\\.git')).toBe(false)
    // A path outside the root is not this root's to hide.
    expect(isHiddenByName('C:\\other\\.git', 'C:\\p')).toBe(false)
  })

  it('hides by *.ext at any depth, files and folders alike, case aside, and live (ISC-816)', async () => {
    await open()
    settings.workspace.hiddenNames = [...BUILT_IN_HIDDEN_NAMES, '*.MD', '*.github']
    await nextTick()
    const shown = names().map((line) => line.trim())
    // `.github` ends in `.github`, so the pattern takes the folder with it.
    for (const name of ['readme.md', 'main.md', '.github']) expect(shown, name).not.toContain(name)
    for (const name of ['src', 'node_modules', '.env', '.gitignore'])
      expect(shown, name).toContain(name)
    expect(isHiddenByName('/p/src/main.md', '/p')).toBe(true)
    expect(isHiddenByName('/p/notes.md/a.txt', '/p')).toBe(true)
    expect(isHiddenByName('/p/mdx', '/p')).toBe(false)

    settings.workspace.hiddenNames = [...BUILT_IN_HIDDEN_NAMES]
    await nextTick()
    const back = names().map((line) => line.trim())
    for (const name of ['readme.md', 'main.md', '.github']) expect(back, name).toContain(name)
  })

  it('never hides a root by a pattern, and lets go of a row a pattern hides (ISC-816)', async () => {
    await open(['/p/.idea'], ['/p/.idea'])
    settings.workspace.hiddenNames = ['*.idea', '*.xml']
    await nextTick()
    expect(names()).toEqual(['.idea', '  todo-notes.md'])
    select('/p/.idea/todo-notes.md', '/p/.idea')
    settings.workspace.hiddenNames = ['*.md']
    await nextTick()
    expect(selectedPath.value).toBeNull()
    expect(isHiddenByName('/p/.idea', '/p/.idea')).toBe(false)
  })

  it('shows everything when the list is empty', async () => {
    settings.workspace.hiddenNames = []
    await open()
    const shown = names().map((line) => line.trim())
    for (const name of ['.git', '.idea', '.vscode', 'Thumbs.db'])
      expect(shown, name).toContain(name)
  })

  it('leaves the listing whole: the page asked for and got every entry, and so does the host', async () => {
    await open()
    const listed = (await host.listDir('/p')).map((entry) => entry.name)
    for (const name of ['.git', '.idea', '.vscode', '.github', 'Thumbs.db'])
      expect(listed, name).toContain(name)
    // Quick Open and the file index see a file inside a folder the tree hides.
    const found = await host.quickOpenQuery('todo-notes', 10)
    expect(JSON.stringify(found)).toContain('todo-notes')
  })

  it('does not change how many rows a hidden folder costs: a hidden folder is not opened or drawn', async () => {
    await open()
    const inside = (name: string): boolean =>
      treeRows.value.some((row) => row.path.split('/').includes(name))
    expect(inside('.git')).toBe(false)
    expect(inside('.idea')).toBe(false)
  })
})

describe('roots (ISC-97, ISC-192, ISC-193)', () => {
  it('shows two roots, each with its own files', async () => {
    start({ roots: ['/work', '/other'] })
    await restoreWorkspace([])
    await flush()
    expect(workspaceRoots.value).toEqual(['/work', '/other'])
    expect(names()).toEqual(['work', '  notes', '  readme.md', '  Zeta.txt', 'other', '  x.md'])
  })

  it('draws a folder that is a root and also inside another root once per place, and leaves no row behind when they close', async () => {
    start({ roots: ['/work', '/work/notes'] })
    await restoreWorkspace([])
    await flush()
    const root = mountTree()
    await flush()
    const drawn = (): string[] =>
      [...root.querySelectorAll<HTMLElement>('[role="treeitem"], [data-kind="note"]')].map(
        (row) => `${row.dataset.kind ?? ''}:${row.dataset.rowPath ?? row.textContent ?? ''}`,
      )
    const warnings: string[] = []
    const warn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '))
    }
    try {
      // /work/notes shows under /work and as a root of its own; both list a.md, b.md and deep.
      expect(drawn()).toHaveLength(treeRows.value.length)
      await toggleFolder('/work/notes/deep')
      await flush()
      expect(drawn()).toHaveLength(treeRows.value.length)
      // Close the first root, then the second: every row must go with them.
      root.querySelector<HTMLElement>('[data-kind="root"][data-row-path="/work"]')?.click()
      await flush()
      expect(drawn()).toHaveLength(treeRows.value.length)
      root.querySelector<HTMLElement>('[data-kind="root"][data-row-path="/work/notes"]')?.click()
      await flush()
      expect(treeRows.value.map((row) => row.name)).toEqual(['work', 'notes'])
      expect(drawn()).toEqual(['root:/work', 'root:/work/notes'])
    } finally {
      console.warn = warn
    }
    expect(warnings.filter((text) => text.includes('Duplicate keys'))).toEqual([])
  })

  describe('a folder that is a root and also inside another root keeps a state per place', () => {
    const OUTER = '/work'
    const INNER = '/work/notes'
    const place = (root: string, path: string, kind?: string): string =>
      `[data-row-root="${root}"][data-row-path="${path}"]${kind === undefined ? '' : `[data-kind="${kind}"]`}`
    const rowsAt = (root: string, path: string): TreeRow[] =>
      treeRows.value.filter((row) => row.root === root && row.path === path)

    async function mounted2(): Promise<HTMLElement> {
      start({ roots: [OUTER, INNER] })
      await restoreWorkspace([])
      await flush()
      const tree = mountTree()
      await flush()
      return tree
    }

    it('opens a folder under one root and leaves the other copy closed', async () => {
      const tree = await mounted2()
      // Under /work the folder is closed; as a root of its own it is open and lists its files.
      expect(rowsAt(OUTER, INNER)[0]).toMatchObject({ kind: 'folder', expanded: false })
      expect(rowsAt(INNER, INNER)[0]).toMatchObject({ kind: 'root', expanded: true })
      tree.querySelector<HTMLElement>(place(OUTER, INNER, 'folder'))?.click()
      await flush()
      expect(rowsAt(OUTER, `${INNER}/a.md`)).toHaveLength(1)
      // Opening `deep` as a child of the root copy does not open it under /work.
      tree.querySelector<HTMLElement>(place(INNER, `${INNER}/deep`))?.click()
      await flush()
      expect(rowsAt(INNER, `${INNER}/deep/c.md`)).toHaveLength(1)
      expect(rowsAt(OUTER, `${INNER}/deep/c.md`)).toHaveLength(0)
      // Closing it again, and closing the root copy, leaves the /work copy as it was.
      tree.querySelector<HTMLElement>(place(INNER, INNER, 'root'))?.click()
      await flush()
      expect(rowsAt(INNER, `${INNER}/a.md`)).toHaveLength(0)
      expect(rowsAt(OUTER, `${INNER}/a.md`)).toHaveLength(1)
    })

    it('selects one copy only, and no id appears twice', async () => {
      const tree = await mounted2()
      tree.querySelector<HTMLElement>(place(OUTER, INNER, 'folder'))?.click()
      await flush()
      tree.querySelector<HTMLElement>(place(INNER, `${INNER}/a.md`))?.click()
      await flush()
      const selected = [...tree.querySelectorAll<HTMLElement>('[aria-selected="true"]')]
      expect(selected).toHaveLength(1)
      expect(selected[0]?.dataset.rowRoot).toBe(INNER)
      const ids = [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')].map((row) => row.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(tree.querySelector('[role="tree"]')?.getAttribute('aria-activedescendant')).toBe(
        selected[0]?.id,
      )
    })

    it('moves from the second copy to the row after it, not after the first copy', async () => {
      await mounted2()
      await toggleFolder(INNER, OUTER)
      await flush()
      const rows = treeRows.value
      const at = rows.findIndex((row) => row.root === INNER && row.path === `${INNER}/a.md`)
      expect(keyAction(rows, `${INNER}/a.md`, 'ArrowDown', INNER)).toMatchObject({
        kind: 'select',
        path: rows[at + 1]?.path,
        root: INNER,
      })
      expect(keyAction(rows, `${INNER}/a.md`, 'ArrowUp', INNER)).toMatchObject({
        kind: 'select',
        path: rows[at - 1]?.path,
        root: INNER,
      })
    })

    it('turns only the row that was chosen into a name box on rename', async () => {
      const tree = await mounted2()
      await toggleFolder(INNER, OUTER)
      await flush()
      await renameRow(`${INNER}/a.md`, INNER)
      await flush()
      expect(tree.querySelectorAll('[data-name-input]')).toHaveLength(1)
      expect(
        tree.querySelector(place(INNER, `${INNER}/a.md`))?.querySelector('[data-name-input]'),
      ).not.toBeNull()
    })

    it('puts the box for a new file under the copy it was asked for', async () => {
      await mounted2()
      await newFileIn(OUTER)
      await flush()
      const boxes = treeRows.value.filter((row) => row.kind === 'new')
      expect(boxes).toHaveLength(1)
      expect(boxes[0]).toMatchObject({ root: OUTER })
      cancelNaming()
      await newFileIn(INNER, INNER)
      await flush()
      const second = treeRows.value.filter((row) => row.kind === 'new')
      expect(second).toHaveLength(1)
      expect(second[0]).toMatchObject({ root: INNER })
    })

    it('remembers which copies are open', async () => {
      await mounted2()
      await toggleFolder(INNER, OUTER)
      await flush()
      expect(expandedPlaces.value).toEqual(
        expect.arrayContaining([
          { root: OUTER, path: OUTER },
          { root: INNER, path: INNER },
          { root: OUTER, path: INNER },
        ]),
      )
      // A session from before places existed lists bare paths; each opens under every root holding it.
      resetTree()
      start({ roots: [OUTER, INNER] })
      await restoreWorkspace([`${INNER}/deep`])
      await flush()
      expect(rowsAt(OUTER, `${INNER}/deep`)).toHaveLength(0)
      expect(expandedPlaces.value).toEqual(
        expect.arrayContaining([
          { root: OUTER, path: `${INNER}/deep` },
          { root: INNER, path: `${INNER}/deep` },
        ]),
      )
      // A session that lists places opens exactly those.
      resetTree()
      start({ roots: [OUTER, INNER] })
      await restoreWorkspace([], [{ root: INNER, path: `${INNER}/deep` }])
      await flush()
      expect(expandedPlaces.value).toContainEqual({ root: INNER, path: `${INNER}/deep` })
      expect(expandedPlaces.value).not.toContainEqual({ root: OUTER, path: `${INNER}/deep` })
    })
  })

  it('adds the folder the dialog returns, open, and does not add it twice', async () => {
    start({ pickFolder: () => '/work' })
    await restoreWorkspace([])
    await openFolderDialog()
    await flush()
    expect(workspaceRoots.value).toEqual(['/work'])
    expect(treeRows.value.map((row) => row.name)).toContain('readme.md')
    await openFolderDialog()
    expect(workspaceRoots.value).toEqual(['/work'])
  })

  it('a cancelled dialog changes nothing', async () => {
    start({ pickFolder: () => null })
    await restoreWorkspace([])
    await openFolderDialog()
    expect(workspaceRoots.value).toEqual([])
    expect(toasts.last).toBeNull()
  })

  it('a folder that does not exist is reported, not added', async () => {
    start({ pickFolder: () => '/nowhere' })
    await restoreWorkspace([])
    await openFolderDialog()
    expect(workspaceRoots.value).toEqual([])
    expect(toasts.last).toMatch(/does not exist/)
  })

  it('removing a root takes its rows away and revokes the host side', async () => {
    start({ roots: ['/work', '/other'] })
    await restoreWorkspace([])
    await flush()
    await removeRootFolder('/work')
    expect(workspaceRoots.value).toEqual(['/other'])
    expect(names()).toEqual(['other', '  x.md'])
    expect(host.roots).toEqual(['/other'])
    await expect(host.listDir('/work/notes')).rejects.toMatchObject({ kind: 'not-allowed' })
  })

  it('removing a root forgets its open folders and its selection', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    await toggleFolder('/work/notes')
    selectedPath.value = '/work/notes/a.md'
    expect(expandedFolderPaths.value).toContain('/work/notes')
    await removeRootFolder('/work')
    expect(expandedFolderPaths.value).toEqual([])
    expect(selectedPath.value).toBeNull()
  })

  it('leaves the roots alone when the host refuses to remove one', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await removeRootFolder('/not-a-root')
    expect(workspaceRoots.value).toEqual(['/work'])
    expect(toasts.last).toMatch(/not a workspace folder/)
  })
})

describe('open folders and changes (ISC-132)', () => {
  it('lists a folder when it opens and hides its rows when it closes', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    expect(names()).not.toContain('    a.md')
    await toggleFolder('/work/notes')
    await flush()
    expect(names()).toContain('    a.md')
    expect(names()).toContain('    deep')
    await toggleFolder('/work/notes')
    expect(names()).not.toContain('    a.md')
  })

  it('shows a file another program created in an open folder', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    expect(host.watchedFolders()).toEqual(['/work'])
    host.files.write('/work/fresh.md', '# fresh\n')
    await flush()
    expect(names()).toContain('  fresh.md')
  })

  it('shows a file another program deleted, and a new folder', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    host.files.delete('/work/readme.md')
    host.files.mkdir('/work/empty')
    await flush()
    expect(names()).not.toContain('  readme.md')
    expect(names()).toContain('  empty')
  })

  it('does not hear about a folder that is closed, and watches exactly the open ones', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    await toggleFolder('/work/notes')
    await flush()
    expect([...host.watchedFolders()].sort()).toEqual(['/work', '/work/notes'])
    await toggleFolder('/work/notes')
    await flush()
    expect(host.watchedFolders()).toEqual(['/work'])
    host.files.write('/work/notes/late.md', 'x')
    await flush()
    expect(names()).not.toContain('    late.md')
    await toggleFolder('/work/notes')
    await flush()
    expect(names()).toContain('    late.md')
  })

  it('lets the newest listing win when two answers cross', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    const slow = host.listDir.bind(host)
    let release: (() => void) | undefined
    host.listDir = async (path) => {
      const listed = await slow(path)
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return listed
    }
    const first = loadFolder('/work')
    await settle()
    const stale = release
    host.listDir = slow
    host.files.write('/work/newer.md', 'x')
    await loadFolder('/work')
    stale?.()
    await first
    await flush()
    expect(names()).toContain('  newer.md')
  })

  it('shows the reason when a folder cannot be listed, and keeps what it showed', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    await toggleFolder('/work/notes')
    await flush()
    expect(names()).toContain('    a.md')
    host.listDir = () => Promise.reject(new Error('the folder is locked'))
    await loadFolder('/work/notes')
    await flush()
    expect(names()).toContain('    a.md')
    const note = treeRows.value.find((row) => row.kind === 'note')
    expect(note?.name).toContain('the folder is locked')
    expect(note).toMatchObject({ tone: 'error' })
  })

  it('restores the open folders it is told about, only inside roots', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace(['/work/notes', '/other/elsewhere', '/etc'])
    await flush()
    expect(expandedFolderPaths.value).toEqual(['/work', '/work/notes'])
    expect(names()).toContain('    a.md')
  })
})

describe('the drawn tree (ISC-99, ISC-580)', () => {
  it('draws fewer than 200 rows for a folder of 10,000 files, and other rows as you scroll', async () => {
    const many: Record<string, string> = {}
    for (let index = 0; index < 10_000; index++)
      many[`/big/note-${String(index).padStart(5, '0')}.md`] = ''
    start({ files: many, roots: ['/big'] })
    await restoreWorkspace([])
    await flush()
    expect(treeRows.value).toHaveLength(10_001)
    const root = mountTree()
    await flush()
    const rows = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')]
    expect(rows().length).toBeGreaterThan(0)
    expect(rows().length).toBeLessThan(200)
    expect(rows()[0]?.textContent).toContain('big')

    const scroller = root.querySelector<HTMLElement>('[data-file-tree]')
    if (scroller === null) throw new Error('no tree')
    scroller.scrollTop = ROW_HEIGHT * 7000
    scroller.dispatchEvent(new Event('scroll'))
    await flush()
    expect(rows().length).toBeLessThan(200)
    expect(rows().some((row) => row.textContent?.includes('note-07000.md'))).toBe(true)
    expect(rows().some((row) => row.textContent?.includes('note-00001.md'))).toBe(false)
  })

  it.each([
    // The folder's row and its five files fit, so the last of them ends at the bottom edge.
    ['all of what it holds', 5, 1006 * ROW_HEIGHT - FALLBACK_VIEWPORT_HEIGHT],
    // Too many to fit: the folder's row goes to the top.
    ['its row at the top', 100, 1000 * ROW_HEIGHT],
  ])('scrolls to a revealed folder showing %s (ISC-920)', async (_name, held, wanted) => {
    const files: Record<string, string> = {}
    for (let index = 0; index < 999; index++)
      files[`/big/a${String(index).padStart(4, '0')}/x`] = ''
    for (let index = 0; index < held; index++)
      files[`/big/m/note-${String(index).padStart(3, '0')}.md`] = ''
    for (let index = 0; index < 50; index++)
      files[`/big/z-${String(index).padStart(2, '0')}.md`] = ''
    start({ files, roots: ['/big'] })
    await restoreWorkspace([])
    await flush()
    const root = mountTree()
    await flush()
    const scroller = root.querySelector<HTMLElement>('[data-file-tree]')
    if (scroller === null) throw new Error('no tree')
    await revealFolder('/big/m')
    await flush()
    expect(selectedPath.value).toBe('/big/m')
    expect(expandedFolderPaths.value).toContain('/big/m')
    expect(scroller.scrollTop).toBe(wanted)
  })

  it('draws a row per entry for a small folder, in the listing order', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    const root = mountTree()
    await flush()
    const shown = [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')].map((row) =>
      row.textContent?.trim(),
    )
    expect(shown).toEqual(['work', 'notes', 'readme.md', 'Zeta.txt'])
  })

  it("shows a row's path in the shadcn tooltip, and no native title (ISC-222)", async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    const root = mountTree()
    await flush()
    const row = [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')].find(
      (el) => el.textContent?.trim() === 'readme.md',
    )
    expect(row?.hasAttribute('title')).toBe(false)
    expect(hint()).toBeUndefined()
    await hover(row)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(hint()).toBeUndefined() // a tree row waits 1 s (ISC-224)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(hint()).toContain('/work/readme.md')
  }, 10_000)

  it('draws every file the same, Markdown or not: none is dimmed (ISC-580)', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await toggleFolder('/work/notes')
    await flush()
    const root = mountTree()
    await flush()
    const rowFor = (text: string): HTMLElement => {
      const found = [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')].find(
        (row) => row.textContent?.trim() === text,
      )
      if (found === undefined) throw new Error(`no row ${text}`)
      return found
    }
    const before = rowFor('a.md').className
    for (const name of ['a.md', 'pic.png', 'Zeta.txt']) {
      expect(rowFor(name).className, name).not.toContain('text-muted-foreground')
      expect(rowFor(name).className, name).not.toContain('opacity')
      // Same classes apart from what makes the row itself (selection, position).
      expect(rowFor(name).className, name).toBe(before)
    }
    expect(rowFor('notes').className).not.toContain('opacity')
  })

  it('opens a file in a tab when its row is clicked: Markdown, text and image alike (ISC-106, ISC-107)', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await toggleFolder('/work/notes')
    await flush()
    const root = mountTree()
    await flush()
    const click = async (path: string): Promise<void> => {
      root.querySelector<HTMLElement>(`[data-row-path="${path}"]`)?.click()
      await flush()
    }
    const kinds = (): string[] => {
      const layout = workbenchLayout.value
      return (findPane(layout, layout.activePane)?.tabs ?? []).map(
        (tab) => tabRecord(tab)?.kind ?? 'none',
      )
    }
    await click('/work/notes/a.md')
    await click('/work/Zeta.txt')
    await click('/work/notes/pic.png')
    expect(kinds()).toEqual(['markdown', 'text', 'image'])
  })

  it('opens a folder when its row is clicked', async () => {
    start({ roots: ['/work'] })
    await restoreWorkspace([])
    await flush()
    const root = mountTree()
    await flush()
    const notes = root.querySelector<HTMLElement>('[data-row-path="/work/notes"]')
    notes?.click()
    await flush()
    expect(root.querySelector('[data-row-path="/work/notes/a.md"]')).not.toBeNull()
    expect(selectedPath.value).toBe('/work/notes')
  })
})
