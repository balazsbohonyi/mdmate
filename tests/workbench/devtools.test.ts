// @vitest-environment jsdom
/**
 * Toggle Developer Tools and F12: the command moves the setting and the window together (ISC-851,
 * ISC-852), F12 moves only the window (ISC-853), On or Off follows the window (ISC-854), turning
 * the setting off closes it (ISC-855), and nothing else opens it (ISC-856). The mock host stands in
 * for the window, and closes it on a setting turned off as Rust does.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type App } from 'vue'
import {
  documentOfTab,
  followerOfTab,
  openPath,
  resetDocuments,
  watchDisk,
} from '@/documents/store'
import PaletteHost from '@/features/palette/PaletteHost.vue'
import { commandRows } from '@/features/palette/rows'
import {
  applySettingsText,
  changeSetting,
  loadSettings,
  resetSetting,
  resetSettingsState,
  resolvePendingSettingChange,
  settledRuntime,
} from '@/features/settings/store'
import { resetSettings, settings } from '@/lib/settings'
import { setHost } from '@/platform'
import { createMockHost, MOCK_SETTINGS_FILE, type MockHost } from '@/platform/mock'
import { buildMenuEntries, findMenuItem } from '@/shell/menuEntries'
import { clearCommands, commandState, runCommand } from '@/workbench/commands'
import { refreshDevtools, resetDevtools } from '@/workbench/devtools'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { resetWorkbench } from '@/workbench/store'

let host: MockHost
let removeCommands: (() => void) | undefined
let palette: App | undefined

async function start(file?: string): Promise<void> {
  host = createMockHost(file === undefined ? {} : { files: { [MOCK_SETTINGS_FILE]: file } })
  setHost(host)
  await loadSettings()
  removeCommands = registerDefaultCommands()
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) {
    await settledRuntime()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}
const toggle = async (): Promise<void> => {
  await runCommand(COMMAND_IDS.toggleDevtools)
  await settle()
}
const f12 = async (): Promise<void> => {
  await runCommand(COMMAND_IDS.openDevtools)
  await settle()
}
const shown = (): boolean => host.runtime.devtoolsShown
const state = (): boolean | undefined => commandState(COMMAND_IDS.toggleDevtools)

beforeEach(() => {
  resetSettings()
  resetSettingsState()
  resetDevtools()
})

afterEach(() => {
  palette?.unmount()
  palette = undefined
  removeCommands?.()
  removeCommands = undefined
  clearCommands()
  resetDocuments()
  resetWorkbench()
  setHost(undefined)
})

describe('ISC-851: the toggle opens the window', () => {
  it('turns the setting on and opens it', async () => {
    await start()
    await toggle()
    expect(settings.devtools).toBe(true)
    expect(host.files.read(MOCK_SETTINGS_FILE)).toContain('"devtools": true')
    expect(host.runtime.devtoolsOpened).toBe(1)
    expect(shown()).toBe(true)
    expect(state()).toBe(true)
  })

  it('opens it with the setting already on and no window', async () => {
    await start('{"devtools": true}')
    await toggle()
    expect(settings.devtools).toBe(true)
    expect(host.runtime.devtoolsOpened).toBe(1)
    expect(shown()).toBe(true)
  })

  describe('with unsaved settings.json edits', () => {
    beforeEach(async () => {
      await watchDisk()
    })

    async function dirty(): Promise<void> {
      await start('{}\n')
      const tab = await openPath(MOCK_SETTINGS_FILE)
      const follower = followerOfTab(tab)
      if (follower === undefined) throw new Error('no editor for settings.json')
      follower.dispatch({
        changes: { from: 0, to: follower.state.doc.length, insert: '{"note": "mine"}\n' },
      })
      expect(documentOfTab(tab)?.dirty).toBe(true)
      await toggle()
      expect(shown()).toBe(false)
    }

    it.each(['save', 'discard'] as const)('opens it once the answer is %s', async (answer) => {
      await dirty()
      await resolvePendingSettingChange(answer)
      await settle()
      expect(settings.devtools).toBe(true)
      expect(shown()).toBe(true)
    })

    it('opens nothing after Cancel', async () => {
      await dirty()
      await resolvePendingSettingChange('cancel')
      await settle()
      expect(settings.devtools).toBe(false)
      expect(host.runtime.devtoolsOpened).toBe(0)
    })
  })
})

describe('ISC-852: the toggle closes the window', () => {
  it('closes it and turns the setting off', async () => {
    await start()
    await toggle()
    await toggle()
    expect(shown()).toBe(false)
    expect(settings.devtools).toBe(false)
    expect(state()).toBe(false)
  })

  it('closes a window that is open although the setting is off', async () => {
    await start()
    host.runtime.devtoolsShown = true
    await toggle()
    expect(shown()).toBe(false)
    expect(settings.devtools).toBe(false)
  })
})

describe('ISC-852: with unsaved settings.json edits', () => {
  beforeEach(async () => {
    await watchDisk()
  })

  async function openAndDirty(): Promise<void> {
    await start('{}\n')
    await toggle()
    const tab = await openPath(MOCK_SETTINGS_FILE)
    const follower = followerOfTab(tab)
    if (follower === undefined) throw new Error('no editor for settings.json')
    follower.dispatch({ changes: { from: 0, insert: '// mine\n' } })
    expect(documentOfTab(tab)?.dirty).toBe(true)
    await toggle()
    expect(shown()).toBe(true)
  }

  it.each(['save', 'discard'] as const)('closes it once the answer is %s', async (answer) => {
    await openAndDirty()
    await resolvePendingSettingChange(answer)
    await settle()
    expect(settings.devtools).toBe(false)
    expect(shown()).toBe(false)
  })

  it('leaves it open after Cancel', async () => {
    await openAndDirty()
    await resolvePendingSettingChange('cancel')
    await settle()
    expect(settings.devtools).toBe(true)
    expect(shown()).toBe(true)
  })
})

describe('ISC-853: F12 moves the window and leaves the setting', () => {
  it('opens and closes it', async () => {
    await start('{"devtools": true}')
    const text = host.files.read(MOCK_SETTINGS_FILE)
    await f12()
    expect(shown()).toBe(true)
    await f12()
    expect(shown()).toBe(false)
    expect(settings.devtools).toBe(true)
    expect(host.files.read(MOCK_SETTINGS_FILE)).toBe(text)
  })

  it('opens it again after it was closed by its own button', async () => {
    await start('{"devtools": true}')
    await f12()
    host.runtime.devtoolsShown = false
    await f12()
    expect(shown()).toBe(true)
    expect(host.runtime.devtoolsOpened).toBe(2)
  })

  it('does nothing while the setting is off', async () => {
    await start()
    await f12()
    expect(host.runtime.devtoolsOpened).toBe(0)
  })
})

describe('ISC-854: On or Off follows the window', () => {
  it('reads Off after the window was closed from outside, and the toggle opens it', async () => {
    await start()
    await toggle()
    host.runtime.devtoolsShown = false
    await refreshDevtools()
    expect(settings.devtools).toBe(true)
    expect(state()).toBe(false)
    expect(findMenuItem(buildMenuEntries('other'), COMMAND_IDS.toggleDevtools)?.state).toBe(false)
    expect(
      commandRows('developer tools').find((r) => r.key === COMMAND_IDS.toggleDevtools)?.state,
    ).toBe(false)
    await toggle()
    expect(shown()).toBe(true)
    expect(settings.devtools).toBe(true)
  })

  it('reads Off with the setting on and no window', async () => {
    await start('{"devtools": true}')
    expect(state()).toBe(false)
  })

  it('the palette looks at the window as it opens', async () => {
    await start()
    host.runtime.devtoolsShown = true
    palette = createApp(PaletteHost, { mode: 'commands' })
    const root = document.createElement('div')
    document.body.append(root)
    palette.mount(root)
    await vi.waitFor(() => {
      expect(state()).toBe(true)
    })
  })
})

describe('ISC-855: turning the setting off closes the window', () => {
  it.each<[string, () => unknown]>([
    ['on the Settings screen', () => changeSetting('devtools', false)],
    ['by a reset of the setting', () => resetSetting('devtools')],
    ['in settings.json', () => applySettingsText('{"devtools": false}')],
  ])('%s', async (_way, turnOff) => {
    await start('{"devtools": true}')
    await f12()
    await turnOff()
    await settle()
    expect(settings.devtools).toBe(false)
    expect(shown()).toBe(false)
  })
})

describe('ISC-856: nothing else opens the window', () => {
  it('not startup, not the screen and not the file', async () => {
    await start('{"devtools": true}')
    await settle()
    await changeSetting('devtools', false)
    await changeSetting('devtools', true)
    applySettingsText('{"devtools": false}')
    applySettingsText('{"devtools": true}')
    await settle()
    expect(settings.devtools).toBe(true)
    expect(host.runtime.devtoolsOpened).toBe(0)
    expect(shown()).toBe(false)
  })
})
