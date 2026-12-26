// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const close = vi.fn(() => Promise.resolve())
vi.mock('@/platform', () => ({
  getHost: () => Promise.resolve({ windowControls: { close } }),
}))

import {
  clearCommands,
  getCommand,
  listCommands,
  runCommand,
  shortcutLabel,
} from '@/workbench/commands'
import { menuOpen, openedByButton, wasOpenedByKey } from '@/shell/menuState'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { installKeybindings } from '@/workbench/keyboard'
import { isRawTab } from '@/workbench/viewMode'
import { sidebarVisible } from '@/workbench/sidebar'
import { findPane, panesOf, type Layout } from '@/workbench/splitTree'
import {
  moveTabTo,
  openSettingsTab,
  resetWorkbench,
  selectTab,
  setTabView,
  settingsTabId,
  tabRecord,
  tabTitle,
  tabView,
  workbenchLayout,
} from '@/workbench/store'
import { openNewTab } from '../helpers/tabs'

let target: EventTarget
let removeKeybindings: () => void
let removeCommands: () => void

function keydown(props: Record<string, unknown>): Event {
  const event = Object.assign(new Event('keydown', { cancelable: true }), {
    key: '',
    code: '',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...props,
  })
  target.dispatchEvent(event)
  return event
}

/** The key presses a user would make for each default command, as a Windows keyboard sends them. */
const keys = {
  splitRight: { key: '@', code: 'Digit2', altKey: true, shiftKey: true },
  splitDown: { key: '*', code: 'Digit8', altKey: true, shiftKey: true },
  closeTab: { key: 'w', code: 'KeyW', ctrlKey: true },
  toggleSidebar: { key: 'B', code: 'KeyB', ctrlKey: true, shiftKey: true },
  toggleRawSource: { key: 'e', code: 'KeyE', ctrlKey: true },
  openSettings: { key: ',', code: 'Comma', ctrlKey: true },
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function shape(layout: Layout): string {
  const walk = (node: Layout['root']): string =>
    node.kind === 'split'
      ? `${node.direction}(${node.children.map(walk).join(' ')})`
      : `[${node.tabs.map(tabTitle).join(',')}]`
  return walk(layout.root)
}

beforeEach(() => {
  clearCommands()
  resetWorkbench()
  close.mockClear()
  target = new EventTarget()
  removeCommands = registerDefaultCommands()
  removeKeybindings = installKeybindings(target, 'other')
})

afterEach(() => {
  removeKeybindings()
  removeCommands()
  clearCommands()
  resetWorkbench()
})

describe('the default commands', () => {
  it('are registered with the shortcuts a user can see in the menu', () => {
    const shown = Object.fromEntries(
      listCommands().map((command) => [command.id, shortcutLabel(command.id, 'other')]),
    )
    expect(shown).toEqual({
      [COMMAND_IDS.newFile]: 'Ctrl+N',
      [COMMAND_IDS.open]: 'Ctrl+O',
      [COMMAND_IDS.openFolder]: 'Ctrl+Shift+O',
      [COMMAND_IDS.quickOpen]: 'Ctrl+P',
      [COMMAND_IDS.commandPalette]: 'Ctrl+Shift+P',
      [COMMAND_IDS.save]: 'Ctrl+S',
      [COMMAND_IDS.saveAs]: 'Ctrl+Shift+S',
      [COMMAND_IDS.revert]: undefined,
      [COMMAND_IDS.rename]: 'F2',
      [COMMAND_IDS.findReferences]: 'Shift+F12',
      [COMMAND_IDS.toggleDevtools]: 'F12',
      [COMMAND_IDS.openMenu]: 'Ctrl+.',
      [COMMAND_IDS.openSettings]: 'Ctrl+,',
      [COMMAND_IDS.openSettingsFile]: undefined,
      [COMMAND_IDS.openKeybindingsFile]: 'Ctrl+Shift+K',
      [COMMAND_IDS.clearRecent]: undefined,
      [COMMAND_IDS.splitRight]: 'Alt+Shift+2',
      [COMMAND_IDS.splitDown]: 'Alt+Shift+8',
      [COMMAND_IDS.moveTabLeft]: 'Ctrl+Alt+ArrowLeft',
      [COMMAND_IDS.moveTabRight]: 'Ctrl+Alt+ArrowRight',
      [COMMAND_IDS.moveTabUp]: 'Ctrl+Alt+ArrowUp',
      [COMMAND_IDS.moveTabDown]: 'Ctrl+Alt+ArrowDown',
      [COMMAND_IDS.closeTab]: 'Ctrl+W',
      [COMMAND_IDS.closeAll]: 'Ctrl+Shift+W',
      [COMMAND_IDS.cycleTabs]: 'Ctrl+Tab',
      [COMMAND_IDS.cycleTabsBack]: 'Ctrl+Shift+Tab',
      [COMMAND_IDS.nextTab]: 'Ctrl+PageDown',
      [COMMAND_IDS.previousTab]: 'Ctrl+PageUp',
      [COMMAND_IDS.find]: 'Ctrl+F',
      [COMMAND_IDS.replace]: 'Ctrl+H',
      [COMMAND_IDS.findNext]: 'F3',
      [COMMAND_IDS.findPrevious]: 'Shift+F3',
      [COMMAND_IDS.findInFolders]: 'Ctrl+Shift+F',
      [COMMAND_IDS.toggleSidebar]: 'Ctrl+Shift+B',
      [COMMAND_IDS.toggleFullScreen]: 'F11',
      [COMMAND_IDS.toggleZenMode]: 'Shift+F11',
      [COMMAND_IDS.showOutline]: 'Ctrl+Shift+L',
      [COMMAND_IDS.focusSidebar]: 'Ctrl+Shift+E',
      [COMMAND_IDS.toggleRawSource]: 'Ctrl+E',
      [COMMAND_IDS.toggleReadingView]: 'Ctrl+R',
      [COMMAND_IDS.toggleContentWidth]: 'Alt+Shift+W',
      [COMMAND_IDS.fold]: 'Ctrl+Shift+[',
      [COMMAND_IDS.unfold]: 'Ctrl+Shift+]',
      [COMMAND_IDS.toggleFold]: undefined,
      [COMMAND_IDS.foldAll]: undefined,
      [COMMAND_IDS.unfoldAll]: undefined,
      [COMMAND_IDS.zoomIn]: 'Ctrl+=',
      [COMMAND_IDS.zoomOut]: 'Ctrl+-',
      [COMMAND_IDS.zoomReset]: 'Ctrl+0',
      [COMMAND_IDS.switchTheme]: 'Ctrl+T',
      [COMMAND_IDS.back]: 'Ctrl+Alt+,',
      [COMMAND_IDS.forward]: 'Ctrl+Alt+.',
      [COMMAND_IDS.goToLine]: 'Ctrl+G',
      [COMMAND_IDS.goToHeading]: undefined,
      [COMMAND_IDS.goToWorkspaceHeading]: undefined,
      [COMMAND_IDS.copyHeadingLink]: undefined,
      [COMMAND_IDS.copyRelativeHeadingLink]: undefined,
      [COMMAND_IDS.bold]: 'Ctrl+B',
      [COMMAND_IDS.italic]: 'Ctrl+I',
      [COMMAND_IDS.link]: 'Ctrl+K',
      [COMMAND_IDS.inlineCode]: 'Ctrl+`',
      [COMMAND_IDS.strikethrough]: 'Alt+Shift+5',
      [COMMAND_IDS.headingUp]: 'Ctrl+Shift+ArrowUp',
      [COMMAND_IDS.headingDown]: 'Ctrl+Shift+ArrowDown',
      [COMMAND_IDS.raiseSection]: undefined,
      [COMMAND_IDS.lowerSection]: undefined,
      [COMMAND_IDS.toggleTask]: 'Ctrl+L',
      [COMMAND_IDS.toggleBulletList]: 'Ctrl+Shift+8',
      [COMMAND_IDS.toggleNumberedList]: 'Ctrl+Shift+7',
      [COMMAND_IDS.toggleBlockquote]: 'Ctrl+Shift+9',
      [COMMAND_IDS.exit]: undefined,
      // The Edit commands show the keys the editor and the browser keep for themselves.
      [COMMAND_IDS.undo]: 'Ctrl+Z',
      [COMMAND_IDS.redo]: 'Ctrl+Y',
      [COMMAND_IDS.cut]: 'Ctrl+X',
      [COMMAND_IDS.copy]: 'Ctrl+C',
      [COMMAND_IDS.paste]: 'Ctrl+V',
      [COMMAND_IDS.pastePlain]: 'Ctrl+Shift+V',
      [COMMAND_IDS.selectAll]: 'Ctrl+A',
      [COMMAND_IDS.renameHeading]: undefined,
    })
  })

  it('can be registered a second time before the first is removed, as hot reload does', () => {
    const removeOld = removeCommands
    removeCommands = registerDefaultCommands()
    expect(listCommands()).toHaveLength(93)
    // The old shell unmounts after the new one has mounted, and removes what it registered.
    removeOld()
    expect(listCommands()).toHaveLength(93)
    expect(shortcutLabel(COMMAND_IDS.toggleSidebar, 'other')).toBe('Ctrl+Shift+B')
  })

  it('can be removed again, and registered again after that', () => {
    removeCommands()
    expect(listCommands()).toEqual([])
    removeCommands = registerDefaultCommands()
    expect(listCommands()).toHaveLength(93)
  })
})

describe('open settings', () => {
  it('makes the Settings tab the active one from its shortcut, Ctrl+, (ISC-346)', async () => {
    openNewTab('a.md')
    expect(settingsTabId()).toBeUndefined()
    const event = keydown(keys.openSettings)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    const tab = settingsTabId()
    expect(tab).toBeDefined()
    expect(findPane(workbenchLayout.value, workbenchLayout.value.activePane)?.activeTab).toBe(tab)
    expect(tabRecord(tab ?? '')).toEqual({ kind: 'settings', category: 'appearance' })
  })

  it('shows the same tab when the shortcut is pressed again, from the command too', async () => {
    keydown(keys.openSettings)
    await settle()
    const tab = settingsTabId()
    openNewTab('a.md')
    await runCommand(COMMAND_IDS.openSettings)
    expect(settingsTabId()).toBe(tab)
    expect(shape(workbenchLayout.value)).toBe('[Settings,a.md]')
  })

  it('ignores a comma without Ctrl, and Ctrl with another key', async () => {
    for (const init of [
      { key: ',', code: 'Comma' },
      { key: ';', code: 'Semicolon', ctrlKey: true },
    ]) {
      const event = keydown(init)
      await settle()
      expect(event.defaultPrevented).toBe(false)
      expect(settingsTabId()).toBeUndefined()
    }
  })
})

describe('open menu', () => {
  it('opens the app menu from Ctrl+. and closes it from the same key, from the command too (ISC-1041)', async () => {
    menuOpen.value = false
    const event = keydown({ key: '.', code: 'Period', ctrlKey: true })
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(menuOpen.value).toBe(true)
    keydown({ key: '.', code: 'Period', ctrlKey: true })
    await settle()
    expect(menuOpen.value).toBe(false)
    await runCommand(COMMAND_IDS.openMenu)
    expect(menuOpen.value).toBe(true)
    menuOpen.value = false
  })

  it('remembers the shortcut opened the menu, so closing it gives the focus back to the editor (ISC-1041)', async () => {
    menuOpen.value = false
    await runCommand(COMMAND_IDS.openMenu)
    expect(wasOpenedByKey()).toBe(true)
    // The key that closes it again does not take that back.
    await runCommand(COMMAND_IDS.openMenu)
    expect(menuOpen.value).toBe(false)
    expect(wasOpenedByKey()).toBe(true)
    openedByButton()
    expect(wasOpenedByKey()).toBe(false)
    menuOpen.value = false
  })

  it('is on the key no other default command has (ISC-1041)', () => {
    const holders = listCommands().filter(
      (command) => shortcutLabel(command.id, 'other') === 'Ctrl+.',
    )
    expect(holders.map((command) => command.id)).toEqual([COMMAND_IDS.openMenu])
  })
})

describe('split right', () => {
  it('makes two side-by-side panes from its shortcut, and the new one is active', async () => {
    openNewTab('a.md')
    const first = workbenchLayout.value.activePane
    const event = keydown(keys.splitRight)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    const layout = workbenchLayout.value
    expect(shape(layout)).toBe('row([a.md] [a.md])')
    expect(panesOf(layout)).toHaveLength(2)
    expect(layout.activePane).not.toBe(first)
    expect(findPane(layout, layout.activePane)?.tabs).toHaveLength(1)
  })

  it('works on an empty pane too, and splits only the active pane', async () => {
    openNewTab('a.md')
    await runCommand(COMMAND_IDS.splitRight)
    await runCommand(COMMAND_IDS.splitRight)
    // The second split divides the new pane, which stays in the same row.
    expect(shape(workbenchLayout.value)).toBe('row([a.md] [a.md] [a.md])')
    resetWorkbench()
    await runCommand(COMMAND_IDS.splitRight)
    expect(shape(workbenchLayout.value)).toBe('row([] [])')
  })
})

describe('split down', () => {
  it('makes two stacked panes from its shortcut', async () => {
    openNewTab('a.md')
    const event = keydown(keys.splitDown)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(shape(workbenchLayout.value)).toBe('column([a.md] [a.md])')
  })

  it('nests a column inside a row when the active pane is already in a row', async () => {
    openNewTab('a.md')
    await runCommand(COMMAND_IDS.splitRight)
    await runCommand(COMMAND_IDS.splitDown)
    expect(shape(workbenchLayout.value)).toBe('row([a.md] column([a.md] [a.md]))')
  })
})

describe('close tab', () => {
  it('closes the active tab of the active pane from its shortcut', async () => {
    openNewTab('a.md')
    openNewTab('b.md')
    expect(shape(workbenchLayout.value)).toBe('[a.md,b.md]')
    keydown(keys.closeTab)
    await settle()
    expect(shape(workbenchLayout.value)).toBe('[a.md]')
  })

  it('closes the tab that is active, not the last one', async () => {
    const a = openNewTab('a.md')
    openNewTab('b.md')
    selectTab(a)
    await runCommand(COMMAND_IDS.closeTab)
    expect(shape(workbenchLayout.value)).toBe('[b.md]')
  })

  it('removes a pane when its last tab closes, and leaves a lone pane empty', async () => {
    openNewTab('a.md')
    await runCommand(COMMAND_IDS.splitRight)
    await runCommand(COMMAND_IDS.closeTab)
    expect(shape(workbenchLayout.value)).toBe('[a.md]')
    await runCommand(COMMAND_IDS.closeTab)
    expect(shape(workbenchLayout.value)).toBe('[]')
  })

  it('is disabled with nothing to close, and its key does nothing', async () => {
    expect(getCommand(COMMAND_IDS.closeTab)?.enabled?.()).toBe(false)
    await expect(runCommand(COMMAND_IDS.closeTab)).resolves.toBe(false)
    const event = keydown(keys.closeTab)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(shape(workbenchLayout.value)).toBe('[]')
  })
})

describe('toggle sidebar', () => {
  it('shows and hides the sidebar from its shortcut', async () => {
    const start = sidebarVisible.value
    keydown(keys.toggleSidebar)
    await settle()
    expect(sidebarVisible.value).toBe(!start)
    keydown(keys.toggleSidebar)
    await settle()
    expect(sidebarVisible.value).toBe(start)
  })
})

describe('toggle raw source', () => {
  const press = async (): Promise<void> => {
    keydown(keys.toggleRawSource)
    await settle()
  }

  it('switches the active tab only, from its shortcut (ISC-1105)', async () => {
    const a = openNewTab('a.md')
    const b = openNewTab('b.md')
    await press()
    expect([isRawTab(a), isRawTab(b)]).toEqual([false, true])
    await press()
    expect([isRawTab(a), isRawTab(b)]).toEqual([false, false])
  })

  it('leaves a tab of the same document in another pane alone (ISC-1105)', async () => {
    openNewTab('a.md')
    await runCommand(COMMAND_IDS.splitRight)
    const [left = '', right = ''] = panesOf(workbenchLayout.value).map(
      (pane) => pane.activeTab ?? '',
    )
    expect(left).not.toBe(right)
    await press()
    expect([isRawTab(left), isRawTab(right)]).toEqual([false, true])
    selectTab(left)
    await press()
    expect([isRawTab(left), isRawTab(right)]).toEqual([true, true])
    await press()
    expect([isRawTab(left), isRawTab(right)]).toEqual([false, true])
  })

  it('opens a new tab in live, whatever the others show (ISC-1104)', async () => {
    const a = openNewTab('a.md')
    await press()
    const b = openNewTab('b.md')
    expect(tabView(b)).toBe('live')
    expect(tabView(a)).toBe('source')
  })

  it('goes from reading to source and from source to live, never to reading (ISC-1106)', async () => {
    const a = openNewTab('a.md')
    setTabView(a, 'reading')
    await press()
    expect(tabView(a)).toBe('source')
    await press()
    expect(tabView(a)).toBe('live')
    await press()
    expect(tabView(a)).toBe('source')
  })

  it('keeps the view of a tab that moves to another pane or place (ISC-1107)', async () => {
    const a = openNewTab('a.md')
    const b = openNewTab('b.md')
    await press()
    setTabView(a, 'reading')
    await runCommand(COMMAND_IDS.splitRight)
    const target = workbenchLayout.value.activePane
    moveTabTo(b, target, 0)
    moveTabTo(a, target, 1)
    expect(findPane(workbenchLayout.value, target)?.tabs.slice(0, 2)).toEqual([b, a])
    expect([tabView(a), tabView(b)]).toEqual(['reading', 'source'])
    moveTabTo(a, target, 0)
    expect([tabView(a), tabView(b)]).toEqual(['reading', 'source'])
  })

  it('is disabled with no tab, and its key does nothing', async () => {
    expect(getCommand(COMMAND_IDS.toggleRawSource)?.enabled?.()).toBe(false)
    await expect(runCommand(COMMAND_IDS.toggleRawSource)).resolves.toBe(false)
  })

  it('is disabled on a tab that is not Markdown', () => {
    openSettingsTab()
    expect(getCommand(COMMAND_IDS.toggleRawSource)?.enabled?.()).toBe(false)
  })
})

describe('exit', () => {
  it('closes the window through the host', async () => {
    await expect(runCommand(COMMAND_IDS.exit)).resolves.toBe(true)
    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe('keys that are not shortcuts', () => {
  it('change nothing', async () => {
    openNewTab('a.md')
    const before = shape(workbenchLayout.value)
    const ignored = [
      { key: '@', code: 'Digit2', shiftKey: true },
      { key: 'w', code: 'KeyW' },
      { key: '@', code: 'Digit2', ctrlKey: true, altKey: true, shiftKey: true },
      // Ctrl+B was here until P5-T4 made it bold; Ctrl+J is still free.
      { key: 'j', code: 'KeyJ', ctrlKey: true },
    ]
    for (const props of ignored) {
      const event = keydown(props)
      expect(event.defaultPrevented).toBe(false)
    }
    await settle()
    expect(shape(workbenchLayout.value)).toBe(before)
  })
})

describe('ISC-412: every command is in one of the eight groups', () => {
  it('splits the built-in commands as the owner agreed, by id', () => {
    const byGroup: Record<string, string[]> = {}
    for (const command of listCommands()) (byGroup[command.group] ??= []).push(command.id)
    const ids = (...keys: (keyof typeof COMMAND_IDS)[]): string[] =>
      keys.map((key) => COMMAND_IDS[key]).sort()
    const sorted = Object.fromEntries(
      Object.entries(byGroup).map(([group, list]) => [group, [...list].sort()]),
    )
    expect(sorted).toEqual({
      File: ids(
        'newFile',
        'open',
        'openFolder',
        'quickOpen',
        'save',
        'saveAs',
        'revert',
        'rename',
        'findReferences',
        'clearRecent',
      ),
      Edit: ids('undo', 'redo', 'cut', 'copy', 'paste', 'pastePlain', 'selectAll', 'renameHeading'),
      Find: ids('find', 'replace', 'findNext', 'findPrevious', 'findInFolders'),
      Formatting: ids(
        'bold',
        'italic',
        'link',
        'inlineCode',
        'strikethrough',
        'headingUp',
        'headingDown',
        'raiseSection',
        'lowerSection',
        'toggleTask',
        'toggleBulletList',
        'toggleNumberedList',
        'toggleBlockquote',
      ),
      View: ids(
        'toggleSidebar',
        'toggleFullScreen',
        'toggleZenMode',
        'focusSidebar',
        'showOutline',
        'toggleRawSource',
        'toggleReadingView',
        'toggleWordWrap',
        'toggleLineNumbers',
        'toggleStickyHeadings',
        'toggleMinimap',
        'toggleMath',
        'toggleMermaid',
        'toggleMermaidLivePreview',
        'toggleCenterDiagrams',
        'toggleHtml',
        'toggleContentWidth',
        'toggleAutoReveal',
        'fold',
        'unfold',
        'toggleFold',
        'foldAll',
        'unfoldAll',
        'switchTheme',
        'commandPalette',
        'zoomIn',
        'zoomOut',
        'zoomReset',
      ),
      'Tabs & Navigation': ids(
        'splitRight',
        'splitDown',
        'moveTabLeft',
        'moveTabRight',
        'moveTabUp',
        'moveTabDown',
        'closeTab',
        'closeAll',
        'cycleTabs',
        'cycleTabsBack',
        'nextTab',
        'previousTab',
        'back',
        'forward',
        'goToLine',
        'goToHeading',
        'goToWorkspaceHeading',
        'copyHeadingLink',
        'copyRelativeHeadingLink',
      ),
      App: ids(
        'openMenu',
        'openSettings',
        'openSettingsFile',
        'openKeybindingsFile',
        'toggleDevtools',
        'exit',
      ),
      Help: ids('keyboardShortcuts', 'releaseNotes', 'openConfigFolder', 'about'),
    })
    expect(Object.values(byGroup).map((list) => list.length)).toEqual(
      expect.arrayContaining([10, 8, 5, 13, 28, 19, 6, 4]),
    )
    expect(listCommands()).toHaveLength(93)
  })

  it('has a group for every id the table names, so none is left out of the page', () => {
    for (const id of Object.values(COMMAND_IDS)) expect(getCommand(id)?.group).toBeDefined()
  })
})
