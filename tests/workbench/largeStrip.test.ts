// @vitest-environment jsdom
// The strip under a Markdown tab that shows its source because of its size (P9.1-T66).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { runCommand, setKeybindingOverrides } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { openFind, resetFind } from '@/workbench/find'
import PaneView from '@/workbench/PaneView.vue'
import { resetRawModes } from '@/workbench/rawMode'
import { panesOf } from '@/workbench/splitTree'
import { resetWorkbench, workbenchLayout } from '@/workbench/store'

// A small limit stands in for the real one, so that a "large" text opens and parses quickly.
vi.mock('@/documents/largeFile', async (original) => ({
  ...(await original<typeof import('@/documents/largeFile')>()),
  LARGE_FILE_BYTES: 100_000,
  isLargeFile: (bytes: number) => bytes > 100_000,
}))

const LARGE = '## Heading\n\nSome **bold** text.\n\n'.repeat(4000)
const FILES = {
  '/n/large.md': LARGE,
  '/n/small.md': '# Small\n',
  '/n/large.js': 'const answer = 42\n'.repeat(8000),
}

let app: App | undefined
let removeCommands: () => void

function mountPanes(): void {
  const parent = document.createElement('div')
  document.body.append(parent)
  const panes = () =>
    panesOf(workbenchLayout.value).map((pane) =>
      h(PaneView, { key: pane.id, pane, active: pane.id === workbenchLayout.value.activePane }),
    )
  app = createApp({ render: () => h(TooltipProvider, null, { default: panes }) })
  app.mount(parent)
}

const strips = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="large-file-strip"]'),
]

const said = (): string => strips()[0]?.textContent.replace(/\s+/g, ' ').trim() ?? ''

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 500; i++) {
    await nextTick()
    if (done()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('it never happened')
}

async function open(path: keyof typeof FILES): Promise<void> {
  await openPath(path)
  mountPanes()
  await until(() => document.querySelector('.cm-editor') !== null)
}

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  setHost(createMockHost({ files: FILES }))
  resetWorkbench()
  resetDocuments()
  resetRawModes()
  removeCommands = registerDefaultCommands()
})

afterEach(() => {
  app?.unmount()
  app = undefined
  setKeybindingOverrides({})
  removeCommands()
  resetFind()
  resetRawModes()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
  document.body.replaceChildren()
})

describe('ISC-890: a Markdown tab shown as source because of its size', () => {
  it('has one strip at the foot of its pane, and no notice at the top', async () => {
    await open('/n/large.md')
    const body = document.querySelector('[data-pane-body]')
    expect(strips()).toHaveLength(1)
    expect(body?.lastElementChild).toBe(strips()[0])
    expect(document.querySelector('[data-testid="large-file-notice"]')).toBeNull()
    expect(strips()[0]?.querySelector('button')).toBeNull()
  })

  it('keeps it under the find bar, with and without the replace row', async () => {
    await open('/n/large.md')
    for (const replace of [false, true]) {
      openFind(replace)
      await until(() => document.querySelector('[role="search"]') !== null)
      const parts = [...(document.querySelector('[data-pane-body]')?.children ?? [])]
      expect(parts.at(-1)).toBe(strips()[0])
      expect(parts.at(-2)?.getAttribute('role')).toBe('search')
    }
  })

  it('has one in each pane that shows it', async () => {
    await open('/n/large.md')
    await runCommand(COMMAND_IDS.splitRight)
    await until(() => strips().length === 2)
  })
})

describe('ISC-891: what the strip says', () => {
  it('gives the size and the keys of Toggle Raw Source', async () => {
    await open('/n/large.md')
    expect(said()).toBe(
      'Showing Markdown source because this file is over 10 MB. Press Ctrl+E to render it (may be slow).',
    )
  })

  it('follows a new shortcut', async () => {
    await open('/n/large.md')
    setKeybindingOverrides({ [COMMAND_IDS.toggleRawSource]: 'Mod+Shift+F9' })
    await nextTick()
    expect(said()).toContain('Press Ctrl+Shift+F9 to render it')
    expect(said()).not.toContain('Ctrl+E ')
  })

  it('names the command when it has no shortcut', async () => {
    await open('/n/large.md')
    setKeybindingOverrides({ [COMMAND_IDS.toggleRawSource]: null })
    await nextTick()
    expect(said()).toContain('Run Toggle Raw Source to render it')
  })
})

describe('ISC-893: rendering and going back', () => {
  it('takes the strip away and brings it back', async () => {
    await open('/n/large.md')
    await runCommand(COMMAND_IDS.toggleRawSource)
    await until(() => document.querySelector('.cm-editor:not(.cm-source-mode)') !== null)
    expect(strips()).toHaveLength(0)
    await runCommand(COMMAND_IDS.toggleRawSource)
    await until(() => strips().length === 1)
  })
})

describe('ISC-895: other files', () => {
  it('shows no strip for a large file that is not Markdown', async () => {
    await open('/n/large.js')
    expect(strips()).toHaveLength(0)
  })

  it('shows no strip for Markdown within the limit', async () => {
    await open('/n/small.md')
    expect(strips()).toHaveLength(0)
  })
})
