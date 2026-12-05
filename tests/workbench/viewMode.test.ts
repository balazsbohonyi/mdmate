// @vitest-environment jsdom
/**
 * The view of a tab is the tab's own (P9.2-T28, ISC-1104 to ISC-1107): on screen, Toggle Raw
 * Markdown changes the editor of the active tab only, and the editor of a pane takes the view of
 * whichever tab it shows.
 */
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPath, resetDocuments } from '@/documents/store'
import { previewShown } from '@/editor/previewMode'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { runCommand } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import PaneView from '@/workbench/PaneView.vue'
import { closeFind, findBars, openFind } from '@/workbench/find'
import { panesOf } from '@/workbench/splitTree'
import {
  dropTabOnEdge,
  moveTabTo,
  resetWorkbench,
  selectTab,
  setTabView,
  workbenchLayout,
} from '@/workbench/store'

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

/** True when the editor of the pane at `index` draws live preview. */
function live(index = 0): boolean {
  const pane = panesOf(workbenchLayout.value)[index]
  const element = document.querySelector<HTMLElement>(
    `[data-pane-id="${pane?.id ?? ''}"] .cm-editor`,
  )
  const view = element === null ? null : EditorView.findFromDOM(element)
  if (view === null) throw new Error(`no editor in pane ${String(index)}`)
  return previewShown(view.state)
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function start(): Promise<[string, string]> {
  setHost(createMockHost({ files: { '/n/a.md': '# A\n\ntext\n', '/n/b.md': '# B\n\ntext\n' } }))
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

describe('ISC-1104, ISC-1105: the editor follows the tab it shows', () => {
  it('shows each tab of a pane in its own view as the tabs are chosen', async () => {
    const [a, b] = await start()
    expect(live()).toBe(true)
    await runCommand(COMMAND_IDS.toggleRawSource)
    await settle()
    expect(live()).toBe(false)
    selectTab(a)
    await settle()
    expect(live()).toBe(true)
    selectTab(b)
    await settle()
    expect(live()).toBe(false)
  })

  it('leaves the other pane alone, also when it shows the same document', async () => {
    await start()
    await runCommand(COMMAND_IDS.splitRight)
    await settle()
    expect([live(0), live(1)]).toEqual([true, true])
    await runCommand(COMMAND_IDS.toggleRawSource)
    await settle()
    expect([live(0), live(1)]).toEqual([true, false])
  })
})

describe('ISC-1113: the find bar of a tab in reading view', () => {
  it('opens with no replace row, also when asked to open with it', async () => {
    const [a] = await start()
    setTabView(a, 'reading')
    selectTab(a)
    openFind(true)
    expect(findBars.get(workbenchLayout.value.activePane)?.replace).toBe(false)
    closeFind(workbenchLayout.value.activePane, false)
    setTabView(a, 'live')
    openFind(true)
    expect(findBars.get(workbenchLayout.value.activePane)?.replace).toBe(true)
  })
})

describe('ISC-1107: a moved tab keeps its view', () => {
  it('is drawn as source in the new pane a drop on an edge makes', async () => {
    const [, b] = await start()
    await runCommand(COMMAND_IDS.toggleRawSource)
    dropTabOnEdge(b, workbenchLayout.value.activePane, 'right')
    await settle()
    expect(panesOf(workbenchLayout.value)).toHaveLength(2)
    expect(live(1)).toBe(false)
    expect(live(0)).toBe(true)
  })

  it('is drawn as source in the pane it was moved to', async () => {
    const [, b] = await start()
    await runCommand(COMMAND_IDS.toggleRawSource)
    await runCommand(COMMAND_IDS.splitRight)
    await settle()
    const target = panesOf(workbenchLayout.value)[1]
    if (target === undefined) throw new Error('no second pane')
    moveTabTo(b, target.id, 0)
    selectTab(b)
    await settle()
    expect(live(1)).toBe(false)
  })
})
