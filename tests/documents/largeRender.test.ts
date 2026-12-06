// @vitest-environment jsdom
// Rendering a Markdown file above the size limit on request (P9.1-T64): Toggle Raw Source on such
// a tab draws that tab in live preview, and again brings back its source.
import { undoDepth } from '@codemirror/commands'
import { language, syntaxTree } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { flushSession, resetSession, restoreSession } from '@/documents/session'
import { documentOfTab, followerOfTab, openPath, resetDocuments } from '@/documents/store'
import { linkStatus } from '@/editor/brokenLinks'
import { codeLanguage } from '@/editor/codeLanguages'
import { codeCopy } from '@/editor/livePreview/codeCopy'
import { parsedChars } from '@/editor/parsed'
import { previewShown } from '@/editor/previewMode'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { runCommand } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import PaneView from '@/workbench/PaneView.vue'
import { isReading } from '@/editor/readingView'
import { openOtherView, partnerOf } from '@/workbench/tabLinks'
import { isRawTab, showTabView, toggleReading } from '@/workbench/viewMode'
import { allTabs, panesOf } from '@/workbench/splitTree'
import {
  closeTabById,
  isTabRendered,
  resetWorkbench,
  selectTab,
  tabView,
  workbenchLayout,
} from '@/workbench/store'

// A small limit stands in for the real one, so that a "large" text parses in a test's time.
vi.mock('@/documents/largeFile', () => ({
  LARGE_FILE_BYTES: 100_000,
  isLargeFile: (bytes: number) => bytes > 100_000,
  largeFileNotice: () => 'Showing Markdown source: the file is large.',
}))

const section = '## Heading\n\nSome **bold** text and a [link](https://example.com).\n\n'
/** Above the limit, and long enough that its parse takes many slices. */
const LARGE = section.repeat(12_000)
const SMALL = '# Small\n\ntext\n'
/** Long enough that its parse is far from done when the first slices are. */
const HUGE = section.repeat(60_000)

let host: MockHost
let app: App | undefined
let removeCommands: () => void
/** Views that were ever given live preview with part of the text unparsed. */
let partial: number
/** What the editor or the app complained about. */
let complaints: unknown[]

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

/** The view of the pane at `index`, as it is on screen. */
function viewOf(index = 0): EditorView {
  const pane = panesOf(workbenchLayout.value)[index]
  const element = document.querySelector<HTMLElement>(
    `[data-pane-id="${pane?.id ?? ''}"] .cm-editor`,
  )
  const view = element === null ? null : EditorView.findFromDOM(element)
  if (view === null) throw new Error(`no editor in pane ${String(index)}`)
  return view
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    await nextTick()
    try {
      if (done()) return
    } catch {
      // A pane that waits for its first tab has no editor yet.
    }
    await wait(10)
  }
  throw new Error('it never happened')
}

const rendered = (view: EditorView): boolean =>
  previewShown(view.state) && view.state.doc.length > 0

const plain = (view: EditorView): boolean =>
  view.state.doc.length > 0 && view.state.facet(language) === null

async function toggle(): Promise<void> {
  await runCommand(COMMAND_IDS.toggleRawSource)
  await nextTick()
}

async function openLarge(files: Record<string, string> = {}): Promise<string> {
  host = createMockHost({ files: { '/n/large.md': LARGE, '/n/small.md': SMALL, ...files } })
  setHost(host)
  const tab = await openPath('/n/large.md')
  mountPanes()
  await until(() => plain(viewOf()))
  return tab
}

beforeEach(() => {
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  resetWorkbench()
  resetDocuments()
  resetSession()
  removeCommands = registerDefaultCommands()
  partial = 0
  complaints = []
  vi.spyOn(console, 'error').mockImplementation((...said: unknown[]) => {
    complaints.push(said)
  })
  const watch = (view: EditorView): void => {
    const { state } = view
    if (previewShown(state) && syntaxTree(state).length < state.doc.length) {
      if (state.doc.length > 100_000) partial++
    }
  }
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called on its view below
  const setState = EditorView.prototype.setState
  vi.spyOn(EditorView.prototype, 'setState').mockImplementation(function (this: EditorView, next) {
    setState.call(this, next)
    watch(this)
  })
})

afterEach(() => {
  app?.unmount()
  app = undefined
  removeCommands()
  vi.restoreAllMocks()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
  document.body.replaceChildren()
  expect(complaints).toEqual([])
})

describe('ISC-876: the command on a plain tab above the limit', () => {
  it('draws it in live preview, never before the whole text is parsed', async () => {
    await openLarge()
    await toggle()
    await until(() => rendered(viewOf()))
    expect(syntaxTree(viewOf().state).length).toBe(viewOf().state.doc.length)
    expect(partial).toBe(0)
  })

  it('adds the copy buttons and the broken-link style, which plain source has not', async () => {
    await openLarge()
    expect(viewOf().state.facet(codeCopy)).toBeNull()
    expect(viewOf().state.facet(linkStatus)).toBeNull()
    await toggle()
    await until(() => rendered(viewOf()))
    expect(viewOf().state.facet(codeCopy)).not.toBeNull()
    expect(viewOf().state.facet(linkStatus)).not.toBeNull()
    expect(viewOf().dom.classList.contains('cm-source-mode')).toBe(false)
  })

  it('measures the render against the whole text, not the first screen', async () => {
    const tab = await openLarge()
    const follower = followerOfTab(tab)
    follower?.park()
    follower?.render(true)
    expect(follower?.parseShare()).toBeLessThan(0.5)
  })

  it('takes the source strip away, and brings it back with the source', async () => {
    await openLarge()
    expect(document.body.textContent).toContain('Showing Markdown source')
    await toggle()
    await until(() => rendered(viewOf()))
    expect(document.body.textContent).not.toContain('Showing Markdown source')
    await toggle()
    await until(() => plain(viewOf()))
    expect(document.body.textContent).toContain('Showing Markdown source')
  })
})

describe('ISC-876: the languages of its code blocks', () => {
  it('are loaded before the parse, so nothing is left to parse again afterwards', async () => {
    const fence = (word: string, code: string): string =>
      ['```' + word, code, '```', '', ''].join(String.fromCharCode(10))
    // One at the top, and one at the far end that no first screen shows.
    const text = fence('rust', 'fn main() {}') + LARGE + fence('python', 'x = 1')
    const tab = await openLarge({ '/n/large.md': text })
    await toggle()
    await until(() => followerOfTab(tab)?.state.facet(language) != null)
    // The parser is there only now, and both languages with it.
    expect(codeLanguage('rust')?.support).toBeDefined()
    expect(codeLanguage('python')?.support).toBeDefined()
    await until(() => rendered(viewOf()))
    await wait(300)
    expect(syntaxTree(viewOf().state).length).toBe(viewOf().state.doc.length)
    expect(partial).toBe(0)
  })
})

describe('ISC-877: the command on a rendered tab above the limit', () => {
  it('brings back plain source', async () => {
    await openLarge()
    await toggle()
    await until(() => rendered(viewOf()))
    await toggle()
    await until(() => plain(viewOf()))
    expect(viewOf().dom.classList.contains('cm-source-mode')).toBe(true)
  })
})

describe('ISC-878: the command during a render', () => {
  it('cancels it and parses no further', async () => {
    const tab = await openLarge({ '/n/large.md': HUGE })
    await toggle()
    await until(() => followerOfTab(tab)?.state.facet(language) != null)
    expect(rendered(viewOf())).toBe(false)
    await toggle()
    await until(() => plain(viewOf()))
    await wait(200)
    expect(plain(viewOf())).toBe(true)
    expect(followerOfTab(tab)?.state.facet(language)).toBeNull()
  })

  it('cancels also while the code block languages are still loading', async () => {
    const tab = await openLarge({ '/n/large.md': '```go' + String.fromCharCode(10) + HUGE })
    // Twice in one turn: the load has not had the chance to finish.
    await runCommand(COMMAND_IDS.toggleRawSource)
    await nextTick()
    expect(followerOfTab(tab)?.state.facet(language)).toBeNull()
    await toggle()
    await until(() => plain(viewOf()))
    await wait(500)
    expect(plain(viewOf())).toBe(true)
    expect(followerOfTab(tab)?.state.facet(language)).toBeNull()
    expect(partial).toBe(0)
  })

  it('pauses while another tab is chosen, and goes on when it is chosen again', async () => {
    const large = await openLarge({ '/n/large.md': HUGE })
    const small = await openPath('/n/small.md')
    selectTab(large)
    await nextTick()
    await toggle()
    selectTab(small)
    await nextTick()
    const follower = followerOfTab(large)
    if (follower === undefined) throw new Error('no follower')
    const reached = parsedChars(follower.state)
    expect(reached).toBeLessThan(follower.state.doc.length)
    await wait(200)
    expect(parsedChars(follower.state)).toBe(reached)
    selectTab(large)
    await until(() => rendered(viewOf()))
    expect(partial).toBe(0)
  })
})

describe('ISC-879: the command changes that tab only', () => {
  it('leaves its own view, the other tabs and another tab of the same file alone', async () => {
    const large = await openLarge()
    const small = await openPath('/n/small.md')
    selectTab(large)
    await runCommand(COMMAND_IDS.splitRight)
    await until(() => plain(viewOf(1)))
    await toggle()
    await until(() => rendered(viewOf(1)))
    for (const tab of allTabs(workbenchLayout.value)) expect(isRawTab(tab)).toBe(false)
    expect(plain(viewOf(0))).toBe(true)
    expect(previewShown(followerOfTab(small)?.state ?? viewOf(0).state)).toBe(true)
  })
})

describe('ISC-880: a tab in source view', () => {
  it('shows a rendered tab above the limit in live preview, and stays raw for the rest', async () => {
    const large = await openLarge()
    const small = await openPath('/n/small.md')
    await until(() => rendered(viewOf()))
    await toggle()
    await until(() => !previewShown(viewOf().state))
    selectTab(large)
    await until(() => plain(viewOf()))
    await toggle()
    await until(() => rendered(viewOf()))
    selectTab(small)
    await until(() => viewOf().state.doc.length === SMALL.length)
    expect(previewShown(viewOf().state)).toBe(false)
    expect(isRawTab(small)).toBe(true)
    expect(isRawTab(large)).toBe(false)
  })
})

describe('ISC-1116: reading view of a tab above the limit', () => {
  it('parses the whole text, then draws it in reading view; Toggle Raw Markdown then draws source, and live', async () => {
    const tab = await openLarge()
    showTabView(tab, 'reading')
    expect(isTabRendered(tab)).toBe(true)
    await until(() => rendered(viewOf()) && isReading(viewOf().state))
    expect(partial).toBe(0)
    expect(viewOf().state.readOnly).toBe(true)

    await toggle()
    await until(() => plain(viewOf()))
    expect(tabView(tab)).toBe('live')
    expect(isReading(viewOf().state)).toBe(false)
    await toggle()
    await until(() => rendered(viewOf()))
    expect(isReading(viewOf().state)).toBe(false)
    expect(partial).toBe(0)
  })
})

describe('ISC-1119: the view button on a tab above the limit', () => {
  it('goes back to the plain source the tab was, as the toggle does', async () => {
    const tab = await openLarge()
    expect(toggleReading(tab)).toBe('reading')
    await until(() => rendered(viewOf()) && isReading(viewOf().state))

    expect(toggleReading(tab)).toBe('live')
    expect(isTabRendered(tab)).toBe(false)
    await until(() => plain(viewOf()))
    expect(isReading(viewOf().state)).toBe(false)
  })

  it('goes back to the rendered tab it was, when it was rendered before', async () => {
    const tab = await openLarge()
    await toggle()
    await until(() => rendered(viewOf()))
    expect(toggleReading(tab)).toBe('reading')
    await until(() => isReading(viewOf().state))
    expect(toggleReading(tab)).toBe('live')
    expect(isTabRendered(tab)).toBe(true)
    await until(() => rendered(viewOf()) && !isReading(viewOf().state))
    expect(partial).toBe(0)
  })
})

describe('ISC-1122: Ctrl+click on the view button of a tab above the limit', () => {
  it('renders the new tab behind the bar and shows it in reading; the first tab stays plain source', async () => {
    const tab = await openLarge()
    const opened = openOtherView(tab)
    if (opened === undefined) throw new Error('nothing opened')
    expect(partnerOf(tab)).toBe(opened)
    expect(tabView(opened)).toBe('reading')
    expect(isTabRendered(opened)).toBe(true)
    await until(() => rendered(viewOf(1)) && isReading(viewOf(1).state))
    expect(partial).toBe(0)
    expect(isTabRendered(tab)).toBe(false)
    expect(plain(viewOf(0))).toBe(true)
  })
})

describe('ISC-881: splitting a rendered tab above the limit', () => {
  it('gives a rendered tab', async () => {
    await openLarge()
    await toggle()
    await until(() => rendered(viewOf()))
    await runCommand(COMMAND_IDS.splitRight)
    await until(() => rendered(viewOf(1)))
    expect(rendered(viewOf(0))).toBe(true)
    expect(partial).toBe(0)
  })
})

describe('ISC-882: rendering and going back', () => {
  it('changes no byte, no line ending, not the dirty mark and not the undo history', async () => {
    const mixed = section.replaceAll('\n', '\r\n').repeat(6000) + section.repeat(6000)
    const tab = await openLarge({ '/n/large.md': mixed })
    const doc = documentOfTab(tab)
    if (doc === undefined) throw new Error('no document')
    followerOfTab(tab)?.dispatch({ changes: { from: 0, insert: 'new\n' }, userEvent: 'input' })
    const before = {
      text: doc.master.doc.toString(),
      endings: doc.endings(),
      dirty: doc.dirty,
      undo: undoDepth(doc.master),
    }
    await toggle()
    await until(() => rendered(viewOf()))
    await toggle()
    await until(() => plain(viewOf()))
    expect({
      text: doc.master.doc.toString(),
      endings: doc.endings(),
      dirty: doc.dirty,
      undo: undoDepth(doc.master),
    }).toEqual(before)
    expect(before.dirty).toBe(true)
    expect(viewOf().state.doc.toString()).toBe(before.text)
  })
})

/** The session on disk: its tabs, and the window. */
function onDisk(): { tabs: { id: string; rendered?: unknown }[]; window?: unknown } {
  return JSON.parse(host.session ?? '{"tabs":[]}') as ReturnType<typeof onDisk>
}

const marked = (tab: string): boolean =>
  onDisk().tabs.find((saved) => saved.id === tab)?.rendered === true

/** The app ends and starts again with the same files and the session on disk. */
async function restart(): Promise<void> {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
  resetSession()
  resetWorkbench()
  resetDocuments()
  await restoreSession()
  mountPanes()
}

/** A large tab, rendered to the end and written to disk. */
async function renderedAndSaved(): Promise<string> {
  const tab = await openLarge()
  await toggle()
  await until(() => rendered(viewOf()))
  await flushSession()
  return tab
}

describe('ISC-884: a restart with a rendered tab above the limit', () => {
  it('renders it again, never before the whole text is parsed', async () => {
    const tab = await renderedAndSaved()
    expect(marked(tab)).toBe(true)
    await restart()
    expect(isTabRendered(tab)).toBe(true)
    await until(() => rendered(viewOf()))
    expect(partial).toBe(0)
    await flushSession()
    expect(marked(tab)).toBe(true)
  })

  it('keeps the window place in the session it writes before the parse', async () => {
    await renderedAndSaved()
    const place = { x: 10, y: 20, width: 900, height: 600, maximized: false }
    host.session = JSON.stringify({ ...onDisk(), window: place })
    await restart()
    await until(() => rendered(viewOf()))
    expect(onDisk().window).toEqual(place)
  })

  it('brings a file that has since shrunk below the limit back as an ordinary tab', async () => {
    const tab = await renderedAndSaved()
    host.files.write('/n/large.md', SMALL)
    await restart()
    expect(isTabRendered(tab)).toBe(false)
  })
})

describe('ISC-1133, ISC-1134: reading view of a tab above the limit, and a restart', () => {
  it('comes back in reading view, rendered to the end, and its link comes back too', async () => {
    const tab = await openLarge()
    const opened = openOtherView(tab)
    if (opened === undefined) throw new Error('nothing opened')
    await until(() => rendered(viewOf(1)) && isReading(viewOf(1).state))
    await flushSession()
    await restart()
    expect(tabView(opened)).toBe('reading')
    expect(isTabRendered(opened)).toBe(true)
    expect(partnerOf(tab)).toBe(opened)
    await until(() => rendered(viewOf(1)) && isReading(viewOf(1).state))
    expect(partial).toBe(0)
  })

  it('writes no reading view while the render is still being parsed, so the tab comes back as it was', async () => {
    const tab = await openLarge({ '/n/large.md': HUGE })
    showTabView(tab, 'reading')
    await until(() => followerOfTab(tab)?.state.facet(language) != null)
    await flushSession()
    const saved = onDisk().tabs.find((entry) => entry.id === tab) as { view?: unknown } | undefined
    expect(saved?.view).toBeUndefined()
    await restart()
    expect(tabView(tab)).toBe('live')
    await until(() => plain(viewOf()))
  })
})

describe('ISC-885: a cancelled render', () => {
  it('comes back as plain source', async () => {
    const tab = await openLarge({ '/n/large.md': HUGE })
    await toggle()
    await until(() => followerOfTab(tab)?.state.facet(language) != null)
    await toggle()
    await until(() => plain(viewOf()))
    await flushSession()
    expect(marked(tab)).toBe(false)
    await restart()
    await until(() => plain(viewOf()))
    expect(isTabRendered(tab)).toBe(false)
  })
})

describe('ISC-886: a render the app did not see the end of', () => {
  it('is not in the session written at a close during it', async () => {
    const tab = await openLarge({ '/n/large.md': HUGE })
    await toggle()
    await until(() => followerOfTab(tab)?.state.facet(language) != null)
    await flushSession()
    expect(marked(tab)).toBe(false)
    await restart()
    await until(() => plain(viewOf()))
    await wait(200)
    expect(plain(viewOf())).toBe(true)
  })

  it('is not in the session while it is paused behind another tab', async () => {
    const large = await openLarge({ '/n/large.md': HUGE })
    const small = await openPath('/n/small.md')
    selectTab(large)
    await nextTick()
    await toggle()
    selectTab(small)
    await nextTick()
    await flushSession()
    expect(marked(large)).toBe(false)
  })

  it('is off the disk before the parser starts, also for a tab a start renders again', async () => {
    const tab = await renderedAndSaved()
    expect(marked(tab)).toBe(true)
    // A slow disk: without the wait, the parse would begin while the old mark is still on it.
    const write = host.writeSession.bind(host)
    host.writeSession = async (json) => {
      await wait(200)
      await write(json)
    }
    await restart()
    await until(() => followerOfTab(tab)?.state.facet(language) != null)
    expect(marked(tab)).toBe(false)
    await until(() => rendered(viewOf()))
  })
})

describe('ISC-887: a restored rendered tab that is never shown', () => {
  it('stays rendered at the start after that', async () => {
    const large = await renderedAndSaved()
    await openPath('/n/small.md')
    await flushSession()
    await restart()
    await until(() => viewOf().state.doc.length === SMALL.length)
    await flushSession()
    expect(marked(large)).toBe(true)
    await restart()
    selectTab(large)
    await until(() => rendered(viewOf()))
    expect(partial).toBe(0)
  })
})

describe('ISC-888: closing a rendered tab above the limit', () => {
  it('forgets the choice, so the file opens as plain source again', async () => {
    const tab = await renderedAndSaved()
    closeTabById(tab)
    await nextTick()
    const again = await openPath('/n/large.md')
    await until(() => plain(viewOf()))
    expect(isTabRendered(again)).toBe(false)
    await flushSession()
    expect(marked(again)).toBe(false)
  })
})
