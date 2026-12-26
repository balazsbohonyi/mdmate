// @vitest-environment jsdom
/**
 * The menu bar model (P9.3-T50, ISC-1356 to ISC-1360): eight menus with D59's items, every command
 * in exactly one of them, toggles as a menu title and a checkmark, a letter on every menu and item,
 * and everything read from the registry each time the model is built.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commandRows } from '@/features/palette/rows'
import { resetSettingsState } from '@/features/settings/store'
import { resetSettings } from '@/lib/settings'
import { setHost } from '@/platform'
import { createMockHost, MOCK_SETTINGS_FILE, type MockHost } from '@/platform/mock'
import {
  buildMenuBar,
  findMenuItem,
  layoutCommandIds,
  MENU_EXCEPTIONS,
  MENU_LAYOUT,
  menuCoverage,
  type Menu,
  type MenuEntry,
  withOsSeparators,
} from '@/shell/menuModel'
import {
  clearCommands,
  commandState,
  getCommand,
  isCommandEnabled,
  listCommands,
  registerCommand,
  runCommand,
  setKeybindingOverrides,
} from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { showSidebar } from '@/workbench/sidebar'
import { resetWorkbench, tabView } from '@/workbench/store'
import { pickView } from '@/workbench/viewMode'
import { openNewTab } from '../helpers/tabs'

let host: MockHost
let removeCommands: (() => void) | undefined

async function start(): Promise<void> {
  host = createMockHost({ files: { [MOCK_SETTINGS_FILE]: '{}' } })
  setHost(host)
  const { loadSettings } = await import('@/features/settings/store')
  await loadSettings()
  removeCommands = registerDefaultCommands()
}

beforeEach(() => {
  // The sidebar is module state, and a toggle test leaves it hidden.
  showSidebar('folders')
  resetSettings()
  resetSettingsState()
  resetWorkbench()
  clearCommands()
})

afterEach(() => {
  removeCommands?.()
  removeCommands = undefined
  clearCommands()
  setKeybindingOverrides({})
  resetWorkbench()
  setHost(undefined)
})

/** A menu as one line per entry: the label, `>` after a submenu, `-` for a separator. */
function shape(entries: readonly MenuEntry[]): string[] {
  return entries.flatMap((entry) => {
    if (entry.kind === 'separator') return ['-']
    if (entry.kind === 'heading') return [`# ${entry.label}`]
    return [entry.kind === 'submenu' ? `${entry.label} >` : entry.label]
  })
}

const menu = (bar: readonly Menu[], label: string): Menu => {
  const found = bar.find((one) => one.label === label)
  if (found === undefined) throw new Error(`no menu ${label}`)
  return found
}

/** Every item and submenu of a dropdown, one level, that can be picked with a letter. */
function pickable(
  entries: readonly MenuEntry[],
): { label: string; letter: string | undefined; at: number | undefined }[] {
  return entries.flatMap((entry) =>
    (entry.kind === 'item' && entry.run === undefined && getCommand(entry.id) !== undefined) ||
    entry.kind === 'submenu'
      ? [{ label: entry.label, letter: entry.mnemonic?.letter, at: entry.mnemonic?.at }]
      : [],
  )
}

/** Every dropdown of the bar: each menu's items, and the items of each submenu in it. */
function dropdowns(bar: readonly Menu[]): { name: string; entries: readonly MenuEntry[] }[] {
  const out: { name: string; entries: readonly MenuEntry[] }[] = []
  for (const one of bar) {
    out.push({ name: one.label, entries: one.items })
    for (const entry of one.items) {
      if (entry.kind === 'submenu')
        out.push({ name: `${one.label} > ${entry.label}`, entries: entry.items })
    }
  }
  return out
}

describe('ISC-1356: the eight menus', () => {
  it('are File, Edit, Find, View, Go, Format, Tools and Help, in that order', async () => {
    await start()
    expect(buildMenuBar('other').map((one) => one.label)).toEqual([
      'File',
      'Edit',
      'Find',
      'View',
      'Go',
      'Format',
      'Tools',
      'Help',
    ])
  })

  it('hold the items and separators of the layout the owner agreed, in order', async () => {
    await start()
    const bar = buildMenuBar('other')
    expect(shape(menu(bar, 'File').items)).toEqual([
      'New File',
      'Open...',
      'Open Folder...',
      'Open Recent >',
      '-',
      'Save',
      'Save As...',
      'Revert File',
      'Rename...',
      '-',
      'Close Tab',
      'Close All',
      '-',
      'Exit',
    ])
    expect(shape(menu(bar, 'Edit').items)).toEqual([
      'Undo',
      'Redo',
      '-',
      'Cut',
      'Copy',
      'Paste',
      'Paste as Plain Text',
      '-',
      'Select All',
      '-',
      'Rename Heading...',
    ])
    expect(shape(menu(bar, 'Find').items)).toEqual([
      'Find...',
      'Replace...',
      'Find Next',
      'Find Previous',
      '-',
      'Search in Folders...',
      'Find File References',
    ])
    expect(shape(menu(bar, 'View').items)).toEqual([
      'Sidebar',
      'Outline',
      '-',
      'Reading View',
      'Raw Source',
      '-',
      'Split Right',
      'Split Down',
      'Move Tab >',
      '-',
      'Word Wrap',
      'Line Numbers',
      'Minimap',
      'Sticky Headings',
      'Limit Content Width',
      'Reveal Active File',
      '-',
      'Rendering >',
      'Folding >',
      '-',
      'Zoom In',
      'Zoom Out',
      'Reset Zoom',
      '-',
      'Switch Theme...',
      '-',
      'Full Screen',
      'Distraction Free Mode',
    ])
    expect(shape(menu(bar, 'Go').items)).toEqual([
      'Go to File...',
      'Go to Line...',
      'Go to Heading...',
      'Go to Heading in Workspace...',
      '-',
      'Copy Link to Heading',
      'Copy Relative Link to Heading',
      '-',
      'Back',
      'Forward',
      '-',
      'Next Tab',
      'Previous Tab',
      '-',
      'Focus Sidebar',
    ])
    expect(shape(menu(bar, 'Format').items)).toEqual([
      'Bold',
      'Italic',
      'Strikethrough',
      'Inline Code',
      'Insert Link',
      '-',
      'Raise Heading',
      'Lower Heading',
      'Raise Heading Subtree',
      'Lower Heading Subtree',
      '-',
      'Toggle Task',
      'Toggle Bullet List',
      'Toggle Numbered List',
      'Toggle Blockquote',
    ])
    expect(shape(menu(bar, 'Tools').items)).toEqual([
      'Command Palette...',
      'Settings',
      'settings.json',
      'keybindings.json',
      '-',
      'Developer Tools',
    ])
    expect(shape(menu(bar, 'Help').items)).toEqual([
      'Keyboard Shortcuts',
      'Release Notes',
      'Open Config Folder',
      '-',
      'About Flitmark',
    ])
  })

  it('has the Open Recent and Rendering submenus', async () => {
    await start()
    const bar = buildMenuBar('other')
    const recent = menu(bar, 'File').items.find((entry) => entry.kind === 'submenu')
    expect(recent?.kind === 'submenu' && shape(recent.items)).toEqual([
      'No recent files',
      '-',
      'Clear Recent',
    ])
    const rendering = menu(bar, 'View').items.find(
      (entry) => entry.kind === 'submenu' && entry.label === 'Rendering',
    )
    expect(rendering?.kind === 'submenu' && shape(rendering.items)).toEqual([
      'Math',
      'Mermaid',
      'Mermaid Live Preview',
      'Center Diagrams',
      'HTML',
    ])
    const moveTab = menu(bar, 'View').items.find(
      (entry) => entry.kind === 'submenu' && entry.label === 'Move Tab',
    )
    expect(moveTab?.kind === 'submenu' && shape(moveTab.items)).toEqual([
      'Left',
      'Right',
      'Up',
      'Down',
    ])
    expect(findMenuItem(bar, COMMAND_IDS.moveTabLeft)?.shortcut).toBe('Ctrl+Alt+ArrowLeft')
    expect(findMenuItem(bar, COMMAND_IDS.moveTabRight)?.shortcut).toBe('Ctrl+Alt+ArrowRight')
    expect(findMenuItem(bar, COMMAND_IDS.moveTabUp)?.shortcut).toBe('Ctrl+Alt+ArrowUp')
    expect(findMenuItem(bar, COMMAND_IDS.moveTabDown)?.shortcut).toBe('Ctrl+Alt+ArrowDown')
  })

  it('carry the command each item stands for, and Clear Recent is a command item', async () => {
    await start()
    const bar = buildMenuBar('other')
    expect(findMenuItem(bar, COMMAND_IDS.save)?.label).toBe('Save')
    expect(findMenuItem(bar, COMMAND_IDS.clearRecent)?.run).toBeUndefined()
    expect(findMenuItem(bar, COMMAND_IDS.toggleMath)?.label).toBe('Math')
    expect(findMenuItem(bar, 'file.nope')).toBeUndefined()
  })
})

describe('ISC-1357: every command has one place', () => {
  it('puts each registered command in exactly one menu, but Open Menu and the two tab cycles', async () => {
    await start()
    const placed: string[] = []
    const walk = (entries: readonly MenuEntry[]): void => {
      for (const entry of entries) {
        if (entry.kind === 'item' && getCommand(entry.id) !== undefined) placed.push(entry.id)
        if (entry.kind === 'submenu') walk(entry.items)
      }
    }
    for (const one of buildMenuBar('other')) walk(one.items)
    const ids = listCommands().map((command) => command.id)
    expect(MENU_EXCEPTIONS).toEqual([
      COMMAND_IDS.openMenu,
      COMMAND_IDS.cycleTabs,
      COMMAND_IDS.cycleTabsBack,
    ])
    expect([...placed].sort()).toEqual(ids.filter((id) => !MENU_EXCEPTIONS.includes(id)).sort())
    expect(new Set(placed).size).toBe(placed.length)
    expect(menuCoverage(ids)).toEqual({ unplaced: [], unknown: [], repeated: [] })
  })

  it('fails for a command no menu holds', async () => {
    await start()
    registerCommand({ id: 'x.orphan', title: 'Orphan', group: 'App', run: () => undefined })
    const ids = listCommands().map((command) => command.id)
    expect(menuCoverage(ids).unplaced).toEqual(['x.orphan'])
  })

  it('fails for a layout id that names no command', async () => {
    await start()
    const ids = listCommands().map((command) => command.id)
    expect(menuCoverage(ids, [...layoutCommandIds(), 'x.gone']).unknown).toEqual(['x.gone'])
  })

  it('fails for a command placed twice, or placed and excepted', async () => {
    await start()
    const ids = listCommands().map((command) => command.id)
    const twice = [...layoutCommandIds(), COMMAND_IDS.save, COMMAND_IDS.openMenu]
    expect(menuCoverage(ids, twice).repeated.sort()).toEqual(
      [COMMAND_IDS.openMenu, COMMAND_IDS.save].sort(),
    )
  })

  it('names no id the registry lacks, in the layout itself', async () => {
    await start()
    const ids = listCommands().map((command) => command.id)
    expect(menuCoverage(ids)).toEqual({ unplaced: [], unknown: [], repeated: [] })
    expect(MENU_LAYOUT).toHaveLength(8)
  })
})

describe('ISC-1358: a toggle is a menu title and a checkmark', () => {
  const TOGGLES = [
    [COMMAND_IDS.toggleSidebar, 'Sidebar', 'Toggle Sidebar'],
    [COMMAND_IDS.toggleWordWrap, 'Word Wrap', 'Toggle Word Wrap'],
    [COMMAND_IDS.toggleLineNumbers, 'Line Numbers', 'Toggle Line Numbers'],
    [COMMAND_IDS.toggleMinimap, 'Minimap', 'Toggle Minimap'],
    [COMMAND_IDS.toggleStickyHeadings, 'Sticky Headings', 'Toggle Sticky Headings'],
    [COMMAND_IDS.toggleContentWidth, 'Limit Content Width', 'Toggle Limit Content Width'],
    [COMMAND_IDS.toggleAutoReveal, 'Reveal Active File', 'Toggle Reveal Active File in Sidebar'],
    [COMMAND_IDS.toggleMath, 'Math', 'Toggle Math'],
    [COMMAND_IDS.toggleMermaid, 'Mermaid', 'Toggle Mermaid'],
    [COMMAND_IDS.toggleMermaidLivePreview, 'Mermaid Live Preview', 'Toggle Mermaid Live Preview'],
    [COMMAND_IDS.toggleCenterDiagrams, 'Center Diagrams', 'Toggle Center Diagrams'],
    [COMMAND_IDS.toggleHtml, 'HTML', 'Toggle HTML'],
    [COMMAND_IDS.toggleDevtools, 'Developer Tools', 'Toggle Developer Tools'],
  ] as const

  it('shows each toggle without "Toggle" and with checked as the command says, on and off', async () => {
    await start()
    for (const [id, label] of TOGGLES) {
      const before = commandState(id)
      expect(before, id).toBeTypeOf('boolean')
      const item = findMenuItem(buildMenuBar('other'), id)
      expect(item?.label, id).toBe(label)
      expect(item?.checked, id).toBe(before)
      await runCommand(id)
      expect(commandState(id), id).toBe(!before)
      expect(findMenuItem(buildMenuBar('other'), id)?.checked, id).toBe(!before)
    }
  })

  it('keeps "Toggle ..." and On or Off in the palette', async () => {
    await start()
    for (const [id, , title] of TOGGLES) {
      const row = commandRows('').find((one) => one.key === id)
      expect(row?.label, id).toBe(title)
      expect(row?.state, id).toBe(commandState(id))
    }
  })

  it('checks Raw Source while the active tab shows source, and not with no tab', async () => {
    await start()
    const checked = () => findMenuItem(buildMenuBar('other'), COMMAND_IDS.toggleRawSource)?.checked
    expect(checked()).toBe(false)
    const tab = openNewTab('a.md')
    expect(tabView(tab)).toBe('live')
    expect(checked()).toBe(false)
    pickView(tab, 'source')
    expect(checked()).toBe(true)
    pickView(tab, 'live')
    expect(checked()).toBe(false)
  })

  it('checks Reading View while the active tab is in reading view', async () => {
    await start()
    const checked = () =>
      findMenuItem(buildMenuBar('other'), COMMAND_IDS.toggleReadingView)?.checked
    const tab = openNewTab('a.md')
    expect(checked()).toBe(false)
    pickView(tab, 'reading')
    expect(checked()).toBe(true)
  })

  it('checks Sidebar while it is shown, and the palette says On or Off for it', async () => {
    await start()
    const checked = () => findMenuItem(buildMenuBar('other'), COMMAND_IDS.toggleSidebar)?.checked
    const row = () => commandRows('').find((one) => one.key === COMMAND_IDS.toggleSidebar)?.state
    expect(checked()).toBe(true)
    expect(row()).toBe(true)
    await runCommand(COMMAND_IDS.toggleSidebar)
    expect(checked()).toBe(false)
    expect(row()).toBe(false)
    await runCommand(COMMAND_IDS.toggleSidebar)
  })

  it('has no checkmark on an item that is not a toggle', async () => {
    await start()
    const bar = buildMenuBar('other')
    expect(findMenuItem(bar, COMMAND_IDS.save)).not.toHaveProperty('checked')
    expect(findMenuItem(bar, COMMAND_IDS.zoomIn)).not.toHaveProperty('checked')
  })
})

describe('ISC-1359: the letters', () => {
  it('opens the menus with F, E, I, V, G, O, T and H, each a letter of its label', async () => {
    await start()
    const bar = buildMenuBar('other')
    expect(bar.map((one) => one.mnemonic.letter)).toEqual(['f', 'e', 'i', 'v', 'g', 'o', 't', 'h'])
    for (const one of bar) {
      expect(one.label[one.mnemonic.at]?.toLowerCase(), one.label).toBe(one.mnemonic.letter)
    }
    expect(new Set(bar.map((one) => one.mnemonic.letter)).size).toBe(8)
  })

  it('gives every item and submenu a letter of its label, unique in its dropdown', async () => {
    await start()
    for (const { name, entries } of dropdowns(buildMenuBar('other'))) {
      const rows = pickable(entries)
      expect(rows.length, name).toBeGreaterThan(0)
      for (const row of rows) {
        expect(row.letter, `${name}: ${row.label}`).toBeDefined()
        expect(row.label[row.at ?? -1]?.toLowerCase(), `${name}: ${row.label}`).toBe(row.letter)
      }
      const letters = rows.map((row) => row.letter)
      expect(new Set(letters).size, name).toBe(letters.length)
    }
  })

  it('makes Save S, Save As A (the A of As), Exit X, Copy C and Paste P', async () => {
    await start()
    const bar = buildMenuBar('other')
    const letter = (id: string) => findMenuItem(bar, id)?.mnemonic
    expect(letter(COMMAND_IDS.save)).toEqual({ letter: 's', at: 0 })
    expect(letter(COMMAND_IDS.saveAs)).toEqual({ letter: 'a', at: 5 })
    expect(letter(COMMAND_IDS.exit)).toEqual({ letter: 'x', at: 1 })
    expect(letter(COMMAND_IDS.copy)?.letter).toBe('c')
    expect(letter(COMMAND_IDS.paste)?.letter).toBe('p')
  })

  it('greys Clear Recent out with no recent files, and not with one; the command stays enabled', async () => {
    await start()
    const { recentLists } = await import('@/documents/recent')
    const clear = () => findMenuItem(buildMenuBar('other'), COMMAND_IDS.clearRecent)
    expect(clear()?.disabled).toBe(true)
    recentLists.value = { files: ['C:/work/a.md'], folders: [] }
    expect(clear()?.disabled).toBe(false)
    recentLists.value = { files: [], folders: ['C:/work'] }
    expect(clear()?.disabled).toBe(false)
    recentLists.value = { files: [], folders: [] }
    expect(clear()?.disabled).toBe(true)
    // The palette does not know the lists until the menu has opened, so the command itself is on.
    expect(isCommandEnabled(COMMAND_IDS.clearRecent)).toBe(true)
  })

  it('gives a recent file no letter: its label is a file name', async () => {
    await start()
    const { recentLists } = await import('@/documents/recent')
    recentLists.value = { files: ['C:/work/docs/a.md'], folders: [] }
    const item = findMenuItem(buildMenuBar('other'), 'recent.file:C:/work/docs/a.md')
    expect(item?.label).toBe('a.md')
    expect(item?.mnemonic).toBeUndefined()
    recentLists.value = { files: [], folders: [] }
  })

  it('ISC-1378: shows a recent path with one kind of separator, the OS’s', async () => {
    await start()
    const { recentLists } = await import('@/documents/recent')
    recentLists.value = {
      files: ['D:\\develop/docs\\a.md', '/home/me/notes/b.md', '\\\\server\\share/c.md'],
      folders: ['D:\\develop/obsidian-vault', '/home/me/vault'],
    }
    const bar = buildMenuBar('other')
    const hintOf = (id: string) => findMenuItem(bar, id)?.hint
    const detailOf = (id: string) => findMenuItem(bar, id)?.detail
    expect(hintOf('recent.folder:D:\\develop/obsidian-vault')).toBe('D:\\develop\\obsidian-vault')
    expect(detailOf('recent.folder:D:\\develop/obsidian-vault')).toBe('D:\\develop')
    expect(hintOf('recent.file:D:\\develop/docs\\a.md')).toBe('D:\\develop\\docs\\a.md')
    expect(hintOf('recent.file:\\\\server\\share/c.md')).toBe('\\\\server\\share\\c.md')
    expect(hintOf('recent.file:/home/me/notes/b.md')).toBe('/home/me/notes/b.md')
    expect(hintOf('recent.folder:/home/me/vault')).toBe('/home/me/vault')
    // The row and its tooltip agree on the folder and the name.
    expect(detailOf('recent.file:/home/me/notes/b.md')).toBe('/home/me/notes')
    expect(withOsSeparators('C:/a/b')).toBe('C:\\a\\b')
    expect(withOsSeparators('/a/b\\c')).toBe('/a/b\\c')
    recentLists.value = { files: [], folders: [] }
  })
})

describe('ISC-1360: the model is read from the registry each time', () => {
  it('shows a rebound shortcut at once', async () => {
    await start()
    expect(findMenuItem(buildMenuBar('other'), COMMAND_IDS.newFile)?.shortcut).toBe('Ctrl+N')
    setKeybindingOverrides({ [COMMAND_IDS.newFile]: 'Mod+Alt+9' })
    expect(findMenuItem(buildMenuBar('other'), COMMAND_IDS.newFile)?.shortcut).toBe('Ctrl+Alt+9')
    setKeybindingOverrides({})
    expect(findMenuItem(buildMenuBar('other'), COMMAND_IDS.newFile)?.shortcut).toBe('Ctrl+N')
  })

  it('shows the Mac shortcuts on a Mac', async () => {
    await start()
    expect(findMenuItem(buildMenuBar('mac'), COMMAND_IDS.newFile)?.shortcut).toBe('⌘N')
  })

  it('greys an item out while its command is disabled, and back', async () => {
    await start()
    const disabled = (id: string) => findMenuItem(buildMenuBar('other'), id)?.disabled
    expect(disabled(COMMAND_IDS.closeTab)).toBe(true)
    expect(disabled(COMMAND_IDS.undo)).toBe(true)
    openNewTab('a.md')
    expect(disabled(COMMAND_IDS.closeTab)).toBe(false)
  })

  it('shows the native keys of the Edit commands', async () => {
    await start()
    const bar = buildMenuBar('other')
    expect(findMenuItem(bar, COMMAND_IDS.copy)?.shortcut).toBe('Ctrl+C')
    expect(findMenuItem(bar, COMMAND_IDS.paste)?.shortcut).toBe('Ctrl+V')
  })

  it('leaves out a command that is no longer registered', async () => {
    await start()
    getCommand(COMMAND_IDS.about)
    clearCommands()
    expect(findMenuItem(buildMenuBar('other'), COMMAND_IDS.about)).toBeUndefined()
  })
})
