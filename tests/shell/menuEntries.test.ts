import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const close = vi.fn(() => Promise.resolve())
vi.mock('@/platform', () => ({
  getHost: () => Promise.resolve({ windowControls: { close } }),
}))

import { commandRows } from '@/features/palette/rows'
import { buildMenuEntries } from '@/shell/menuEntries'
import { clearCommands, getCommand, runCommand } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { installKeybindings } from '@/workbench/keyboard'
import { panesOf } from '@/workbench/splitTree'
import { resetWorkbench, workbenchLayout } from '@/workbench/store'
import { openNewTab } from '../helpers/tabs'

let removeCommands: () => void

beforeEach(() => {
  clearCommands()
  resetWorkbench()
  removeCommands = registerDefaultCommands()
})

afterEach(() => {
  removeCommands()
  clearCommands()
  resetWorkbench()
})

describe('the app menu', () => {
  it('lists the commands in order with separators, labels and shortcuts from the registry', () => {
    openNewTab('a.md')
    expect(buildMenuEntries('other')).toEqual([
      {
        kind: 'item',
        id: COMMAND_IDS.newFile,
        label: 'New File',
        shortcut: 'Ctrl+N',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.open,
        label: 'Open...',
        shortcut: 'Ctrl+O',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.openFolder,
        label: 'Open Folder...',
        shortcut: 'Ctrl+Shift+O',
        disabled: false,
      },
      {
        kind: 'submenu',
        label: 'Open Recent',
        items: [
          { kind: 'item', id: 'recent.none', label: 'No recent files', disabled: true },
          { kind: 'separator' },
          expect.objectContaining({ id: 'recent.clear', label: 'Clear Recent', disabled: true }),
        ],
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: COMMAND_IDS.save,
        label: 'Save',
        shortcut: 'Ctrl+S',
        // Nothing is edited, so there is nothing to save.
        disabled: true,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.saveAs,
        label: 'Save As...',
        shortcut: 'Ctrl+Shift+S',
        // The test tab has no document behind it, so there is nothing to write.
        disabled: true,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.revert,
        label: 'Revert File',
        // The test tab has no document behind it, so there is no file to go back to.
        disabled: true,
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: COMMAND_IDS.splitRight,
        label: 'Split Right',
        shortcut: 'Alt+Shift+2',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.splitDown,
        label: 'Split Down',
        shortcut: 'Alt+Shift+8',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.closeTab,
        label: 'Close Tab',
        shortcut: 'Ctrl+W',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.closeAll,
        label: 'Close All',
        shortcut: 'Ctrl+Shift+W',
        disabled: false,
      },
      { kind: 'separator' },
      // Nothing is open, so there is nothing to search.
      { kind: 'item', id: COMMAND_IDS.find, label: 'Find...', shortcut: 'Ctrl+F', disabled: true },
      {
        kind: 'item',
        id: COMMAND_IDS.replace,
        label: 'Replace...',
        shortcut: 'Ctrl+H',
        disabled: true,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.findInFolders,
        label: 'Search in Folders...',
        shortcut: 'Ctrl+Shift+F',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.goToLine,
        label: 'Go to Line...',
        shortcut: 'Ctrl+G',
        disabled: true,
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: COMMAND_IDS.toggleSidebar,
        label: 'Toggle Sidebar',
        shortcut: 'Ctrl+Shift+B',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.showOutline,
        label: 'Show Outline',
        shortcut: 'Ctrl+Shift+L',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.toggleRawSource,
        label: 'Toggle Raw Source',
        shortcut: 'Ctrl+E',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.toggleReadingView,
        label: 'Toggle Reading View',
        shortcut: 'Ctrl+R',
        state: false,
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.toggleWordWrap,
        label: 'Toggle Word Wrap',
        state: true,
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.toggleMinimap,
        label: 'Toggle Minimap',
        state: true,
        disabled: false,
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: COMMAND_IDS.zoomIn,
        label: 'Zoom In',
        shortcut: 'Ctrl+=',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.zoomOut,
        label: 'Zoom Out',
        shortcut: 'Ctrl+-',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.zoomReset,
        label: 'Reset Zoom',
        shortcut: 'Ctrl+0',
        disabled: false,
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: COMMAND_IDS.openSettings,
        label: 'Open Settings',
        shortcut: 'Ctrl+,',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.switchTheme,
        label: 'Switch Theme',
        shortcut: 'Ctrl+T',
        disabled: false,
      },
      {
        kind: 'item',
        id: COMMAND_IDS.toggleDevtools,
        label: 'Toggle Developer Tools',
        shortcut: 'F12',
        state: false,
        disabled: false,
      },
      { kind: 'separator' },
      { kind: 'item', id: COMMAND_IDS.exit, label: 'Exit', disabled: false },
    ])
  })

  it('shows Mac shortcuts on a Mac', () => {
    const shortcuts = buildMenuEntries('mac').flatMap((entry) =>
      entry.kind === 'item' && entry.shortcut !== undefined ? [entry.shortcut] : [],
    )
    expect(shortcuts).toEqual([
      '⌘N',
      '⌘O',
      '⇧⌘O',
      '⌘S',
      '⇧⌘S',
      '⌥⇧2',
      '⌥⇧8',
      '⌘W',
      '⇧⌘W',
      '⌘F',
      '⌘H',
      '⇧⌘F',
      '⌘G',
      '⇧⌘B',
      '⇧⌘L',
      '⌘E',
      '⌘R',
      '⌘=',
      '⌘-',
      '⌘0',
      '⌘,',
      '⌘T',
      'F12',
    ])
  })

  it('lists Open Settings but not Open settings.json in the menu, and both in the palette rows (ISC-347)', () => {
    const inMenu = buildMenuEntries('other').flatMap((entry) =>
      entry.kind === 'item' ? [[entry.id, entry.label]] : [],
    )
    expect(inMenu).toEqual(expect.arrayContaining([[COMMAND_IDS.openSettings, 'Open Settings']]))
    expect(inMenu.map(([id]) => id)).not.toContain(COMMAND_IDS.openSettingsFile)
    expect(inMenu.map(([, label]) => label)).not.toContain('Open settings.json')
    const inPalette = commandRows('').map((row) => [row.key, row.label, row.disabled])
    expect(inPalette).toEqual(
      expect.arrayContaining([
        [COMMAND_IDS.openSettings, 'Open Settings', false],
        [COMMAND_IDS.openSettingsFile, 'Open settings.json', false],
      ]),
    )
    // Typing finds them too.
    expect(commandRows('settings').map((row) => row.key)).toEqual(
      expect.arrayContaining([COMMAND_IDS.openSettings, COMMAND_IDS.openSettingsFile]),
    )
  })

  it('greys out Close Tab while there is no tab, and Save while nothing is edited', () => {
    const disabled = () =>
      buildMenuEntries('other').flatMap((entry) =>
        entry.kind === 'item' && entry.disabled === true ? [entry.id] : [],
      )
    expect(disabled()).toEqual([
      COMMAND_IDS.save,
      COMMAND_IDS.saveAs,
      COMMAND_IDS.revert,
      COMMAND_IDS.closeTab,
      COMMAND_IDS.closeAll,
      COMMAND_IDS.find,
      COMMAND_IDS.replace,
      COMMAND_IDS.goToLine,
      COMMAND_IDS.toggleRawSource,
      COMMAND_IDS.toggleReadingView,
    ])
    openNewTab('a.md')
    // The test tab has no document, so the commands that need one stay off.
    expect(disabled()).toEqual([
      COMMAND_IDS.save,
      COMMAND_IDS.saveAs,
      COMMAND_IDS.revert,
      COMMAND_IDS.find,
      COMMAND_IDS.replace,
      COMMAND_IDS.goToLine,
    ])
  })

  it('leaves Find Next and Find Previous out of the menu, which they would make too tall; their keys stay (ISC-1040)', () => {
    openNewTab('a.md')
    const ids = buildMenuEntries('other').flatMap((entry) =>
      entry.kind === 'item' ? [entry.id] : [],
    )
    expect(ids).not.toContain(COMMAND_IDS.findNext)
    expect(ids).not.toContain(COMMAND_IDS.findPrevious)
    expect(getCommand(COMMAND_IDS.findNext)).toBeDefined()
    expect(getCommand(COMMAND_IDS.findPrevious)).toBeDefined()
  })

  it('leaves out a command that is not registered', () => {
    removeCommands()
    expect(buildMenuEntries('other').filter((entry) => entry.kind === 'item')).toEqual([])
  })

  it('has an id on every item that runs the same command as its shortcut', async () => {
    openNewTab('a.md')
    const split = buildMenuEntries('other').find(
      (entry) => entry.kind === 'item' && entry.label === 'Split Right',
    )
    if (split?.kind !== 'item') throw new Error('no Split Right entry')
    await runCommand(split.id)
    const fromMenu = panesOf(workbenchLayout.value).length

    resetWorkbench()
    openNewTab('a.md')
    const target = new EventTarget()
    const remove = installKeybindings(target, 'other')
    target.dispatchEvent(
      Object.assign(new Event('keydown', { cancelable: true }), {
        key: '@',
        code: 'Digit2',
        ctrlKey: false,
        altKey: true,
        shiftKey: true,
        metaKey: false,
      }),
    )
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    remove()
    expect(panesOf(workbenchLayout.value).length).toBe(fromMenu)
    expect(fromMenu).toBe(2)
  })
})
