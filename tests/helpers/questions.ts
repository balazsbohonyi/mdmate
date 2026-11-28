/**
 * Every question the app asks, opened the way a user opens it: the four popup questions and the
 * seven question bars. The tests of their keyboard (`tests/components/`) share it.
 */
import { afterEach, beforeEach } from 'vitest'
import { nextTick, type App, type Component } from 'vue'
import { followLinkFrom, pendingLink } from '@/documents/links'
import {
  documentOfTab,
  followerOfTab,
  openPath,
  requestCloseTab,
  requestRevert,
  resetDocuments,
  watchDisk,
} from '@/documents/store'
import FontPresetCards from '@/features/settings/FontPresetCards.vue'
import ResetAllDialog from '@/features/settings/ResetAllDialog.vue'
import SettingsView from '@/features/settings/SettingsView.vue'
import { loadSettings, resetSettingsState, watchSettingsFile } from '@/features/settings/store'
import { loadFontPresets, resetFontPresetsState } from '@/features/fontPresets/store'
import {
  loadThemes,
  resetThemesState,
  settledThemes,
  watchThemesFolder,
} from '@/features/themes/store'
import RewriteBanner from '@/features/links/RewriteBanner.vue'
import { rewriteState } from '@/features/links/rewrite'
import CopyBanner from '@/features/tree/CopyBanner.vue'
import DeleteDialog from '@/features/tree/DeleteDialog.vue'
import {
  cancelCopy,
  cancelDelete,
  commitNaming,
  copyDropInto,
  renameRow,
  requestDelete,
} from '@/features/tree/ops'
import { resetTree, restoreWorkspace } from '@/features/tree/store'
import { resetSettings, settings } from '@/lib/settings'
import { setHost } from '@/platform'
import {
  createMockHost,
  MOCK_FONT_PRESETS_FOLDER,
  MOCK_SETTINGS_FILE,
  MOCK_THEMES_FOLDER,
  type MockHost,
} from '@/platform/mock'
import { openSettingsTab, resetWorkbench } from '@/workbench/store'
import PaneNotice from '@/workbench/PaneNotice.vue'
import { tooltipApp } from './tooltips'

export type PopupName = 'delete' | 'reset' | 'themeDelete' | 'presetDelete'
export type BarName =
  'close' | 'revert' | 'conflict' | 'link' | 'saveFirst' | 'nameTaken' | 'updateLinks'

Object.assign(HTMLElement.prototype, {
  hasPointerCapture: () => false,
  setPointerCapture: () => undefined,
  releasePointerCapture: () => undefined,
  scrollIntoView: () => undefined,
})

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export async function flush(): Promise<void> {
  for (let round = 0; round < 10; round++) {
    await settle()
    await nextTick()
  }
}

const A = '/work/a.md'

const FILES: Record<string, string> = {
  [A]: '# a\n',
  '/work/other.md': 'other\n',
  '/work/spec.pdf': 'pdf',
  '/work/old.md': '# old\n',
  '/work/links.md': '[o](old.md)\n',
  '/work/dest/one.md': 'one',
  '/work/dest/two.md': 'two',
  '/outside/one.md': 'new one',
  '/outside/two.md': 'new two',
  [MOCK_SETTINGS_FILE]: '{ "editor": { "wordWrap": false } }\n',
  [`${MOCK_THEMES_FOLDER}/Zed.json`]: '{ "name": "Zed", "base": "light", "colors": {} }',
}

let current: MockHost
const apps: { app: App; root: HTMLElement }[] = []
const stops: (() => void)[] = []

export const host = (): MockHost => current

function mount(component: Component, props: Record<string, unknown> = {}): HTMLElement {
  const root = document.createElement('div')
  document.body.append(root)
  const app = tooltipApp(component, props)
  app.mount(root)
  apps.push({ app, root })
  return root
}

/** Registers the fresh host and the clean-up every question test needs. */
export function useQuestionHarness(): void {
  beforeEach(async () => {
    resetTree()
    resetDocuments()
    resetWorkbench()
    resetSettings()
    resetSettingsState()
    resetThemesState()
    resetFontPresetsState()
    pendingLink.value = null
    rewriteState.value = null
    current = createMockHost({ files: { ...FILES }, roots: ['/work'] })
    setHost(current)
    await restoreWorkspace(['/work/dest'])
    await flush()
  })
  afterEach(async () => {
    cancelDelete()
    cancelCopy()
    await settledThemes()
    for (const stop of stops.splice(0)) stop()
    for (const { app, root } of apps.splice(0)) {
      app.unmount()
      root.remove()
    }
    document.body.replaceChildren()
    resetTree()
    resetDocuments()
    resetWorkbench()
    resetSettings()
    resetSettingsState()
    setHost(undefined)
  })
}

function need<T extends Element>(selector: string, within: ParentNode = document): T {
  const found = within.querySelector<T>(selector)
  if (found === null) throw new Error(`nothing matches ${selector}`)
  return found
}

/** Opens a menu from its button, as the keyboard does. */
async function openMenu(trigger: HTMLElement): Promise<void> {
  trigger.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  await flush()
}

export async function openPopup(name: PopupName): Promise<HTMLElement> {
  let selector: string
  switch (name) {
    case 'delete':
      mount(DeleteDialog)
      await requestDelete(A)
      selector = '[data-delete-dialog]'
      break
    case 'reset':
      mount(ResetAllDialog, { kind: 'settings', open: true })
      selector = '[data-reset-dialog]'
      break
    case 'themeDelete':
      await loadSettings()
      await loadThemes()
      stops.push(await watchSettingsFile(), await watchThemesFolder())
      mount(SettingsView, { tabId: openSettingsTab('appearance') })
      await flush()
      await openMenu(need<HTMLElement>('[data-theme-item="Zed"] [data-theme-menu]'))
      need<HTMLElement>('[data-theme-delete]').click()
      selector = '[data-theme-delete-dialog]'
      break
    case 'presetDelete':
      current.files.write(
        `${MOCK_FONT_PRESETS_FOLDER}/Studio.json`,
        '{ "name": "Studio", "heading": "Georgia", "body": "Verdana", "code": "Fira Code" }',
      )
      await loadSettings()
      await loadFontPresets()
      mount(FontPresetCards, { modelValue: 'system', customized: false, density: 'comfort' })
      await flush()
      await openMenu(need<HTMLElement>('[data-font-preset-card="Studio"] [data-font-preset-menu]'))
      need<HTMLElement>('[data-font-preset-action="delete"]').click()
      selector = '[data-font-preset-delete-dialog]'
      break
  }
  await flush()
  return need<HTMLElement>(selector)
}

export async function openTab(path: string): Promise<string> {
  const tab = await openPath(path)
  await flush()
  return tab
}

export function typeInto(tab: string, text: string): void {
  const follower = followerOfTab(tab)
  if (follower === undefined) throw new Error('no document')
  follower.dispatch({ changes: { from: 0, to: follower.state.doc.length, insert: text } })
}

/** Opens `path`, gives it unsaved text and draws the bars of its tab. */
async function dirtyTab(path: string): Promise<{ tab: string; bars: HTMLElement }> {
  const tab = await openTab(path)
  typeInto(tab, '{"note": "mine"}\n')
  const docId = documentOfTab(tab)?.id ?? -1
  return { tab, bars: mount(PaneNotice, { docId, tabId: tab }) }
}

export async function openBar(name: BarName): Promise<HTMLElement> {
  let bars: HTMLElement
  let selector = '[role="alert"]'
  switch (name) {
    case 'close': {
      const opened = await dirtyTab(A)
      requestCloseTab(opened.tab)
      bars = opened.bars
      break
    }
    case 'revert': {
      bars = (await dirtyTab(A)).bars
      await requestRevert()
      selector = '[data-testid="revert-confirm"]'
      break
    }
    case 'conflict': {
      await watchDisk()
      const asker = document.activeElement
      bars = (await dirtyTab(A)).bars
      if (asker instanceof HTMLElement) asker.focus()
      current.files.write(A, 'theirs\n')
      selector = '[data-testid="conflict-notice"]'
      break
    }
    case 'link': {
      const tab = await openTab(A)
      bars = mount(PaneNotice, { docId: documentOfTab(tab)?.id ?? -1, tabId: tab })
      await followLinkFrom(tab, 'spec.pdf')
      selector = '[data-testid="link-confirm"]'
      break
    }
    case 'saveFirst': {
      await loadSettings()
      await watchDisk()
      stops.push(await watchSettingsFile())
      const tab = await openTab(MOCK_SETTINGS_FILE)
      typeInto(tab, '{"note": "mine"}\n')
      bars = mount(SettingsView, { tabId: openSettingsTab('editor') })
      await flush()
      const asker = need<HTMLElement>('[role="switch"][aria-label="Word wrap"]', bars)
      asker.setAttribute('data-asker', '')
      asker.focus()
      asker.click()
      selector = '[data-settings-confirm]'
      break
    }
    case 'nameTaken': {
      bars = mount(CopyBanner)
      // The mock, like Rust, copies only what was dropped on the window.
      current.simulateDrop(['/outside/one.md', '/outside/two.md'])
      await copyDropInto('/work/dest', ['/outside/one.md', '/outside/two.md'])
      selector = '[data-copy-banner]'
      break
    }
    case 'updateLinks': {
      settings.links.onRename = 'ask'
      bars = mount(RewriteBanner)
      await renameRow('/work/old.md')
      // Resolves only once the question is answered.
      void commitNaming('new.md')
      selector = '[data-rewrite-banner]'
      break
    }
  }
  await flush()
  return need<HTMLElement>(selector, bars)
}

export const focused = (): Element | null => document.activeElement
export const focusedText = (): string => document.activeElement?.textContent.trim() ?? ''

export function button(box: HTMLElement, text: string): HTMLButtonElement {
  const found = [...box.querySelectorAll('button')].find((b) => b.textContent.trim() === text)
  if (found === undefined) throw new Error(`no ${text} button`)
  return found
}

/** A key pressed where the keyboard is. */
export async function press(key: string, more: KeyboardEventInit = {}): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
  ;(document.activeElement ?? document.body).dispatchEvent(event)
  await flush()
  return event
}
