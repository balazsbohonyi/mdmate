import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { docMeta } from '@/documents/meta'
import {
  buildSnapshot,
  flushSession,
  journalStats,
  resetSession,
  restoreOnStart,
  restoreSession,
  startJournal,
} from '@/documents/session'
import {
  allDocuments,
  documentOfTab,
  followerOfTab,
  openPath,
  requestCloseTab,
  resetDocuments,
  resolvePendingClose,
  saveDocument,
} from '@/documents/store'
import { newUntitledTab, resetUntitled } from '@/documents/untitled'
import { endingsOf } from '@/editor/lineEndings'
import { CRLF, LF } from '@/lib/endings'
import { setHost } from '@/platform'
import { createMockHost, DRAFT_ROOT, type MockHost } from '@/platform/mock'
import { joinRaw } from '@/platform/mockFiles'
import {
  currentWindowWidth,
  resetSidebar,
  setSidebarWidth,
  showSidebar,
  sidebarPanel,
  sidebarVisible,
  sidebarWidth,
  toggleSidebar,
} from '@/workbench/sidebar'
import { allTabs, panesOf, pinnedCount } from '@/workbench/splitTree'
import {
  isPinned,
  moveTabTo,
  openSettingsTab,
  openThemePreviewTab,
  pinTabById,
  resetWorkbench,
  resizeSplit,
  selectTab,
  setImagePath,
  setTabView,
  tabView,
  setSettingsCategory,
  settingsTabId,
  splitActivePane,
  tabRecord,
  toggleMaximize,
  workbenchLayout,
} from '@/workbench/store'
import { isLinked, linkTabs, partnerOf } from '@/workbench/tabLinks'
import { toasts } from '../helpers/toasts'

const A = 'C:/notes/a.md'
const B = 'C:/notes/b.md'
const C = 'C:/notes/c.md'
const MIXED = 'C:/notes/mixed.md'

const FILES: Record<string, string> = {
  [A]: '# A\n\nfirst\n',
  [B]: 'one\r\ntwo\r\nthree\r\n',
  [C]: 'see\nsea\n',
  [MIXED]: 'lf\ncrlf\r\ncr\rlast\n',
}

let host: MockHost
let picked: string | null = null

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function typeInto(tab: string, from: number, insert: string): void {
  const follower = followerOfTab(tab)
  if (follower === undefined) throw new Error(`no document in ${tab}`)
  follower.dispatch({ changes: { from, insert } })
}

function textOf(tab: string): string {
  return documentOfTab(tab)?.master.doc.toString() ?? '<no document>'
}

function metaOf(tab: string) {
  return docMeta(documentOfTab(tab)?.id ?? -1)
}

function rawFiles(from: MockHost): Record<string, string> {
  return Object.fromEntries(from.files.paths().map((path) => [path, from.files.read(path) ?? '']))
}

/** A new run of the app: fresh host and page state, same files, and the session the old run left. */
function newRun(old: MockHost): MockHost {
  const next = createMockHost({ files: rawFiles(old), pickSave: () => picked })
  next.session = old.session
  resetSession()
  resetDocuments()
  resetUntitled()
  resetWorkbench()
  setHost(next)
  host = next
  return next
}

beforeEach(() => {
  picked = null
  host = createMockHost({ files: FILES, pickSave: () => picked })
  setHost(host)
  resetWorkbench()
  resetDocuments()
  resetUntitled()
  resetSession()
  resetSidebar()
})

afterEach(() => {
  vi.useRealTimers()
  resetSidebar()
  resetSession()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
})

describe('a session written and restored', () => {
  it('puts back the same layout: panes, splits, sizes, tabs and the active ones', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    await openPath(C)
    splitActivePane('row')
    splitActivePane('column')
    const root = workbenchLayout.value.root
    if (root.kind === 'split') resizeSplit(root.id, [0.3, 0.7])
    moveTabTo(a, workbenchLayout.value.activePane)
    selectTab(b)
    const before = workbenchLayout.value
    expect(allTabs(before).length).toBeGreaterThanOrEqual(5)

    await flushSession()
    newRun(host)
    const report = await restoreSession()

    expect(workbenchLayout.value).toEqual(before)
    expect(report).toMatchObject({ tabs: allTabs(before).length, notices: [] })
    for (const id of allTabs(before)) expect(documentOfTab(id)).toBeDefined()
  })

  it('puts back a maximized pane with the sizes to restore, so the next double-click works (ISC-1176)', async () => {
    await openPath(A)
    await openPath(B)
    splitActivePane('row')
    splitActivePane('column')
    const first = panesOf(workbenchLayout.value)[0]?.id ?? ''
    const original = workbenchLayout.value
    toggleMaximize(first)
    const maximized = workbenchLayout.value
    expect(maximized.maximized?.paneId).toBe(first)
    expect(maximized.root).not.toEqual(original.root)

    await flushSession()
    newRun(host)
    await restoreSession()

    expect(workbenchLayout.value).toEqual(maximized)
    // The saved sizes came back too: one more toggle gives exactly the layout from before.
    toggleMaximize(first)
    expect(workbenchLayout.value.root).toEqual(original.root)
    expect(workbenchLayout.value.maximized).toBeUndefined()
  })

  it('opens a tab after a restore with an id that no restored tab has', async () => {
    await openPath(A)
    await openPath(B)
    await flushSession()
    newRun(host)
    await restoreSession()
    const restored = new Set(allTabs(workbenchLayout.value))
    const fresh = await openPath(C)
    expect(restored.has(fresh)).toBe(false)
  })

  it('puts back where each caret was, including in a tab that was never shown', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    followerOfTab(a)?.dispatch({ selection: { anchor: 2, head: 6 } })
    followerOfTab(b)?.dispatch({ selection: { anchor: 4 } })
    selectTab(a)
    await flushSession()

    newRun(host)
    await restoreSession()

    expect(documentOfTab(a)?.caretOf(a)).toEqual({ anchor: 2, head: 6 })
    expect(documentOfTab(b)?.caretOf(b)).toEqual({ anchor: 4, head: 4 })
    // And when the follower is made, it starts there.
    expect(followerOfTab(b)?.state.selection.main.head).toBe(4)
  })

  it('clamps a caret that is past the end of a file that got shorter', async () => {
    const a = await openPath(A)
    followerOfTab(a)?.dispatch({ selection: { anchor: 9 } })
    await flushSession()
    host.files.write(A, 'x\n')
    newRun(host)
    await restoreSession()
    expect(documentOfTab(a)?.caretOf(a).head).toBe(2)
  })

  it('has no buffers when nothing is edited', async () => {
    await openPath(A)
    await openPath(B)
    expect(JSON.parse(buildSnapshot())).toMatchObject({ buffers: [] })
  })

  it('does nothing on a first start', async () => {
    expect(await restoreSession()).toBeNull()
    expect(allTabs(workbenchLayout.value)).toEqual([])
  })
})

describe('image and text tabs (P6-T3)', () => {
  it('come back in their panes: an image with a fresh size, a text file as plain source', async () => {
    host.files.write('C:/notes/pic.png', 'png')
    host.files.write('C:/notes/todo.txt', 'buy milk\n')
    const a = await openPath(A)
    const pic = await openPath('C:/notes/pic.png')
    const todo = await openPath('C:/notes/todo.txt')
    splitActivePane('row')
    const before = workbenchLayout.value
    await flushSession()
    newRun(host)
    // The file grew while the app was closed: the restored tab reports what is on disk now.
    host.files.write('C:/notes/pic.png', 'a longer png than before')
    const report = await restoreSession()

    expect(workbenchLayout.value).toEqual(before)
    expect(report).toMatchObject({ tabs: 4, notices: [] }) // the split pane shows the text file too
    expect(tabRecord(a)?.kind).toBe('markdown')
    expect(tabRecord(todo)?.kind).toBe('text')
    expect(documentOfTab(todo)?.plainSource).toBe(true)
    expect(tabRecord(pic)).toEqual({ kind: 'image', path: 'C:/notes/pic.png', size: 24 })
  })

  it('leave a notice, and no tab, for an image that is gone', async () => {
    host.files.write('C:/notes/pic.png', 'png')
    await openPath(A)
    await openPath('C:/notes/pic.png')
    await flushSession()
    const next = newRun(host)
    next.files.remove('C:/notes/pic.png')
    const report = await restoreSession()
    expect(report?.tabs).toBe(1)
    expect(report?.notices).toEqual(['pic.png could not be opened.'])
  })

  it('read a session an earlier run wrote, with no kind on any tab', async () => {
    await openPath(A)
    await flushSession()
    const written = JSON.parse(host.session ?? '{}') as { tabs: Record<string, unknown>[] }
    for (const tab of written.tabs) expect(tab.kind).toBeUndefined()
    newRun(host)
    const report = await restoreSession()
    expect(report).toMatchObject({ tabs: 1, notices: [] })
  })
})

describe('unsaved edits', () => {
  it('come back as edits, with the text and every line ending intact', async () => {
    const mixed = await openPath(MIXED)
    const b = await openPath(B)
    typeInto(mixed, 3, 'MIDDLE ')
    typeInto(b, 0, 'NEW ')
    const expected = {
      mixed: joinRaw(textOf(mixed), endingsOf(documentOfTab(mixed)!.master)),
      b: joinRaw(textOf(b), endingsOf(documentOfTab(b)!.master)),
    }
    await flushSession()

    newRun(host)
    await restoreSession()

    expect(metaOf(mixed)).toMatchObject({ dirty: true, conflict: null })
    expect(metaOf(b)).toMatchObject({ dirty: true, conflict: null })
    expect(host.files.read(MIXED)).toBe(FILES[MIXED]) // nothing was saved
    // Saving puts exactly the typed text, with each break's own ending, on disk.
    expect(await saveDocument(documentOfTab(mixed)?.id ?? -1)).toBe(true)
    expect(await saveDocument(documentOfTab(b)?.id ?? -1)).toBe(true)
    expect(host.files.read(MIXED)).toBe(expected.mixed)
    expect(host.files.read(B)).toBe(expected.b)
    expect(expected.b).toBe('NEW one\r\ntwo\r\nthree\r\n')
    expect(expected.mixed).toBe('lf\nMIDDLE crlf\r\ncr\rlast\n')
  })

  it('can be undone to nothing by the user typing them away, which makes the tab clean', async () => {
    const a = await openPath(A)
    typeInto(a, 0, 'x')
    await flushSession()
    newRun(host)
    await restoreSession()
    expect(metaOf(a)?.dirty).toBe(true)
    followerOfTab(a)?.dispatch({ changes: { from: 0, to: 1 } })
    expect(metaOf(a)?.dirty).toBe(false)
  })

  it('are not marked edited when they equal what is on disk', async () => {
    const a = await openPath(A)
    typeInto(a, 0, 'x')
    await flushSession()
    host.files.write(A, 'x# A\n\nfirst\n') // someone saved the same text meanwhile
    newRun(host)
    await restoreSession()
    expect(metaOf(a)).toMatchObject({ dirty: false, conflict: null })
  })

  it('ask the user which version to keep when the file changed since they were typed', async () => {
    const a = await openPath(A)
    typeInto(a, 0, 'mine ')
    await flushSession()
    host.files.write(A, 'theirs\n')
    newRun(host)
    await restoreSession()

    expect(textOf(a)).toBe('mine # A\n\nfirst\n')
    expect(metaOf(a)).toMatchObject({ dirty: true, conflict: 'disk' })
  })

  it('go to a file of their own when the file is gone, and the tab is dropped', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    typeInto(b, 0, 'unsaved ')
    await flushSession()
    host.files.delete(B)

    newRun(host)
    const report = await restoreSession()

    expect(host.recovered).toEqual([{ name: 'b.md', text: 'unsaved one\r\ntwo\r\nthree\r\n' }])
    expect(report?.notices).toHaveLength(1) // one notice for the file and its kept text (ISC-822)
    expect(report?.notices.join(' ')).toContain('b.md')
    expect(allTabs(workbenchLayout.value)).toEqual([a])
    // The snapshot is rewritten without it, so the next start does not recover it again.
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({ buffers: [] })
  })

  it('go to a file of their own when their line endings are damaged', async () => {
    const b = await openPath(B)
    typeInto(b, 0, 'unsaved ')
    await flushSession()
    const damaged = JSON.parse(host.session ?? '{}') as { buffers: { endings: unknown }[] }
    damaged.buffers[0]!.endings = { dominant: 1, at: [99], codes: [0] } // a break that is not there
    host.session = JSON.stringify(damaged)

    newRun(host)
    await restoreSession()

    expect(host.recovered.map((r) => r.name)).toEqual(['b.md'])
    expect(host.recovered[0]?.text).toContain('unsaved one')
    expect(metaOf(b)?.dirty ?? false).toBe(false)
  })

  it('are only restored once per document, whatever the file says', async () => {
    const a = await openPath(A)
    typeInto(a, 0, '1')
    await flushSession()
    const doubled = JSON.parse(host.session ?? '{}') as { buffers: unknown[] }
    doubled.buffers.push(doubled.buffers[0])
    host.session = JSON.stringify(doubled)

    newRun(host)
    await restoreSession()

    expect(textOf(a)).toBe('1# A\n\nfirst\n')
    expect(host.recovered).toHaveLength(1)
  })
})

describe('a session that cannot be read', () => {
  it('is kept in a file of its own and the app starts empty', async () => {
    host.session = '{"this is": not json'
    const report = await restoreSession()
    expect(report?.tabs).toBe(0)
    expect(host.recovered).toEqual([{ name: 'session', text: '{"this is": not json' }])
  })

  it('keeps the tabs when only the layout is damaged', async () => {
    await openPath(A)
    await openPath(B)
    await flushSession()
    const broken = JSON.parse(host.session ?? '{}') as { layout: string }
    broken.layout = '{"root": 5}'
    host.session = JSON.stringify(broken)

    newRun(host)
    const report = await restoreSession()

    expect(report?.tabs).toBe(2)
    expect(allTabs(workbenchLayout.value)).toHaveLength(2)
    expect(report?.notices.join(' ')).toContain('layout')
  })

  it('skips a tab whose file cannot be opened and keeps the rest of the layout', async () => {
    const a = await openPath(A)
    await openPath(B)
    splitActivePane('row')
    await flushSession()
    host.files.delete(B)

    newRun(host)
    const report = await restoreSession()

    expect(report?.notices.join(' ')).toContain('b.md')
    expect(allTabs(workbenchLayout.value).every((id) => documentOfTab(id) !== undefined)).toBe(true)
    expect(allTabs(workbenchLayout.value)).toContain(a)
  })

  it('does not trust a caret that is not a number', async () => {
    const a = await openPath(A)
    await flushSession()
    const snapshot = JSON.parse(host.session ?? '{}') as { tabs: { caret: unknown }[] }
    snapshot.tabs[0]!.caret = { anchor: 'x', head: null }
    host.session = JSON.stringify(snapshot)
    newRun(host)
    await restoreSession()
    expect(documentOfTab(a)?.caretOf(a)).toEqual({ anchor: 0, head: 0 })
  })
})

describe('the journal', () => {
  it('writes a change one interval after it, however many changes there were in that moment', async () => {
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    const a = await openPath(A)
    for (let i = 0; i < 20; i++) typeInto(a, 0, 'k')
    await vi.advanceTimersByTimeAsync(999)
    expect(journalStats.writes).toBe(0)
    await vi.advanceTimersByTimeAsync(2)
    expect(journalStats.writes).toBe(1)
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({ buffers: [{ path: A }] })
  })

  it('waits for typing to pause, and then writes everything typed', async () => {
    vi.useFakeTimers()
    await startJournal()
    const a = await openPath(A)
    // A key every 400 ms for 4 s: no pause of a full interval, and under the longest wait.
    for (let i = 0; i < 10; i++) {
      typeInto(a, 0, 'k')
      await vi.advanceTimersByTimeAsync(400)
    }
    expect(journalStats.writes).toBe(0)
    await vi.advanceTimersByTimeAsync(700)
    expect(journalStats.writes).toBe(1)
    const buffer = (JSON.parse(host.session ?? '{}') as { buffers: { text: string }[] }).buffers[0]
    expect(buffer?.text.startsWith('kkkkkkkkkk')).toBe(true)
  })

  it('writes typing that never pauses once per longest wait, not once per interval', async () => {
    vi.useFakeTimers()
    await startJournal()
    const a = await openPath(A)
    // A key every 400 ms for 12 s: a change always arrives inside the interval.
    for (let i = 0; i < 30; i++) {
      typeInto(a, 0, 'k')
      await vi.advanceTimersByTimeAsync(400)
    }
    // Written at 5.0 s and at about 10.2 s (the second wait counts from the first change after
    // the first write); the old rule wrote every second.
    expect(journalStats.writes).toBe(2)
    const buffer = (JSON.parse(host.session ?? '{}') as { buffers: { text: string }[] }).buffers[0]
    // What is on disk is no more than the longest wait behind what was typed.
    expect(buffer?.text.indexOf('A')).toBeGreaterThan(24)
    expect(buffer?.text.indexOf('A')).toBeLessThan(30)
  })

  it('never waits less than the interval, whatever longest wait it is given', async () => {
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000, maxWaitMs: 100 })
    const a = await openPath(A)
    typeInto(a, 0, 'k')
    await vi.advanceTimersByTimeAsync(900)
    expect(journalStats.writes).toBe(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(journalStats.writes).toBe(1)
  })

  it('writes nothing while nothing changes', async () => {
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    await openPath(A)
    await vi.advanceTimersByTimeAsync(1100)
    const writes = journalStats.writes
    await vi.advanceTimersByTimeAsync(10_000)
    expect(journalStats.writes).toBe(writes)
  })

  it('does not write the same snapshot twice', async () => {
    const a = await openPath(A)
    typeInto(a, 0, 'x')
    await flushSession()
    await flushSession()
    expect(journalStats.writes).toBe(1)
    expect(journalStats.skipped).toBe(1)
  })

  it('runs one write at a time, so the newest snapshot is the one left on disk', async () => {
    const a = await openPath(A)
    const written: string[] = []
    let running = 0
    let mostAtOnce = 0
    host.writeSession = async (json) => {
      running++
      mostAtOnce = Math.max(mostAtOnce, running)
      // The first write is slow and later ones fast: unordered writes would land newest first.
      await new Promise((resolve) => setTimeout(resolve, written.length === 0 ? 30 : 1))
      written.push(json)
      host.session = json
      running--
    }

    typeInto(a, 0, '1')
    const first = flushSession()
    typeInto(a, 0, '2')
    const second = flushSession()
    typeInto(a, 0, '3')
    const third = flushSession()
    await Promise.all([first, second, third])

    expect(mostAtOnce).toBe(1)
    const last = JSON.parse(host.session ?? '{}') as { buffers: { text: string }[] }
    expect(last.buffers[0]?.text).toBe('321# A\n\nfirst\n')
    expect(written.length).toBeLessThanOrEqual(2) // the in-between states are folded into one write
  })

  it('survives a write that fails, and tries again', async () => {
    vi.useFakeTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await startJournal({ intervalMs: 1000 })
    const a = await openPath(A)
    const original = host.writeSession.bind(host)
    let fail = true
    host.writeSession = async (json) => {
      if (fail) throw new Error('disk full')
      await original(json)
    }
    typeInto(a, 0, 'x')
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats).toMatchObject({ errors: 1, lastError: 'disk full', writes: 0 })

    fail = false
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats).toMatchObject({ writes: 1, lastError: null })
    consoleError.mockRestore()
  })
})

describe('closing the app', () => {
  it('writes the newest state and then ends, with no question asked', async () => {
    vi.useFakeTimers()
    await startJournal({ intervalMs: 60_000 })
    const a = await openPath(A)
    typeInto(a, 0, 'typed a moment ago')
    // The interval has not passed: only the close puts this on disk.
    expect(host.session).toBeNull()

    expect(host.requestClose()).toBe(true)
    await vi.advanceTimersByTimeAsync(0)

    expect(host.quits).toBe(1)
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({
      buffers: [{ path: A, text: 'typed a moment ago# A\n\nfirst\n' }],
    })
    expect(toasts.last).toBeNull()
  })

  it('ends even when the write fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await startJournal({ intervalMs: 60_000 })
    const a = await openPath(A)
    typeInto(a, 0, 'x')
    host.writeSession = () => Promise.reject(new Error('disk full'))
    host.requestClose()
    await settle()
    await settle()
    expect(host.quits).toBe(1)
    consoleError.mockRestore()
  })

  it('waits for a write already under way, then writes the newest state', async () => {
    await startJournal({ intervalMs: 60_000 })
    const a = await openPath(A)
    typeInto(a, 0, '1')
    let release: () => void = () => undefined
    const original = host.writeSession.bind(host)
    let calls = 0
    host.writeSession = async (json) => {
      calls++
      if (calls === 1) await new Promise<void>((resolve) => (release = resolve))
      await original(json)
    }
    const slow = flushSession() // under way, holding an older state
    await settle()
    typeInto(a, 0, '2')
    host.requestClose()
    await settle()
    expect(host.quits).toBe(0) // still waiting for the slow write

    release()
    await slow
    await settle()
    expect(host.quits).toBe(1)
    const last = JSON.parse(host.session ?? '{}') as { buffers: { text: string }[] }
    expect(last.buffers[0]?.text).toBe('21# A\n\nfirst\n')
  })

  it('leaves a session that the next start restores', async () => {
    await startJournal({ intervalMs: 60_000 })
    const b = await openPath(B)
    typeInto(b, 0, 'before closing ')
    host.requestClose()
    await settle()
    await settle()

    newRun(host)
    await restoreSession()
    expect(textOf(b)).toBe('before closing one\ntwo\nthree\n')
    expect(endingsOf(documentOfTab(b)!.master).dominant).toBe(CRLF)
    expect(endingsOf(documentOfTab(b)!.master).dominant).not.toBe(LF)
  })
})

describe('untitled tabs (P6-T8)', () => {
  async function untitledTab(text: string): Promise<string> {
    await newUntitledTab()
    const layout = workbenchLayout.value
    const tab = allTabs(layout).find(
      (id) => documentOfTab(id)?.untitled === true && textOf(id) === '',
    )
    if (tab === undefined) throw new Error('no fresh untitled tab')
    if (text !== '') typeInto(tab, 0, text)
    return tab
  }

  it('keeps the text of an unsaved untitled tab across a restart, still unsaved', async () => {
    const tab = await untitledTab('# Draft\n\nnot saved yet\n')
    await flushSession()
    const snapshot = JSON.parse(host.session ?? '{}') as {
      tabs: { path: string; kind?: string; untitled?: number }[]
      buffers: { path: string; untitled?: number; text: string }[]
    }
    expect(snapshot.tabs[0]).toMatchObject({ path: '', kind: 'untitled', untitled: 1 })
    expect(snapshot.buffers[0]).toMatchObject({
      path: '',
      untitled: 1,
      text: '# Draft\n\nnot saved yet\n',
    })

    newRun(host)
    const report = await restoreSession()
    expect(report).toMatchObject({ tabs: 1, buffers: 1, notices: [] })
    expect(allTabs(workbenchLayout.value)).toEqual([tab])
    expect(textOf(tab)).toBe('# Draft\n\nnot saved yet\n')
    expect(metaOf(tab)).toMatchObject({ name: 'Untitled-1', untitled: true, dirty: true, path: '' })
    // And it can still be saved: Rust has a document id for it again.
    picked = 'C:/notes/draft.md'
    expect(await saveDocument(documentOfTab(tab)!.id)).toBe(true)
    expect(host.files.read(picked)).toBe('# Draft\n\nnot saved yet\n')
  })

  it('brings back an empty untitled tab as an empty, clean one', async () => {
    const tab = await untitledTab('')
    await flushSession()
    newRun(host)
    await restoreSession()
    expect(textOf(tab)).toBe('')
    expect(metaOf(tab)).toMatchObject({ name: 'Untitled-1', dirty: false })
  })

  it('keeps each tab’s number, and the next new tab goes past the highest', async () => {
    await untitledTab('one')
    const second = await untitledTab('two')
    const third = await untitledTab('three')
    requestCloseTab(second)
    await resolvePendingClose('discard')
    await flushSession()

    newRun(host)
    await restoreSession()
    const names = allTabs(workbenchLayout.value).map((id) => metaOf(id)?.name)
    expect(names).toEqual(['Untitled-1', 'Untitled-3'])
    expect(textOf(third)).toBe('three')
    await newUntitledTab()
    const latest = allTabs(workbenchLayout.value).at(-1)!
    expect(metaOf(latest)?.name).toBe('Untitled-4')
  })

  it('puts the tab back next to the files it was between, in the same panes', async () => {
    const a = await openPath(A)
    splitActivePane('row')
    const u = await untitledTab('draft')
    selectTab(a)
    const before = workbenchLayout.value
    await flushSession()
    newRun(host)
    await restoreSession()
    expect(workbenchLayout.value).toEqual(before)
    expect(textOf(u)).toBe('draft')
  })

  it('writes no untitled entry once the tab has been saved: it is a file by then', async () => {
    const tab = await untitledTab('saved soon')
    picked = 'C:/notes/soon.md'
    await saveDocument(documentOfTab(tab)!.id)
    const snapshot = JSON.parse(buildSnapshot()) as {
      tabs: { path: string; kind?: string }[]
      buffers: unknown[]
    }
    expect(snapshot.tabs).toEqual([expect.objectContaining({ path: picked })])
    expect(snapshot.tabs[0]?.kind).toBeUndefined()
    expect(snapshot.buffers).toEqual([])
  })

  describe('draft folders (ISC-332)', () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

    async function pasteInto(tab: string): Promise<string> {
      const id = documentOfTab(tab)?.id ?? 0
      return (await host.savePastedImage(id, PNG.buffer.slice(0), '20261113-153000')).name
    }

    it('keeps the images of a restored tab and sweeps the draft nothing holds', async () => {
      const tab = await untitledTab('![](assets/image-20261113-153000.png)')
      const name = await pasteInto(tab)
      await flushSession()
      // A draft a crash left behind: no tab of the session has number 9.
      host.files.write(`${DRAFT_ROOT}/9/assets/image-20261113-153000.png`, 'orphan')

      newRun(host)
      const report = await restoreOnStart()
      expect(report?.notices).toEqual([])
      // The restored tab got its number back, so its folder is the one its images are in.
      expect(metaOf(tab)).toMatchObject({ name: 'Untitled-1' })
      expect(host.files.has(`${DRAFT_ROOT}/1/assets/${name}`)).toBe(true)
      expect(host.files.isFolder(`${DRAFT_ROOT}/9`)).toBe(false)
      expect(host.sweeps).toHaveLength(1)
      // And a new image of the restored tab lands in the same folder (another picture: the same
      // bytes would be the file that is there).
      const other = PNG.slice()
      other[other.length - 1] = 0x7f
      const next = await host.savePastedImage(
        documentOfTab(tab)?.id ?? 0,
        other.buffer,
        '20261113-153001',
      )
      expect(next.link).toBe('assets/image-20261113-153001.png')
      expect(host.files.has(`${DRAFT_ROOT}/1/assets/image-20261113-153001.png`)).toBe(true)
    })

    it('keeps the images with the recovered text when the tab cannot come back, and sweeps nothing', async () => {
      const tab = await untitledTab('rescue me')
      const name = await pasteInto(tab)
      typeInto(tab, 0, `![](assets/${name})`)
      await flushSession()
      const written = JSON.parse(host.session ?? '{}') as { tabs: unknown[] }
      written.tabs = []
      newRun(host)
      host.session = JSON.stringify(written)
      // A draft nothing lists, which a start with a clean session would remove.
      host.files.write(`${DRAFT_ROOT}/9/assets/image-20261113-153000.png`, 'unlisted')
      const report = await restoreOnStart()
      expect(report?.notices.length).toBeGreaterThan(0)
      // The document is closed after its text is kept, which removes its draft folder; the images
      // its text links to are beside the recovered file by then, and the link still reads the same.
      expect(host.recovered).toHaveLength(1)
      expect(host.recovered[0]?.text).toContain(`![](assets/${name})`)
      expect(host.files.has(`/recovered/assets/${name}`)).toBe(true)
      // And nothing else is swept after a restore that had a problem.
      expect(host.sweeps).toEqual([])
      expect(host.files.isFolder(`${DRAFT_ROOT}/9`)).toBe(true)
    })

    it('sweeps nothing on a first start, which has no session to read', async () => {
      host.files.write(`${DRAFT_ROOT}/5/assets/image-20261113-153000.png`, 'old')
      expect(await restoreOnStart()).toBeNull()
      expect(host.sweeps).toEqual([])
      expect(host.files.isFolder(`${DRAFT_ROOT}/5`)).toBe(true)
    })
  })

  it('keeps its text in a file, and says so, when the tab cannot come back', async () => {
    await untitledTab('rescue me')
    await flushSession()
    // A snapshot whose layout lost the untitled tab but still holds its text.
    const written = JSON.parse(host.session ?? '{}') as { tabs: unknown[] }
    written.tabs = []
    newRun(host)
    host.session = JSON.stringify(written)
    const report = await restoreSession()
    expect(allTabs(workbenchLayout.value)).toEqual([])
    expect(host.recovered).toEqual([{ name: 'Untitled-1', text: 'rescue me' }])
    expect(report?.notices.join(' ')).toMatch(/Untitled-1 had no tab to come back to/)
    expect(allDocuments()).toEqual([]) // and no document is left behind without a tab
    expect(host.openDocuments().size).toBe(0)
  })

  it('ignores an entry whose number is not a whole number from 1', async () => {
    await untitledTab('text')
    await flushSession()
    const written = JSON.parse(host.session ?? '{}') as {
      tabs: { untitled: unknown }[]
      buffers: { untitled: unknown }[]
    }
    written.tabs[0]!.untitled = 0
    written.buffers = []
    newRun(host)
    host.session = JSON.stringify(written)
    await restoreSession()
    expect(allTabs(workbenchLayout.value)).toEqual([])
    expect(allDocuments()).toEqual([])
  })

  it('keeps the text in a file when its saved line endings are damaged', async () => {
    await untitledTab('keep this')
    await flushSession()
    const written = JSON.parse(host.session ?? '{}') as { buffers: { endings: unknown }[] }
    written.buffers[0]!.endings = { dominant: 9, at: [], codes: [] }
    newRun(host)
    host.session = JSON.stringify(written)
    const report = await restoreSession()
    expect(host.recovered).toEqual([{ name: 'Untitled-1', text: 'keep this' }])
    expect(report?.notices.join(' ')).toMatch(/line endings of Untitled-1 are damaged/)
    expect(allTabs(workbenchLayout.value)).toHaveLength(1) // the tab still comes back, empty
  })

  it('survives a forced restart: the journal alone wrote it, with no close request', async () => {
    await startJournal({ intervalMs: 5 })
    await untitledTab('typed just now')
    await new Promise<void>((resolve) => setTimeout(resolve, 60)) // the journal's own timer
    expect(journalStats.writes).toBeGreaterThan(0)
    newRun(host) // the process was killed: nothing but the written session is left
    await restoreSession()
    const [tab] = allTabs(workbenchLayout.value)
    expect(textOf(tab!)).toBe('typed just now')
  })
})

describe('the sidebar panel and visibility (P9.1-T18)', () => {
  it('writes a hidden sidebar and a panel other than the folders, and reads them back', async () => {
    await openPath(A)
    showSidebar('outline')
    toggleSidebar()
    await flushSession()
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({
      workspace: { sidebarVisible: false, sidebarPanel: 'outline' },
    })
    newRun(host)
    resetSidebar()
    await restoreSession()
    expect(sidebarVisible.value).toBe(false)
    expect(sidebarPanel.value).toBe('outline')
  })

  it('writes nothing for a shown sidebar with the folders, and an old session shows both', async () => {
    await openPath(A)
    await flushSession()
    const written = JSON.parse(host.session ?? '{}') as { workspace: object }
    expect(written.workspace).not.toHaveProperty('sidebarVisible')
    expect(written.workspace).not.toHaveProperty('sidebarPanel')
    showSidebar('search')
    toggleSidebar()
    newRun(host)
    await restoreSession()
    expect(sidebarVisible.value).toBe(true)
    expect(sidebarPanel.value).toBe('folders')
  })

  it('is written when it changes, with nothing else changing', async () => {
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(1100)
    const before = journalStats.writes
    showSidebar('search')
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats.writes).toBe(before + 1)
    toggleSidebar()
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats.writes).toBe(before + 2)
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({
      workspace: { sidebarVisible: false, sidebarPanel: 'search' },
    })
  })
})

describe('the sidebar width (ISC-231)', () => {
  it('comes back after a restart', async () => {
    await openPath(A)
    setSidebarWidth(333, 1200)
    await flushSession()
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({ workspace: { sidebarWidth: 333 } })
    newRun(host)
    resetSidebar()
    await restoreSession()
    expect(sidebarWidth.value).toBe(333)
  })

  it('is left out while it is the default, and a session from before has none', async () => {
    await openPath(A)
    await flushSession()
    const written = JSON.parse(host.session ?? '{}') as { workspace: object }
    expect(written.workspace).not.toHaveProperty('sidebarWidth')
    newRun(host)
    resetSidebar()
    await restoreSession()
    expect(sidebarWidth.value).toBeNull()
  })

  it('does not trust a width that is not a number, and holds a huge one to half the window', async () => {
    await openPath(A)
    await flushSession()
    const snapshot = JSON.parse(host.session ?? '{}') as { workspace: Record<string, unknown> }
    snapshot.workspace.sidebarWidth = 'wide'
    host.session = JSON.stringify(snapshot)
    newRun(host)
    resetSidebar()
    await restoreSession()
    expect(sidebarWidth.value).toBeNull()

    snapshot.workspace.sidebarWidth = 900000
    host.session = JSON.stringify(snapshot)
    newRun(host)
    resetSidebar()
    await restoreSession()
    expect(sidebarWidth.value).toBe(Math.floor(currentWindowWidth() / 2))
  })

  it('is written when it changes, with nothing else changing', async () => {
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(1100)
    const before = journalStats.writes
    setSidebarWidth(280, 1200)
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats.writes).toBe(before + 1)
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({ workspace: { sidebarWidth: 280 } })
  })
})

describe('the Settings tab (P8-T1c)', () => {
  interface WrittenTab {
    id: string
    path: string
    kind?: string
    category?: string
    caret?: unknown
  }
  interface Written {
    layout: string
    tabs: WrittenTab[]
  }
  /** The part of a saved layout the tests reach into: a split of panes. */
  interface WrittenLayout {
    root: { children: { tabs: string[] }[] }
  }

  /** Changes the session text the last run left, as a different version or a damaged file would. */
  function editWritten(change: (written: Written, layout: WrittenLayout) => void): void {
    const written = JSON.parse(host.session ?? '{}') as Written
    const layout = JSON.parse(written.layout) as WrittenLayout
    change(written, layout)
    written.layout = JSON.stringify(layout)
    host.session = JSON.stringify(written)
  }

  const settingsRecords = (): [string, unknown][] =>
    allTabs(workbenchLayout.value).flatMap((id) =>
      tabRecord(id)?.kind === 'settings' ? [[id, tabRecord(id)] as [string, unknown]] : [],
    )

  it('comes back in the same pane, at the same group, with no notice (ISC-344)', async () => {
    await openPath(A)
    splitActivePane('row')
    const settings = openSettingsTab('keyboard')
    const before = workbenchLayout.value
    await flushSession()
    const written = JSON.parse(host.session ?? '{}') as Written
    expect(written.tabs.find((tab) => tab.id === settings)).toMatchObject({
      kind: 'settings',
      category: 'keyboard',
      path: '',
    })

    newRun(host)
    const report = await restoreSession()

    expect(workbenchLayout.value).toEqual(before)
    expect(report).toMatchObject({ notices: [] })
    expect(tabRecord(settings)).toEqual({ kind: 'settings', category: 'keyboard' })
    expect(settingsTabId()).toBe(settings)
    // Nothing was opened as a file for it.
    expect(allDocuments().map((doc) => doc.path)).toEqual([A])
  })

  it('is written again when the group changes, with no change to the layout', async () => {
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    const settings = openSettingsTab('appearance')
    await vi.advanceTimersByTimeAsync(1100)
    const writes = journalStats.writes
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({
      tabs: [{ id: settings, category: 'appearance' }],
    })
    setSettingsCategory(settings, 'advanced')
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats.writes).toBe(writes + 1)
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({
      tabs: [{ id: settings, category: 'advanced' }],
    })
  })

  it('is written again when an image tab follows a rename, with no change to the layout', async () => {
    vi.useFakeTimers()
    host.files.write('C:/notes/pic.png', 'png')
    await startJournal({ intervalMs: 1000 })
    const pic = await openPath('C:/notes/pic.png')
    await vi.advanceTimersByTimeAsync(1100)
    const writes = journalStats.writes
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({
      tabs: [{ id: pic, path: 'C:/notes/pic.png', kind: 'image' }],
    })
    setImagePath(pic, 'C:/notes/renamed.png')
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats.writes).toBe(writes + 1)
    expect(JSON.parse(host.session ?? '{}')).toMatchObject({
      tabs: [{ id: pic, path: 'C:/notes/renamed.png', kind: 'image' }],
    })
  })

  it('takes the first group for a saved name this version does not know, with no notice', async () => {
    const settings = openSettingsTab('editor')
    await flushSession()
    editWritten((written) => {
      const tab = written.tabs.find((candidate) => candidate.id === settings)
      if (tab !== undefined) tab.category = 'from-the-future'
    })
    newRun(host)
    const report = await restoreSession()
    expect(report).toMatchObject({ tabs: 1, notices: [] })
    expect(tabRecord(settings)).toEqual({ kind: 'settings', category: 'appearance' })
  })

  it('leaves out a tab of a kind this version does not know, and opens no file for it (ISC-387)', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    await flushSession()
    editWritten((written) => {
      const tab = written.tabs.find((candidate) => candidate.id === b)
      if (tab !== undefined) tab.kind = 'timeline'
    })
    newRun(host)
    const report = await restoreSession()

    expect(report).toMatchObject({ tabs: 1, notices: [] })
    expect(allTabs(workbenchLayout.value)).toEqual([a])
    // B is a path the saved tab named, and it is not opened as a document for the odd kind.
    expect(allDocuments().map((doc) => doc.path)).toEqual([A])
    expect(tabRecord(b)).toBeUndefined()
  })

  it('restores the first of two Settings tabs and drops the other (ISC-388)', async () => {
    const a = await openPath(A)
    splitActivePane('row')
    const settings = openSettingsTab('files')
    await flushSession()
    // Another version, or a damaged file, names a second one, in the first pane.
    editWritten((written, layout) => {
      written.tabs.push({
        id: 'tab-99',
        path: '',
        kind: 'settings',
        category: 'editor',
        caret: { anchor: 0, head: 0 },
      })
      layout.root.children[0]?.tabs.push('tab-99')
    })
    newRun(host)
    const report = await restoreSession()

    expect(report).toMatchObject({ notices: [] })
    expect(settingsRecords()).toEqual([['tab-99', { kind: 'settings', category: 'editor' }]])
    expect(tabRecord(settings)).toBeUndefined()
    const [left, right] =
      workbenchLayout.value.root.kind === 'split' ? workbenchLayout.value.root.children : []
    expect(left?.kind === 'pane' && left.tabs).toContain('tab-99')
    expect(right?.kind === 'pane' && right.tabs).not.toContain(settings)
    expect(tabRecord(a)?.kind).toBe('markdown')
  })

  it('restores one Settings tab when the layout cannot be read and the tabs go in one pane', async () => {
    await openPath(A)
    openSettingsTab('editor')
    await flushSession()
    editWritten((written) => {
      written.layout = 'not json'
      written.tabs.push({
        id: 'tab-99',
        path: '',
        kind: 'settings',
        category: 'files',
        caret: { anchor: 0, head: 0 },
      })
    })
    // editWritten re-stringifies the layout, so put the damage back in place.
    const damaged = JSON.parse(host.session ?? '{}') as Written
    damaged.layout = 'not json'
    host.session = JSON.stringify(damaged)
    newRun(host)
    const report = await restoreSession()

    expect(report?.notices).toContain(
      'The saved window layout could not be read, so the tabs are in one pane.',
    )
    expect(settingsRecords()).toHaveLength(1)
    expect(settingsTabId()).toBeDefined()
  })
})

describe('the Theme preview tab (P8-T7)', () => {
  interface Written {
    layout: string
    tabs: { id: string; path: string; kind?: string; caret?: unknown }[]
  }
  const written = (): Written => JSON.parse(host.session ?? '{}') as Written
  /** The ids a saved layout names, in order. */
  const layoutTabs = (): string[] => {
    const ids: string[] = []
    const walk = (node: { tabs?: string[]; children?: unknown[] }): void => {
      ids.push(...(node.tabs ?? []))
      for (const child of node.children ?? []) walk(child as { tabs?: string[] })
    }
    walk((JSON.parse(written().layout) as { root: { tabs?: string[] } }).root)
    return ids
  }
  const previewTabs = (): string[] =>
    allTabs(workbenchLayout.value).filter((id) => tabRecord(id)?.kind === 'themePreview')

  it('is not written, and leaves no empty pane behind when it was alone in its own (ISC-515)', async () => {
    const settings = openSettingsTab('appearance')
    const preview = openThemePreviewTab()
    expect(panesOfLayout()).toBe(2)
    await flushSession()

    // The file names neither the tab nor the pane it was alone in.
    expect(written().tabs.map((tab) => tab.id)).toEqual([settings])
    expect(layoutTabs()).toEqual([settings])
    // Writing it left the open workbench as it was.
    expect(previewTabs()).toEqual([preview])
    expect(panesOfLayout()).toBe(2)

    newRun(host)
    const report = await restoreSession()
    expect(report).toMatchObject({ tabs: 1, notices: [] })
    expect(previewTabs()).toEqual([])
    expect(panesOfLayout()).toBe(1)
    expect(tabRecord(settings)).toEqual({ kind: 'settings', category: 'appearance' })
  })

  it('is left out of a pane it shared, and the other tabs and the panes stay as saved (ISC-515)', async () => {
    const a = await openPath(A)
    splitActivePane('row')
    // The split copied the document into the new pane, and Settings joins it there.
    const copy = allTabs(workbenchLayout.value)[1] ?? ''
    const settings = openSettingsTab('editor')
    const preview = openThemePreviewTab()
    // Settings is in the last of two panes, so the preview went into the first, beside the document.
    expect(allTabs(workbenchLayout.value)).toEqual([a, preview, copy, settings])
    await flushSession()
    expect(layoutTabs()).toEqual([a, copy, settings])

    newRun(host)
    const report = await restoreSession()
    expect(report).toMatchObject({ notices: [] })
    expect(allTabs(workbenchLayout.value)).toEqual([a, copy, settings])
    expect(previewTabs()).toEqual([])
    expect(panesOfLayout()).toBe(2)
    expect(allDocuments().map((doc) => doc.path)).toEqual([A])
  })

  it('drops a saved tab of this kind from an older or damaged file, and opens no file for it', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    await flushSession()
    const file = written()
    const tab = file.tabs.find((candidate) => candidate.id === b)
    if (tab !== undefined) tab.kind = 'themePreview'
    host.session = JSON.stringify(file)
    newRun(host)
    const report = await restoreSession()
    expect(report).toMatchObject({ tabs: 1, notices: [] })
    expect(allTabs(workbenchLayout.value)).toEqual([a])
    expect(allDocuments().map((doc) => doc.path)).toEqual([A])
  })
})

describe('pinned tabs (ISC-573)', () => {
  const layoutPanes = (): { tabs: string[]; pinned?: number }[] => {
    const layout = JSON.parse((JSON.parse(host.session ?? '{}') as { layout: string }).layout) as {
      root: { tabs: string[]; pinned?: number }
    }
    return [layout.root]
  }
  const pinnedOf = (): number => pinnedCount(panesOf(workbenchLayout.value)[0] ?? emptyPane)
  const emptyPane = { kind: 'pane', id: 'none', tabs: [], activeTab: null } as const

  it('come back pinned, in the order they were pinned, with the tabs behind them', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    const c = await openPath(C)
    pinTabById(c)
    pinTabById(b)
    expect(allTabs(workbenchLayout.value)).toEqual([c, b, a])
    const before = workbenchLayout.value
    await flushSession()
    expect(layoutPanes()[0]).toMatchObject({ tabs: [c, b, a], pinned: 2 })

    newRun(host)
    const report = await restoreSession()

    expect(report).toMatchObject({ tabs: 3, notices: [] })
    expect(workbenchLayout.value).toEqual(before)
    expect(isPinned(c) && isPinned(b)).toBe(true)
    expect(isPinned(a)).toBe(false)
  })

  it('come back pinned in the pane they were in, with another pane unpinned', async () => {
    const a = await openPath(A)
    pinTabById(a)
    splitActivePane('row')
    const b = await openPath(B)
    await flushSession()
    newRun(host)
    await restoreSession()
    expect(isPinned(a)).toBe(true)
    expect(isPinned(b)).toBe(false)
    expect(panesOf(workbenchLayout.value).map((pane) => pane.pinned)).toEqual([1, undefined])
  })

  it('writes no count for a pane with nothing pinned, so the file reads as before pinning', async () => {
    await openPath(A)
    await flushSession()
    expect(host.session).not.toContain('pinned')
  })

  it('count one fewer when a pinned tab cannot come back, and keep the pinned ones that can', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    const c = await openPath(C)
    pinTabById(b)
    pinTabById(c)
    await flushSession()
    host.files.remove(B)

    newRun(host)
    const report = await restoreSession()

    expect(report?.notices.join(' ')).toContain('b.md could not be opened')
    expect(allTabs(workbenchLayout.value)).toEqual([c, a])
    expect(pinnedOf()).toBe(1)
    expect(isPinned(c)).toBe(true)
    expect(isPinned(a)).toBe(false)
  })

  it('read an old session with no count as nothing pinned', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    await flushSession()
    newRun(host)
    await restoreSession()
    expect(pinnedOf()).toBe(0)
    expect(allTabs(workbenchLayout.value)).toEqual([a, b])
  })

  it('leave out a pinned Theme preview and still count the rest right', async () => {
    const settings = openSettingsTab('appearance')
    const a = await openPath(A)
    const preview = openThemePreviewTab()
    pinTabById(settings)
    pinTabById(preview)
    pinTabById(a)
    await flushSession()
    const saved = layoutPanes().flatMap((pane) => pane.tabs)
    expect(saved).not.toContain(preview)
    newRun(host)
    await restoreSession()
    expect(allTabs(workbenchLayout.value)).not.toContain(preview)
    const pinned = panesOf(workbenchLayout.value).flatMap((pane) =>
      pane.tabs.slice(0, pinnedCount(pane)),
    )
    expect(pinned).toContain(settings)
    expect(pinned).toContain(a)
  })
})

/** How many panes the open workbench has. */
function panesOfLayout(): number {
  return panesOf(workbenchLayout.value).length
}

describe('the window geometry (P9.1-T17)', () => {
  const NORMAL = { x: 120, y: 80, width: 1100, height: 720, maximized: false }
  const BIG = { x: -8, y: -8, width: 1280, height: 800, maximized: true }

  const saved = (): { window?: unknown } => JSON.parse(host.session ?? '{}') as { window?: unknown }

  it('is written with the session: size, position and the maximised flag', async () => {
    host.windowState.geometry = NORMAL
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(1100)
    expect(saved().window).toEqual(NORMAL)
  })

  it('writes a moved, a resized and a maximised window as each change comes', async () => {
    host.windowState.geometry = NORMAL
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(1100)
    host.simulateWindowChange({ ...NORMAL, x: 300, y: 40 })
    await vi.advanceTimersByTimeAsync(1100)
    expect(saved().window).toEqual({ ...NORMAL, x: 300, y: 40 })
    host.simulateWindowChange({ ...NORMAL, x: 300, y: 40, width: 900, height: 600 })
    await vi.advanceTimersByTimeAsync(1100)
    expect(saved().window).toEqual({ ...NORMAL, x: 300, y: 40, width: 900, height: 600 })
    host.simulateWindowChange(BIG)
    await vi.advanceTimersByTimeAsync(1100)
    expect(saved().window).toEqual(BIG)
  })

  it('waits out a drag: many moves in a row are one write', async () => {
    host.windowState.geometry = NORMAL
    vi.useFakeTimers()
    await startJournal({ intervalMs: 1000 })
    await vi.advanceTimersByTimeAsync(1100)
    const before = journalStats.writes
    for (let x = 0; x < 30; x++) {
      host.simulateWindowChange({ ...NORMAL, x })
      await vi.advanceTimersByTimeAsync(20)
    }
    await vi.advanceTimersByTimeAsync(1100)
    expect(journalStats.writes).toBe(before + 1)
    expect(saved().window).toEqual({ ...NORMAL, x: 29 })
  })

  it('is read at the close, so the last move is kept', async () => {
    host.windowState.geometry = NORMAL
    await startJournal()
    host.windowState.geometry = { ...NORMAL, x: 500 }
    expect(host.requestClose()).toBe(true)
    await settle()
    await settle()
    expect(host.quits).toBe(1)
    expect(saved().window).toEqual({ ...NORMAL, x: 500 })
  })

  it('is put back before the window is shown, whatever the state it was', async () => {
    host.windowState.geometry = BIG
    await openPath(A)
    await startJournal()
    await flushSession()
    newRun(host)
    await restoreSession()
    expect(host.windowState.restored).toEqual([BIG])
    newRun(host)
    host.session = JSON.stringify({ ...JSON.parse(host.session ?? '{}'), window: NORMAL })
    await restoreSession()
    expect(host.windowState.restored).toEqual([NORMAL])
  })

  it('is left out until the host has said, and a session from before has none to restore', async () => {
    await openPath(A)
    await flushSession()
    expect(saved()).not.toHaveProperty('window')
    newRun(host)
    await restoreSession()
    expect(host.windowState.restored).toEqual([])
  })

  it('still loads a session file without the field, with every other part back', async () => {
    const a = await openPath(A)
    typeInto(a, 0, 'x')
    await flushSession()
    const old = JSON.parse(host.session ?? '{}') as Record<string, unknown>
    delete old.window
    host.session = JSON.stringify(old)
    newRun(host)
    const report = await restoreSession()
    expect(report?.tabs).toBe(1)
    expect(report?.buffers).toBe(1)
  })

  it('does not trust a value that is not a window', async () => {
    await openPath(A)
    await flushSession()
    const base = JSON.parse(host.session ?? '{}') as Record<string, unknown>
    for (const bad of [
      'big',
      7,
      null,
      [],
      {},
      { x: 1, y: 2, width: 0, height: 100 },
      { x: 1, y: 2, width: 100, height: -5 },
      { x: 1.5, y: 2, width: 100, height: 100 },
      { x: 1, y: 2, width: 100, height: 100, maximized: 'yes' },
      { x: 1e12, y: 2, width: 100, height: 100 },
    ]) {
      newRun(host)
      host.session = JSON.stringify({ ...base, window: bad })
      const report = await restoreSession()
      expect(report?.tabs).toBe(1)
      expect(host.windowState.restored).toEqual([])
    }
  })

  it('reads a maximised flag that is missing as not maximised', async () => {
    await openPath(A)
    await flushSession()
    const base = JSON.parse(host.session ?? '{}') as Record<string, unknown>
    newRun(host)
    host.session = JSON.stringify({ ...base, window: { x: 1, y: 2, width: 800, height: 600 } })
    await restoreSession()
    expect(host.windowState.restored).toEqual([
      { x: 1, y: 2, width: 800, height: 600, maximized: false },
    ])
  })

  it('carries on when the host cannot place the window', async () => {
    await openPath(A)
    host.windowState.geometry = NORMAL
    await startJournal()
    await flushSession()
    newRun(host)
    host.restoreWindow = () => Promise.reject(new Error('no monitor'))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const report = await restoreSession()
    expect(report?.tabs).toBe(1)
    quiet.mockRestore()
  })
})

describe('the view and the link of each tab (P9.2-T33, ISC-1133, ISC-1134)', () => {
  it('puts each tab back in its own view', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    const c = await openPath(C)
    setTabView(a, 'source')
    setTabView(b, 'reading')
    await newUntitledTab()
    const untitled = allTabs(workbenchLayout.value).find(
      (id) => !(id in { [a]: 1, [b]: 1, [c]: 1 }),
    )
    if (untitled === undefined) throw new Error('no new tab')
    typeInto(untitled, 0, 'draft')
    setTabView(untitled, 'reading')
    await flushSession()

    newRun(host)
    await restoreSession()

    expect([a, b, c].map(tabView)).toEqual(['source', 'reading', 'live'])
    expect(tabView(untitled)).toBe('reading')
  })

  it('writes no view for a tab in live, so an older session reads the same', async () => {
    const a = await openPath(A)
    setTabView(a, 'source')
    setTabView(a, 'live')
    const written = JSON.parse(buildSnapshot()) as { tabs: Record<string, unknown>[] }
    expect(written.tabs[0]).not.toHaveProperty('view')
    expect(written.tabs[0]).not.toHaveProperty('link')
  })

  it('opens every tab in live when the session has no views', async () => {
    const a = await openPath(A)
    const b = await openPath(B)
    setTabView(a, 'reading')
    await flushSession()
    const old = JSON.parse(host.session ?? '{}') as { tabs: Record<string, unknown>[] }
    for (const tab of old.tabs) delete tab.view
    host.session = JSON.stringify(old)

    newRun(host)
    await restoreSession()
    expect([a, b].map(tabView)).toEqual(['live', 'live'])
  })

  it('ignores a view it does not know', async () => {
    const a = await openPath(A)
    await flushSession()
    const old = JSON.parse(host.session ?? '{}') as { tabs: Record<string, unknown>[] }
    Object.assign(old.tabs[0] ?? {}, { view: 'diagram' })
    host.session = JSON.stringify(old)
    newRun(host)
    await restoreSession()
    expect(tabView(a)).toBe('live')
  })

  it('puts a linked pair back linked, and writes a change of link to the journal', async () => {
    const a = await openPath(A)
    splitActivePane('row')
    const b = await openPath(A)
    linkTabs(a, b)
    await flushSession()

    newRun(host)
    await restoreSession()
    expect(partnerOf(a)).toBe(b)
    expect(partnerOf(b)).toBe(a)

    // Unlinking is a change to write, though no layout or view changed.
    vi.useFakeTimers()
    await startJournal({ intervalMs: 10, maxWaitMs: 20 })
    const before = journalStats.writes
    linkTabs(a, b)
    const { unlinkTab } = await import('@/workbench/tabLinks')
    unlinkTab(a)
    await vi.advanceTimersByTimeAsync(50)
    expect(journalStats.writes).toBeGreaterThan(before)
    expect(JSON.stringify(host.session)).not.toContain('"link"')
  })

  it('leaves a tab unlinked when its partner did not come back', async () => {
    const a = await openPath(A)
    splitActivePane('row')
    const b = await openPath(B)
    linkTabs(a, b)
    await flushSession()
    // The file of the partner is gone: its tab cannot come back.
    host.files.remove(B)
    newRun(host)
    await restoreSession()
    expect(documentOfTab(b)).toBeUndefined()
    expect(isLinked(a)).toBe(false)
  })

  it('does not link two tabs that do not name each other', async () => {
    const a = await openPath(A)
    splitActivePane('row')
    const b = await openPath(B)
    linkTabs(a, b)
    await flushSession()
    const old = JSON.parse(host.session ?? '{}') as { tabs: { id: string; link?: string }[] }
    for (const tab of old.tabs) if (tab.id === b) delete tab.link
    host.session = JSON.stringify(old)
    newRun(host)
    await restoreSession()
    expect(isLinked(a)).toBe(false)
    expect(isLinked(b)).toBe(false)
  })

  it('does not bring back a link from an earlier restore into a different session', async () => {
    const a = await openPath(A)
    splitActivePane('row')
    const b = await openPath(B)
    linkTabs(a, b)
    await flushSession()
    const old = JSON.parse(host.session ?? '{}') as { tabs: Record<string, unknown>[] }
    for (const tab of old.tabs) delete tab.link
    host.session = JSON.stringify(old)
    // Same page, restored again: the link made before must not outlive the restore.
    await restoreSession()
    expect(isLinked(a)).toBe(false)
  })
})
