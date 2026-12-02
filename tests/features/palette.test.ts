// @vitest-environment jsdom
// ISC-130 and ISC-131: the file picker (Ctrl+P) and the command palette (Ctrl+Shift+P), driven from
// the keyboard alone, the way a user would, against the browser stand-in for the host.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, type App } from 'vue'
import { activeDocument, openInActivePane, resetDocuments } from '@/documents/store'
import PaletteHost from '@/features/palette/PaletteHost.vue'
import { indexStatus } from '@/features/index/status'
import { commandRows, fileRow, segments } from '@/features/palette/rows'
import { closePalette, paletteMode } from '@/features/palette/state'
import { resetSettingsState } from '@/features/settings/store'
import { loadThemes, resetThemesState } from '@/features/themes/store'
import { cloneSettings, DEFAULT_SETTINGS, resetSettings, settings } from '@/lib/settings'
import { setHost } from '@/platform'
import { IDLE_INDEX } from '@/platform/indexStatus'
import {
  createMockHost,
  MOCK_SETTINGS_FILE,
  MOCK_THEMES_FOLDER,
  type MockHost,
} from '@/platform/mock'
import FileTree from '@/features/tree/FileTree.vue'
import { fileIconFor } from '@/features/tree/fileIcons'
import {
  expandedFolderPaths,
  resetTree,
  restoreWorkspace,
  scrollRequest,
  selectedPath,
} from '@/features/tree/store'
import { clearCommands, registerCommand, setKeybindingOverrides } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { installKeybindings } from '@/workbench/keyboard'
import {
  resetSidebar,
  showSidebar,
  sidebarPanel,
  sidebarVisible,
  toggleSidebar,
} from '@/workbench/sidebar'
import { resetWorkbench } from '@/workbench/store'
import { parseJsonc } from '../helpers/jsonc'
import { toasts } from '../helpers/toasts'
import { tooltipApp } from '../helpers/tooltips'

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function flush(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    await settle()
    await nextTick()
  }
}

const FILES: Record<string, string> = {
  '/work/readme.md': '# readme\n',
  '/work/notes/plan.md': '# plan\n',
  '/work/notes/idea.md': '# idea\n',
  '/work/docs/planning/roadmap.md': '# roadmap\n',
  '/work/.git/config': '[core]\n',
}

let host: MockHost
let mounted: { app: App; root: HTMLElement } | undefined
let removeKeys: (() => void) | undefined
let removeCommands: (() => void) | undefined

/** What AppShell does: the picker exists while a mode is set, and a new mode is a new picker. */
const Shell = defineComponent({
  setup: () => () =>
    paletteMode.value === null
      ? null
      : h(PaletteHost, { key: paletteMode.value, mode: paletteMode.value }),
})

function mountShell(): HTMLElement {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(Shell)
  app.mount(root)
  mounted = { app, root }
  return root
}

async function start(files: Record<string, string> = FILES, nextHost?: MockHost): Promise<void> {
  host = nextHost ?? createMockHost({ files, roots: ['/work'] })
  setHost(host)
  removeCommands = registerDefaultCommands()
  removeKeys = installKeybindings(window, 'other')
  mountShell()
  await flush()
}

beforeEach(() => {
  resetDocuments()
  resetWorkbench()
  paletteMode.value = null
})

afterEach(() => {
  paletteMode.value = null
  removeKeys?.()
  removeCommands?.()
  clearCommands()
  mounted?.app.unmount()
  mounted?.root.remove()
  mounted = undefined
  removeKeys = undefined
  removeCommands = undefined
  setHost(undefined)
  document.body.innerHTML = ''
})

const input = (): HTMLInputElement | null => document.querySelector('[data-palette-input]')
/** A row as it reads: the name, then the folder or shortcut, with the gap the page draws. */
const rowText = (row: Element): string =>
  [...row.children]
    .map((part) => (part.textContent ?? '').trim())
    .filter((part) => part !== '')
    .join(' ')
const rowsText = (): string[] => [...document.querySelectorAll('[data-palette-row]')].map(rowText)
const selectedText = (): string => {
  const row = document.querySelector('[data-palette-row][aria-selected="true"]')
  return row === null ? '' : rowText(row)
}

/** Presses a key where the user's focus is: the box of the open picker, or the page. */
function press(
  props: { key: string; code?: string; ctrlKey?: boolean; shiftKey?: boolean },
  on: EventTarget = input() ?? document.body,
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    code: '',
    bubbles: true,
    cancelable: true,
    ...props,
  })
  on.dispatchEvent(event)
  return event
}

async function type(text: string): Promise<void> {
  const box = input()
  if (box === null) throw new Error('no picker is open')
  box.value = text
  box.dispatchEvent(new Event('input', { bubbles: true }))
  await flush()
}

const ctrlP = { key: 'p', code: 'KeyP', ctrlKey: true }
const ctrlShiftP = { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }

describe('Ctrl+P finds a file by a partial name (ISC-130)', () => {
  it('opens from the key, lists the files, and takes typing without a click', async () => {
    await start()
    expect(input()).toBeNull()
    press(ctrlP, document.body)
    await flush()
    expect(paletteMode.value).toBe('files')
    expect(document.activeElement).toBe(input())
    // The index lists every file of the open folder but what is inside `.git`.
    expect(rowsText().some((row) => row.includes('config'))).toBe(false)
    expect(rowsText()).toHaveLength(4)
  })

  it('finds a file from a few letters of its name and opens it with Enter', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    // Letters no folder has in order: `pln` alone would also find the folder `planning`.
    await type('pln.md')
    expect(rowsText()[0]).toBe('plan.md notes')
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(activeDocument()?.path).toBe('/work/notes/plan.md')
  })

  it('finds a file by a letter pattern that reaches into its folder', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    await type('planroad')
    expect(rowsText()).toEqual(['roadmap.md docs/planning'])
  })

  it('moves with the arrow keys, wraps at both ends, and opens the one it is on', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    await type('md')
    const all = rowsText()
    expect(all.length).toBeGreaterThan(2)
    expect(selectedText()).toBe(all[0])
    press({ key: 'ArrowDown' })
    await flush()
    expect(selectedText()).toBe(all[1])
    press({ key: 'ArrowUp' })
    press({ key: 'ArrowUp' })
    await flush()
    expect(selectedText()).toBe(all.at(-1))
    press({ key: 'ArrowDown' })
    await flush()
    expect(selectedText()).toBe(all[0])
    press({ key: 'ArrowDown' })
    press({ key: 'Enter' })
    await flush()
    const opened = activeDocument()?.path ?? ''
    expect(all[1]?.startsWith(opened.split('/').pop() ?? '?')).toBe(true)
  })

  it('marks the letters that matched', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    await type('pl')
    const first = document.querySelector('[data-palette-row]')
    expect([...(first?.querySelectorAll('b') ?? [])].map((mark) => mark.textContent)).toEqual([
      'pl',
    ])
  })

  it('names a file it cannot open in a toast (ISC-809)', async () => {
    await start({ ...FILES, '/work/pack.zip': 'z' })
    press(ctrlP, document.body)
    await flush()
    await type('pack')
    press({ key: 'Enter' })
    await flush()
    expect(toasts.last).toBe(
      'Could not open /work/pack.zip: pack.zip is not a text file, so mdmate cannot open it',
    )
    expect(activeDocument()).toBeUndefined()
  })

  it('says so when nothing matches, and Enter then does nothing', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    await type('zzzq')
    expect(rowsText()).toEqual([])
    expect(document.querySelector('[data-palette-summary]')?.textContent).toContain(
      'No file or folder matches',
    )
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBe('files')
  })

  it('says so when the open folders hold no files', async () => {
    await start({}, createMockHost({ files: {}, roots: [] }))
    press(ctrlP, document.body)
    await flush()
    expect(document.querySelector('[data-palette-summary]')?.textContent).toContain('no files')
  })

  it('shows how many files matched when more than the best are listed', async () => {
    const many: Record<string, string> = {}
    for (let i = 0; i < 60; i++) many[`/work/n${String(i).padStart(2, '0')}.md`] = 'x\n'
    await start(many)
    press(ctrlP, document.body)
    await flush()
    await type('n')
    expect(rowsText()).toHaveLength(50)
    expect(document.querySelector('[data-palette-footer]')?.textContent).toContain('50 of 60 files')
  })

  it('shows the answer to the last thing typed, not a slower one to an earlier thing', async () => {
    host = createMockHost({ files: FILES, roots: ['/work'] })
    const fast = host.quickOpenQuery.bind(host)
    let releaseSlow: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })
    const patched: MockHost = Object.assign(host, {
      async quickOpenQuery(query: string, limit: number) {
        const answer = await fast(query, limit)
        // The answer to "p" is held back until the answer to "idea" is already on screen.
        if (query === 'p') await held
        return answer
      },
    })
    await start(FILES, patched)
    press(ctrlP, document.body)
    await flush()
    await type('p')
    await type('idea')
    expect(rowsText()).toEqual(['idea.md notes'])
    releaseSlow()
    await flush()
    expect(rowsText()).toEqual(['idea.md notes'])
  })

  it('opens with the index answer and never asks the host to read the folders again', async () => {
    const asked: string[] = []
    const patched: MockHost = Object.assign(createMockHost({ files: FILES, roots: ['/work'] }), {
      quickOpenQuery: (query: string) => {
        asked.push(query)
        return Promise.resolve({
          folders: [],
          items: [{ path: '/work/a.md', rel: 'a.md', nameStart: 0, matches: [] }],
          total: 1,
          indexed: 1,
          truncated: false,
        })
      },
    })
    await start(FILES, patched)
    press(ctrlP, document.body)
    await flush()
    expect(rowsText()).toEqual(['a.md'])
    // One question on open, and the host has nothing to rebuild with.
    expect(asked).toEqual([''])
    expect('quickOpenRefresh' in patched).toBe(false)
  })

  it('asks again while a folder is read for the first time, and keeps the row the user is on', async () => {
    let names = ['a.md', 'b.md']
    const patched: MockHost = Object.assign(createMockHost({ files: FILES, roots: ['/work'] }), {
      quickOpenQuery: () =>
        Promise.resolve({
          folders: [],
          items: names.map((name) => ({
            path: '/work/' + name,
            rel: name,
            nameStart: 0,
            matches: [],
          })),
          total: names.length,
          indexed: names.length,
          truncated: false,
        }),
    })
    await start(FILES, patched)
    press(ctrlP, document.body)
    await flush()
    press({ key: 'ArrowDown' })
    await flush()
    expect(selectedText()).toBe('b.md')
    names = ['a.md', 'b.md', 'c.md']
    indexStatus.value = { indexing: true, percent: 40, cut: [] }
    await flush()
    expect(rowsText()).toEqual(['a.md', 'b.md', 'c.md'])
    expect(selectedText()).toBe('b.md')
    indexStatus.value = IDLE_INDEX
  })

  it('shows a failed search instead of an empty list', async () => {
    host = createMockHost({ files: FILES, roots: ['/work'] })
    const broken: MockHost = Object.assign(host, {
      quickOpenQuery: () => Promise.reject(new Error('disk gone')),
    })
    await start(FILES, broken)
    press(ctrlP, document.body)
    await flush()
    expect(document.querySelector('[data-palette-summary]')?.textContent).toContain('disk gone')
  })
})

describe('Ctrl+Shift+P runs a command by name (ISC-131)', () => {
  it('lists the registered commands with their shortcuts, without the palette commands', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    expect(paletteMode.value).toBe('commands')
    const all = rowsText()
    expect(all).toContain('Toggle Sidebar Ctrl+Shift+B')
    expect(all).toContain('Open Folder... Ctrl+Shift+O')
    expect(all.some((row) => row.startsWith('Go to File'))).toBe(false)
    expect(all.some((row) => row.startsWith('Show Command Palette'))).toBe(false)
  })

  it('finds a command from a few letters of its name and runs it with Enter', async () => {
    await start()
    const before = (await import('@/workbench/sidebar')).sidebarVisible.value
    press(ctrlShiftP, document.body)
    await flush()
    await type('tgsid')
    expect(rowsText()[0]).toBe('Toggle Sidebar Ctrl+Shift+B')
    press({ key: 'Enter' })
    await flush()
    expect((await import('@/workbench/sidebar')).sidebarVisible.value).toBe(!before)
    expect(paletteMode.value).toBeNull()
  })

  it('closes the palette before the command runs', async () => {
    await start()
    let openWhenRun: string | null | undefined
    registerCommand({
      id: 'test.probe',
      title: 'Probe Order',
      group: 'App',
      run: () => {
        openWhenRun = paletteMode.value
      },
    })
    press(ctrlShiftP, document.body)
    await flush()
    await type('probe')
    press({ key: 'Enter' })
    await flush()
    expect(openWhenRun).toBeNull()
  })

  it('shows a command that cannot run greyed, and choosing it does nothing', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    await type('save')
    const row = document.querySelector('[data-palette-row]')
    expect(row?.textContent).toContain('Save')
    expect(row?.getAttribute('aria-disabled')).toBe('true')
    press({ key: 'Enter' })
    await flush()
    // Still open: nothing ran, and the user can pick another.
    expect(paletteMode.value).toBe('commands')
  })

  it('says so when no command matches', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    await type('zzzq')
    expect(document.querySelector('[data-palette-summary]')?.textContent).toContain(
      'No command matches',
    )
  })

  it('reports a command that throws, and still closes', async () => {
    await start()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    registerCommand({
      id: 'test.boom',
      title: 'Boom',
      group: 'App',
      run: () => {
        throw new Error('nope')
      },
    })
    press(ctrlShiftP, document.body)
    await flush()
    await type('boom')
    press({ key: 'Enter' })
    await flush()
    expect(logged).toHaveBeenCalled()
    expect(paletteMode.value).toBeNull()
    logged.mockRestore()
  })
})

describe('using both from the keyboard alone', () => {
  it('closes with Escape and gives focus back to where it was', async () => {
    await start()
    const before = document.createElement('button')
    document.body.append(before)
    before.focus()
    press(ctrlP, before)
    await flush()
    expect(document.activeElement).toBe(input())
    press({ key: 'Escape' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(document.activeElement).toBe(before)
  })

  it('closes with the same key that opened it, and switches with the other one', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    press(ctrlShiftP)
    await flush()
    expect(paletteMode.value).toBe('commands')
    expect(input()?.value).toBe('')
    expect(document.activeElement).toBe(input())
    press(ctrlShiftP)
    await flush()
    expect(paletteMode.value).toBeNull()
  })

  it('keeps every other shortcut from acting on the page behind it', async () => {
    await start()
    const ran = vi.fn()
    registerCommand({ id: 'test.spy', title: 'Spy', group: 'App', keybinding: 'Mod+J', run: ran })
    // Control: on the page the shortcut runs.
    press({ key: 'j', code: 'KeyJ', ctrlKey: true }, document.body)
    await flush()
    expect(ran).toHaveBeenCalledTimes(1)
    press(ctrlP, document.body)
    await flush()
    const event = press({ key: 'j', code: 'KeyJ', ctrlKey: true })
    await flush()
    expect(ran).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
    expect(paletteMode.value).toBe('files')
  })

  it('goes to the first row on a new search, and Tab leaves focus where it is', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    await type('md')
    press({ key: 'ArrowDown' })
    await type('mdx')
    await type('md')
    expect(selectedText()).toBe(rowsText()[0])
    const tab = press({ key: 'Tab' })
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(input())
  })

  it('goes back to the first command when what is typed changes', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    await type('o')
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    await flush()
    expect(selectedText()).toBe(rowsText()[2])
    await type('op')
    expect(selectedText()).toBe(rowsText()[0])
  })

  it('moves a page at a time with PageDown and PageUp, and stops at the ends', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    const all = rowsText()
    expect(all.length).toBeGreaterThan(9)
    press({ key: 'PageDown' })
    await flush()
    expect(selectedText()).toBe(all[8])
    press({ key: 'PageUp' })
    await flush()
    expect(selectedText()).toBe(all[0])
    press({ key: 'PageUp' })
    await flush()
    expect(selectedText()).toBe(all[0])
    all.forEach(() => press({ key: 'PageDown' }))
    await flush()
    expect(selectedText()).toBe(all[all.length - 1])
  })

  it('leaves focus alone when what was chosen took it, as opening a file does', async () => {
    await start()
    const before = document.createElement('button')
    const taken = document.createElement('textarea')
    document.body.append(before, taken)
    registerCommand({
      id: 'test.focus',
      title: 'Take Focus',
      group: 'App',
      run: () => taken.focus(),
    })
    before.focus()
    press(ctrlShiftP, before)
    await flush()
    await type('take focus')
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(document.activeElement).toBe(taken)
  })

  it('closes when the dimmed area behind it is clicked', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    const backdrop = document.querySelector('[data-palette]')
    backdrop?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await flush()
    expect(paletteMode.value).toBeNull()
  })

  it('opens a file when its row is clicked', async () => {
    await start()
    press(ctrlP, document.body)
    await flush()
    await type('idea')
    document.querySelector<HTMLElement>('[data-palette-row]')?.click()
    await flush()
    expect(activeDocument()?.path).toBe('/work/notes/idea.md')
  })

  it('is registered under the shortcuts the plan names', () => {
    expect(COMMAND_IDS.quickOpen).toBe('file.quickOpen')
    expect(COMMAND_IDS.commandPalette).toBe('view.commandPalette')
    closePalette()
  })
})

describe('the lines of a picker', () => {
  it('puts a file name first and its folder after it, each with its own marks', () => {
    const row = fileRow({
      path: '/work/docs/plan.md',
      rel: 'docs/plan.md',
      nameStart: 5,
      matches: [0, 5, 6],
    })
    expect(row).toMatchObject({
      label: 'plan.md',
      detail: 'docs',
      labelHits: [0, 1],
      detailHits: [0],
    })
  })

  it('splits text at marked letters by UTF-16 offset', () => {
    expect(segments('plan.md', [0, 1])).toEqual([
      { text: 'pl', hit: true },
      { text: 'an.md', hit: false },
    ])
    expect(segments('😀ab', [2])).toEqual([
      { text: '😀', hit: false },
      { text: 'a', hit: true },
      { text: 'b', hit: false },
    ])
    expect(segments('', [])).toEqual([])
    expect(segments('abc', [])).toEqual([{ text: 'abc', hit: false }])
  })

  it('lists all commands by title for nothing typed', () => {
    host = createMockHost({ files: FILES, roots: ['/work'] })
    setHost(host)
    removeCommands = registerDefaultCommands()
    const titles = commandRows('').map((row) => row.label)
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
    expect(titles).toContain('Bold')
  })
})

describe('toggles run from the palette and show their state (ISC-153, ISC-370)', () => {
  const stateOf = (index = 0): string | undefined =>
    document.querySelectorAll('[data-palette-row]')[index]?.querySelector('[data-palette-state]')
      ?.textContent
  const fileObject = (): unknown => {
    const text = host.files.read(MOCK_SETTINGS_FILE)
    return text === undefined ? undefined : parseJsonc(text)
  }

  beforeEach(() => {
    resetSettings()
    resetSettingsState()
  })

  it('shows On beside Toggle Word Wrap, runs it with Enter, and the file and the row follow', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    await type('toggle word wrap')
    expect(rowsText()[0]).toBe('Toggle Word Wrap On')
    expect(stateOf()).toBe('On')
    press({ key: 'Enter' })
    await flush()
    expect(settings.editor.wordWrap).toBe(false)
    expect(fileObject()).toEqual({ editor: { wordWrap: false } })
    expect(paletteMode.value).toBeNull()

    press(ctrlShiftP, document.body)
    await flush()
    await type('toggle word wrap')
    expect(rowsText()[0]).toBe('Toggle Word Wrap Off')
    expect(stateOf()).toBe('Off')
  })

  it('runs Toggle Developer Tools the same way, Off first', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    await type('developer')
    const rows = rowsText()
    expect(rows).toContain('Toggle Developer Tools Off')
    expect(rows.find((row) => row.startsWith('Open or Close Developer Tools'))).toBe(
      'Open or Close Developer Tools F12',
    )
    await type('toggle developer')
    press({ key: 'Enter' })
    await flush()
    expect(fileObject()).toEqual({ devtools: true })
    expect(settings.devtools).toBe(true)
  })

  it('marks no state on a row that is not a toggle', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    await type('toggle sidebar')
    expect(stateOf()).toBeUndefined()
  })
})

describe('Switch Theme opens a list of the themes there are (ISC-395)', () => {
  const fileText = (): string | undefined => host.files.read(MOCK_SETTINGS_FILE)

  beforeEach(() => {
    resetSettings()
    resetSettingsState()
    resetThemesState()
  })

  async function openThemes(): Promise<void> {
    press(ctrlShiftP, document.body)
    await flush()
    await type('switch theme')
    press({ key: 'Enter' })
    await flush()
  }

  it('opens a theme list from the command, with Dark marked as in use and selected', async () => {
    await start()
    await openThemes()
    expect(paletteMode.value).toBe('themes')
    expect(rowsText()).toEqual(['Dark In use', 'Light', 'Sepia', 'Monochrome', 'System'])
    expect(selectedText()).toBe('Dark In use')
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(
      'Switch theme',
    )
    expect(input()?.placeholder).toBe('Pick a theme')
    expect(document.activeElement).toBe(input())
  })

  it('ISC-371: lists a user theme file after the built-ins, and choosing it applies it', async () => {
    await start({
      ...FILES,
      [`${MOCK_THEMES_FOLDER}/mine.json`]:
        '{ "name": "Mine", "base": "light", "colors": { "background": "#123456" } }',
    })
    await loadThemes()
    await openThemes()
    expect(rowsText()).toEqual(['Dark In use', 'Light', 'Sepia', 'Monochrome', 'System', 'Mine'])
    for (let step = 0; step < 5; step++) press({ key: 'ArrowDown' })
    await flush()
    expect(selectedText()).toBe('Mine')
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(settings.theme).toBe('mine')
    expect(parseJsonc(fileText() ?? '{}')).toEqual({ theme: 'mine' })
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.getPropertyValue('--background')).toBe('#123456')
  })

  it('choosing a theme closes the list; Dark is already the setting, so the file stays', async () => {
    await start()
    await openThemes()
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(settings.theme).toBe('dark')
    expect(fileText()).toBeUndefined()
  })

  it('choosing a theme writes it: from a file that holds another value, Dark takes the key out', async () => {
    await start()
    const { changeSettingFromCommand } = await import('@/features/settings/quick')
    await changeSettingFromCommand('theme', 'light')
    expect(parseJsonc(fileText() ?? '{}')).toEqual({ theme: 'light' })
    expect(settings.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    await openThemes()
    expect(rowsText()).toEqual(['Dark', 'Light In use', 'Sepia', 'Monochrome', 'System'])
    expect(selectedText()).toBe('Light In use')
    press({ key: 'ArrowUp' })
    await flush()
    expect(selectedText()).toBe('Dark')
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(settings.theme).toBe('dark')
    expect(parseJsonc(fileText() ?? '{}')).toEqual({})
  })

  it('gives focus back to where it was when the list closes, as the command palette does', async () => {
    await start()
    const origin = document.createElement('textarea')
    document.body.append(origin)
    origin.focus()
    expect(document.activeElement).toBe(origin)
    press(ctrlShiftP, origin)
    await flush()
    await type('switch theme')
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBe('themes')
    press({ key: 'Escape' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(document.activeElement).toBe(origin)
  })

  it('gives focus back after choosing a theme too', async () => {
    await start()
    const origin = document.createElement('textarea')
    document.body.append(origin)
    origin.focus()
    press(ctrlShiftP, origin)
    await flush()
    await type('switch theme')
    press({ key: 'Enter' })
    await flush()
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(document.activeElement).toBe(origin)
  })

  it('Escape leaves the list and changes nothing', async () => {
    await start()
    await openThemes()
    press({ key: 'Escape' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(fileText()).toBeUndefined()
  })

  it('narrows by typing and says so when no theme matches', async () => {
    await start()
    await openThemes()
    await type('da')
    expect(rowsText()).toEqual(['Dark In use'])
    await type('zzz')
    expect(rowsText()).toEqual([])
    expect(document.querySelector('[data-palette-summary]')?.textContent).toContain(
      'No theme matches',
    )
  })
})

describe('Mod+T opens and closes the theme list (ISC-912, ISC-913)', () => {
  const ctrlT = { key: 't', code: 'KeyT', ctrlKey: true }
  const ctrlG = { key: 'g', code: 'KeyG', ctrlKey: true }

  beforeEach(() => {
    resetSettings()
    resetSettingsState()
    resetThemesState()
  })

  it('opens the theme list from the key, and the key is taken from the page', async () => {
    await start()
    const event = press(ctrlT, document.body)
    await flush()
    expect(event.defaultPrevented).toBe(true)
    expect(paletteMode.value).toBe('themes')
    expect(selectedText()).toBe('Dark In use')
  })

  it('closes the list on a second press and gives focus back', async () => {
    await start()
    const origin = document.createElement('textarea')
    document.body.append(origin)
    origin.focus()
    press(ctrlT, origin)
    await flush()
    expect(document.activeElement).toBe(input())
    press(ctrlT)
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(document.activeElement).toBe(origin)
  })

  it.each([
    ['the file picker', ctrlP, 'files'],
    ['the command palette', ctrlShiftP, 'commands'],
    ['Go to line', ctrlG, 'line'],
  ] as const)('switches from %s to the theme list and back', async (_name, key, mode) => {
    await start()
    // Go to line needs a tab to jump in.
    await openInActivePane('/work/readme.md')
    await flush()
    press(key, document.body)
    await flush()
    expect(paletteMode.value).toBe(mode)
    press(ctrlT)
    await flush()
    expect(paletteMode.value).toBe('themes')
    press(key)
    await flush()
    expect(paletteMode.value).toBe(mode)
  })

  it('shows the key beside Switch Theme in the command palette', async () => {
    await start()
    press(ctrlShiftP, document.body)
    await flush()
    await type('switch theme')
    expect(rowsText()[0]).toBe('Switch Theme Ctrl+T')
  })
})

describe('Switch Theme can be rebound (ISC-912)', () => {
  afterEach(() => {
    setKeybindingOverrides({})
  })

  it('answers the new key and no longer the old one', async () => {
    await start()
    setKeybindingOverrides({ [COMMAND_IDS.switchTheme]: 'Mod+Shift+M' })
    expect(press({ key: 't', code: 'KeyT', ctrlKey: true }, document.body).defaultPrevented).toBe(
      false,
    )
    await flush()
    expect(paletteMode.value).toBeNull()
    press({ key: 'M', code: 'KeyM', ctrlKey: true, shiftKey: true }, document.body)
    await flush()
    expect(paletteMode.value).toBe('themes')
    press({ key: 'M', code: 'KeyM', ctrlKey: true, shiftKey: true })
    await flush()
    expect(paletteMode.value).toBeNull()
  })
})

describe('folders in Ctrl+P (ISC-914, ISC-918 to ISC-921)', () => {
  const NESTED: Record<string, string> = {
    '/work/ai-docs/project.md': '#\n',
    '/work/ai-docs/phases/plan.md': '#\n',
    '/work/ai-docs/notes.json': '{}',
    '/work/projects/app/main.ts': 'x\n',
    '/work/secret/phases.md': '#\n',
    '/work/readme.md': '#\n',
  }

  /** The sidebar's tree beside the picker, drawn only while the shell would draw it. */
  const WithTree = () => [
    sidebarVisible.value && sidebarPanel.value === 'folders' ? h(FileTree) : null,
    h(Shell),
  ]

  async function open(files: Record<string, string> = NESTED, roots = ['/work']): Promise<void> {
    await start(files, createMockHost({ files, roots }))
    mounted?.app.unmount()
    mounted?.root.remove()
    const root = document.createElement('div')
    document.body.append(root)
    const app = tooltipApp(WithTree)
    app.mount(root)
    mounted = { app, root }
    await restoreWorkspace([], [])
    await flush()
  }

  async function ask(text: string): Promise<void> {
    press(ctrlP, document.body)
    await flush()
    await type(text)
  }

  const rowElements = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>('[data-palette-row]'),
  ]
  const isFolder = (row: HTMLElement): boolean => row.querySelector('[data-folder-icon]') !== null
  const folderTexts = (): string[] => rowElements().filter(isFolder).map(rowText)

  beforeEach(() => {
    resetTree()
    resetSidebar()
    Object.assign(settings.workspace, cloneSettings(DEFAULT_SETTINGS).workspace)
  })

  afterEach(() => {
    resetTree()
    resetSidebar()
  })

  it('lists the matching folders above the files, each with the folder icon', async () => {
    await open()
    await ask('phases')
    // The browser stand-in also takes files by letters along their path; the Rust tests hold the
    // rules for which files match.
    expect(rowElements().map(isFolder)).toEqual([true, false, false])
    expect(rowsText()).toEqual(['phases ai-docs', 'phases.md secret', 'plan.md ai-docs/phases'])
    expect(selectedText()).toBe('phases ai-docs')
  })

  it('lists a folder named with a closing slash, then what is inside it, then files', async () => {
    await open()
    await ask('ai-docs/')
    expect(folderTexts()).toEqual(['ai-docs', 'phases ai-docs'])
    expect(rowElements().map(isFolder)).toEqual([true, true, false, false, false])
  })

  it('lists no folder while nothing is typed', async () => {
    await open()
    press(ctrlP, document.body)
    await flush()
    expect(rowElements().some(isFolder)).toBe(false)
  })

  it('gives each file row the icon the sidebar gives its type', async () => {
    await open()
    await ask('ai-docs/')
    const icons = rowElements()
      .filter((row) => !isFolder(row))
      .map((row) => [
        row.querySelector('[data-file-icon]')?.getAttribute('data-file-icon'),
        fileIconFor(rowText(row).split(' ')[0] ?? ''),
      ])
    expect(icons).toHaveLength(3)
    for (const [drawn, wanted] of icons) expect(drawn).toBe(wanted)
    expect(new Set(icons.map(([drawn]) => drawn)).size).toBeGreaterThan(1)
  })

  it('lists every matching folder while the files stop at 50', async () => {
    const many: Record<string, string> = {}
    for (let i = 0; i < 80; i++) many[`/work/note${String(i).padStart(2, '0')}/note.md`] = 'x\n'
    await open(many)
    await ask('note')
    expect(folderTexts()).toHaveLength(80)
    expect(rowElements()).toHaveLength(130)
    expect(document.querySelector('[data-palette-footer]')?.textContent).toContain('50 of 80 files')
  })

  it('offers no folder the tree hides, and still its files', async () => {
    await open()
    settings.workspace.hiddenNames = ['secret']
    await ask('secret/')
    expect(folderTexts()).toEqual([])
    expect(rowsText()).toEqual(['phases.md secret'])
  })

  it('says that no file or folder matches', async () => {
    await open()
    await ask('zzzq')
    expect(rowsText()).toEqual([])
    expect(document.querySelector('[data-palette-summary]')?.textContent).toContain(
      'No file or folder matches',
    )
  })

  it.each([
    ['hidden', () => toggleSidebar()],
    ['showing the search', () => showSidebar('search')],
  ])('shows a chosen folder in the sidebar when it was %s', async (_name, before) => {
    await open()
    before()
    await flush()
    await ask('phases')
    press({ key: 'Enter' })
    await flush()
    expect(paletteMode.value).toBeNull()
    expect(activeDocument()).toBeUndefined()
    expect(sidebarVisible.value).toBe(true)
    expect(sidebarPanel.value).toBe('folders')
    expect(expandedFolderPaths.value).toEqual(
      expect.arrayContaining(['/work', '/work/ai-docs', '/work/ai-docs/phases']),
    )
    expect(selectedPath.value).toBe('/work/ai-docs/phases')
    expect(scrollRequest.value).toMatchObject({ path: '/work/ai-docs/phases', kind: 'folder' })
    expect(document.activeElement).toBe(document.querySelector('[data-file-tree]'))
    expect(document.body.textContent).toContain('plan.md')
  })

  it('opens and selects a workspace folder chosen among several', async () => {
    const files = { '/alpha/a.md': 'a', '/beta/b.md': 'b' }
    await open(files, ['/alpha', '/beta'])
    await ask('beta')
    expect(folderTexts()).toEqual(['beta'])
    press({ key: 'Enter' })
    await flush()
    expect(selectedPath.value).toBe('/beta')
    expect(expandedFolderPaths.value).toContain('/beta')
    expect(document.activeElement).toBe(document.querySelector('[data-file-tree]'))
  })
})
