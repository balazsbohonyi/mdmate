// @vitest-environment jsdom
/**
 * The view button and Toggle Reading View (P9.2-T30, ISC-1117 to ISC-1120): the button is on a
 * Markdown tab only, shows the view a press goes to with its three lines of hint, switches only its
 * own tab, and the command does the same for the active tab.
 */
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { getCommand, runCommand, shortcutLabel } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { installKeybindings } from '@/workbench/keyboard'
import PaneView from '@/workbench/PaneView.vue'
import { panesOf } from '@/workbench/splitTree'
import {
  closeTabById,
  openSettingsTab,
  openThemePreviewTab,
  resetWorkbench,
  selectTab,
  setTabView,
  tabView,
  workbenchLayout,
} from '@/workbench/store'
import { toggleReading, viewButtonHint } from '@/workbench/viewMode'
import { beforeReadingOf } from '@/workbench/store'

let app: App | undefined
let removeCommands: () => void

function mountPanes(): void {
  const parent = document.createElement('div')
  document.body.append(parent)
  const panes = () =>
    panesOf(workbenchLayout.value).map((pane) =>
      h(PaneView, {
        key: pane.id,
        pane,
        active: pane.id === workbenchLayout.value.activePane,
      }),
    )
  app = createApp({ render: () => h(TooltipProvider, null, { default: panes }) })
  app.mount(parent)
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const button = (): HTMLButtonElement | null => document.querySelector('[data-view-toggle]')

/** The editor on screen is in reading view, as its own state says. */
function readingOnScreen(): boolean {
  const element = document.querySelector<HTMLElement>('.cm-editor')
  const view = element === null ? null : EditorView.findFromDOM(element)
  return view?.dom.classList.contains('cm-reading') === true
}

async function start(): Promise<[string, string]> {
  setHost(
    createMockHost({
      files: {
        '/n/a.md': '# A\n\ntext\n',
        '/n/b.md': '# B\n\ntext\n',
        '/n/c.txt': 'plain\n',
        '/n/d.md': '# D\n',
      },
    }),
  )
  const a = await openPath('/n/a.md')
  const b = await openPath('/n/b.md')
  mountPanes()
  await settle()
  return [a, b]
}

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  resetWorkbench()
  resetDocuments()
  removeCommands = registerDefaultCommands()
})

afterEach(() => {
  app?.unmount()
  app = undefined
  removeCommands()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
  document.body.replaceChildren()
})

describe('ISC-1117: the button is on Markdown tabs only', () => {
  it('is over the top right of a Markdown tab and out of the text, with no room taken', async () => {
    await start()
    const found = button()
    expect(found).not.toBeNull()
    expect(found?.classList.contains('absolute')).toBe(true)
    expect(found?.classList.contains('top-1.5')).toBe(true)
    // Laid over the editor, not in its flow, and left of the minimap and scrollbar by their room.
    expect(found?.style.right).toMatch(/^\d+px$/)
    expect(found?.parentElement?.contains(document.querySelector('.cm-editor'))).toBe(true)
  })

  it('is not on a text, a Settings or a Theme preview tab', async () => {
    const [a] = await start()
    const text = await openPath('/n/c.txt')
    selectTab(text)
    await settle()
    expect(button()).toBeNull()

    selectTab(openSettingsTab())
    await settle()
    expect(button()).toBeNull()

    selectTab(openThemePreviewTab())
    await settle()
    expect(button()).toBeNull()

    selectTab(a)
    await settle()
    expect(button()).not.toBeNull()
  })
})

describe('ISC-1144: the button is a filled circle, 25% larger', () => {
  it('is 35 px, round, bordered and filled in the tab strip colour, with a 20 px icon', async () => {
    await start()
    const found = button()
    const classes = found?.classList
    expect(classes?.contains('size-[35px]')).toBe(true)
    expect(classes?.contains('rounded-full')).toBe(true)
    expect(classes?.contains('border')).toBe(true)
    expect(classes?.contains('border-border')).toBe(true)
    // The tab strip's own token, opaque: no translucent fill and no blur behind it.
    expect(classes?.contains('bg-tabstrip')).toBe(true)
    expect(
      [...(classes ?? [])].some((name) => name.includes('backdrop') || name.includes('/')),
    ).toBe(false)
    expect(found?.querySelector('svg')?.classList.contains('size-5')).toBe(true)
  })
})

describe('ISC-1117 and ISC-1144: the button sits by the minimap and the scrollbar', () => {
  /** A ResizeObserver a test can fire, and the elements it watches. */
  const observers: { fire: () => void }[] = []
  const original = globalThis.ResizeObserver

  beforeEach(() => {
    observers.length = 0
    globalThis.ResizeObserver = class {
      readonly #callback: () => void
      constructor(callback: () => void) {
        this.#callback = callback
        observers.push({ fire: () => this.#callback() })
      }
      observe = (): undefined => undefined
      unobserve = (): undefined => undefined
      disconnect = (): undefined => undefined
    } as unknown as typeof ResizeObserver
  })

  afterEach(() => {
    globalThis.ResizeObserver = original
  })

  it("has its centre on the minimap's edge, and a gap beside the scrollbar when the minimap goes", async () => {
    await start()
    const scroller = document.querySelector<HTMLElement>('.cm-scroller')
    if (scroller === null) throw new Error('no scroller')
    // A scrollbar of 9 px: the box is 9 wider than what is inside it.
    Object.defineProperty(scroller, 'offsetWidth', { configurable: true, value: 500 })
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 491 })
    const minimap = document.createElement('div')
    minimap.className = 'cm-md-minimap'
    Object.defineProperty(minimap, 'offsetWidth', { configurable: true, value: 100 })
    document.querySelector('.cm-editor')?.append(minimap)

    for (const observer of observers) observer.fire()
    await settle()
    expect(button()?.style.right).toBe('91.5px')

    minimap.remove()
    for (const observer of observers) observer.fire()
    await settle()
    expect(button()?.style.right).toBe('17px')
  })
})

describe('ISC-1117: the button follows a minimap made after the room was measured', () => {
  it('moves left of a minimap that appears, and back when it goes, with no resize of the scroller', async () => {
    await start()
    const scroller = document.querySelector<HTMLElement>('.cm-scroller')
    if (scroller === null) throw new Error('no scroller')
    Object.defineProperty(scroller, 'offsetWidth', { configurable: true, value: 500 })
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 491 })
    // A tab put in the pane swaps the editor's state; its minimap is made a frame later, at the
    // width the one before had, so the scroller keeps its size and only the minimap's arrival tells.
    const minimap = document.createElement('div')
    minimap.className = 'cm-md-minimap'
    Object.defineProperty(minimap, 'offsetWidth', { configurable: true, value: 100 })
    document.querySelector('.cm-editor')?.append(minimap)
    await settle()
    expect(button()?.style.right).toBe('91.5px')

    minimap.remove()
    await settle()
    expect(button()?.style.right).toBe('17px')
  })
})

describe('ISC-1118: the icon and the hint follow the view', () => {
  it('draws the glasses in live and source and the pencil in reading', async () => {
    const [a] = await start()
    selectTab(a)
    await settle()
    const label = (): string | null | undefined => button()?.getAttribute('aria-label')
    expect(label()).toBe('Read this file')
    expect(button()?.querySelector('.lucide-glasses')).not.toBeNull()

    setTabView(a, 'source')
    await settle()
    expect(button()?.querySelector('.lucide-glasses')).not.toBeNull()

    setTabView(a, 'reading')
    await settle()
    expect(label()).toBe('Edit this file')
    expect(button()?.querySelector('.lucide-pencil')).not.toBeNull()
    expect(button()?.querySelector('.lucide-glasses')).toBeNull()
  })

  it('has the three lines of the hint for each view', () => {
    expect(viewButtonHint('live')).toBe(
      'Current view: editing\nClick to read\nCtrl+click to open to the right',
    )
    expect(viewButtonHint('source')).toBe(viewButtonHint('live'))
    expect(viewButtonHint('reading')).toBe(
      'Current view: reading\nClick to edit\nCtrl+click to open to the right',
    )
  })
})

describe('ISC-1119: a press switches only its own tab', () => {
  it('goes between reading and the editing view the tab had, and leaves the others alone', async () => {
    const [a, b] = await start()
    selectTab(a)
    await settle()
    setTabView(a, 'source')
    await settle()

    button()?.click()
    await settle()
    expect(tabView(a)).toBe('reading')
    expect(tabView(b)).toBe('live')
    expect(readingOnScreen()).toBe(true)

    button()?.click()
    await settle()
    expect(tabView(a)).toBe('source')
    expect(readingOnScreen()).toBe(false)

    const c = await openPath('/n/d.md')
    expect(tabView(c)).toBe('live')
  })

  it('goes back to live for a tab that was never edited in source', async () => {
    const [, b] = await start()
    expect(toggleReading(b)).toBe('reading')
    expect(toggleReading(b)).toBe('live')
  })

  it('forgets what a closed tab showed before reading', async () => {
    const [a] = await start()
    setTabView(a, 'source')
    toggleReading(a)
    expect(beforeReadingOf(a).view).toBe('source')
    closeTabById(a)
    expect(beforeReadingOf(a)).toEqual({ view: 'live', plain: false })
  })

  it('does nothing on a Ctrl+click, which is the other action of the button', async () => {
    const [a] = await start()
    selectTab(a)
    await settle()
    button()?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    await settle()
    expect(tabView(a)).toBe('live')
  })
})

describe('ISC-1120: the Toggle Reading View command', () => {
  it('is in the View group, and in the menu', async () => {
    const command = getCommand(COMMAND_IDS.toggleReadingView)
    expect(command?.title).toBe('Toggle Reading View')
    expect(command?.group).toBe('View')
    const { buildMenuEntries } = await import('@/shell/menuEntries')
    const ids = buildMenuEntries('other').flatMap((entry) =>
      entry.kind === 'item' ? [entry.id] : [],
    )
    expect(ids).toContain(COMMAND_IDS.toggleReadingView)
  })

  it('shows On while the active tab reads, and acts on the active tab only', async () => {
    const [a, b] = await start()
    const command = getCommand(COMMAND_IDS.toggleReadingView)
    selectTab(a)
    await settle()
    expect(command?.state?.()).toBe(false)
    await runCommand(COMMAND_IDS.toggleReadingView)
    expect(tabView(a)).toBe('reading')
    expect(tabView(b)).toBe('live')
    expect(command?.state?.()).toBe(true)

    selectTab(b)
    await settle()
    expect(command?.state?.()).toBe(false)
    await runCommand(COMMAND_IDS.toggleReadingView)
    await runCommand(COMMAND_IDS.toggleReadingView)
    expect(tabView(b)).toBe('live')
    expect(tabView(a)).toBe('reading')
  })

  it('is disabled without a Markdown tab', async () => {
    await start()
    const text = await openPath('/n/c.txt')
    selectTab(text)
    await settle()
    const command = getCommand(COMMAND_IDS.toggleReadingView)
    expect(command?.enabled?.()).toBe(false)
    await expect(runCommand(COMMAND_IDS.toggleReadingView)).resolves.toBe(false)
    selectTab(openSettingsTab())
    expect(command?.enabled?.()).toBe(false)
  })
})

describe('ISC-1151: Ctrl+R toggles the reading view', () => {
  let uninstall: () => void

  beforeEach(() => {
    uninstall = installKeybindings(document, 'other')
  })

  afterEach(() => {
    uninstall()
  })

  const ctrlR = { key: 'r', code: 'KeyR', ctrlKey: true }

  /** Sends a keydown from `from`, as a key press bubbles up to the page, and returns the event. */
  function press(from: EventTarget, props: Record<string, unknown>): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...props })
    from.dispatchEvent(event)
    return event
  }

  it('is the shortcut of the command, shown in the palette and the View menu as Ctrl+R', async () => {
    expect(getCommand(COMMAND_IDS.toggleReadingView)?.keybinding).toBe('Mod+R')
    expect(shortcutLabel(COMMAND_IDS.toggleReadingView, 'other')).toBe('Ctrl+R')
    const { buildMenuEntries } = await import('@/shell/menuEntries')
    const entry = buildMenuEntries('other').find(
      (item) => item.kind === 'item' && item.id === COMMAND_IDS.toggleReadingView,
    )
    expect(entry).toBeDefined()
  })

  it('switches the active Markdown tab, from the page and from inside the editor, once a press', async () => {
    const [a, b] = await start()
    selectTab(a)
    await settle()
    expect(press(document.body, ctrlR).defaultPrevented).toBe(true)
    await settle()
    expect(tabView(a)).toBe('reading')

    // From inside the editor, where CodeMirror asks the app first and the page hears it too.
    const content = document.querySelector('.cm-content')
    if (content === null) throw new Error('no editor')
    expect(press(content, ctrlR).defaultPrevented).toBe(true)
    await settle()
    expect(tabView(a)).toBe('live')
    expect(tabView(b)).toBe('live')
  })

  it('switches from the input of the find bar too, which has the focus when it opens', async () => {
    const [a] = await start()
    selectTab(a)
    await settle()
    await runCommand(COMMAND_IDS.find)
    await settle()
    const field = document.querySelector<HTMLInputElement>('[data-find-input]')
    if (field === null) throw new Error('no find bar')
    field.focus()
    expect(document.activeElement).toBe(field)
    expect(press(field, ctrlR).defaultPrevented).toBe(true)
    await settle()
    expect(tabView(a)).toBe('reading')
  })

  it('is still taken from the page where the command is disabled, so the window never reloads', async () => {
    await start()
    const text = await openPath('/n/c.txt')
    selectTab(text)
    await settle()
    expect(getCommand(COMMAND_IDS.toggleReadingView)?.enabled?.()).toBe(false)
    expect(press(document.body, ctrlR).defaultPrevented).toBe(true)
    await settle()
    expect(tabView(text)).toBe('live')

    selectTab(openSettingsTab())
    await settle()
    expect(press(document.body, ctrlR).defaultPrevented).toBe(true)
    selectTab(openThemePreviewTab())
    await settle()
    expect(press(document.body, ctrlR).defaultPrevented).toBe(true)
  })

  it('leaves Ctrl+Shift+R and a plain R alone, which this command does not take', async () => {
    const [a] = await start()
    selectTab(a)
    await settle()
    press(document.body, { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true })
    press(document.body, { key: 'r', code: 'KeyR' })
    await settle()
    expect(tabView(a)).toBe('live')
  })
})
