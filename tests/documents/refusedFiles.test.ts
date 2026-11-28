// @vitest-environment jsdom
/**
 * Files mdmate does not open as text (P9.1-T54), as the page sees them against the mock host:
 * ISC-809 to ISC-812 (binary and oversized files are refused on the ways in), ISC-813 (an open
 * document whose file becomes refused keeps its tab, text and edits) and ISC-814 (a restore never
 * loses the unsaved text of such a file), with the words of the two notices (ISC-822 to ISC-824).
 * Rust's half is `pnpm test:rust open_refus open_still`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, watch } from 'vue'
import { docMeta } from '@/documents/meta'
import { openRecentFile } from '@/documents/recent'
import { flushSession, resetSession, restoreSession } from '@/documents/session'
import {
  allDocuments,
  documentOfTab,
  followerOfTab,
  openFromDialog,
  openPath,
  requestCloseTab,
  resetDocuments,
  resolveConflict,
  revertDocument,
  saveDocument,
  saveDocumentAs,
  watchDisk,
} from '@/documents/store'
import { handleDrop } from '@/features/drop'
import { openAllSelected, resetTree, restoreWorkspace, setSelection } from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { allTabs } from '@/workbench/splitTree'
import { activeTabId } from '@/workbench/tabMenu'
import PaneNotice from '@/workbench/PaneNotice.vue'
import { resetWorkbench, selectTab, tabRecord, workbenchLayout } from '@/workbench/store'
import { toasts } from '../helpers/toasts'

const CAP = 32 * 1024 * 1024
const NUL = '\u0000'
const A = '/w/a.md'
const B = '/w/b.md'

const BINARY = ['pack.zip', 'UPPER.ZIP', 'old.7z', 'old.rar', 'tool.exe', 'Paper.PDF', 'lib.dll']

const FILES: Record<string, string> = {
  [A]: 'one\r\ntwo\r\n',
  [B]: 'second\n',
  ...Object.fromEntries(BINARY.map((name) => [`/w/${name}`, 'plain text'])),
  '/w/blob.dat': `need${NUL}le`,
  '/w/noext': `need${NUL}le`,
  '/w/nul.md': `need${NUL}le`,
  '/w/late.dat': `${'a'.repeat(8192)}${NUL}`,
  '/w/wide.txt': `ÿþa${NUL}b${NUL}`,
  '/w/empty.txt': '',
  '/w/pic.png': `png${NUL}`,
}

let host: MockHost
let picked: string[] = []
let saveTo: string | null = null

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
async function flush(): Promise<void> {
  for (let round = 0; round < 4; round++) await settle()
}

const tabs = () => allTabs(workbenchLayout.value)
const textOf = (tab: string) => documentOfTab(tab)?.master.doc.toString() ?? '<no document>'
const metaOf = (tab: string) => docMeta(documentOfTab(tab)?.id ?? -1)
const idOf = (tab: string) => documentOfTab(tab)?.id ?? -1

function typeInto(tab: string, from: number, insert: string, to = from): void {
  const follower = followerOfTab(tab)
  if (follower === undefined) throw new Error(`no document in ${tab}`)
  follower.dispatch({ changes: { from, to, insert } })
}

/** The two ways a file stops being one the app opens. */
const BECOMES = [
  ['binary', `\u0001${NUL}\u0002`],
  ['too large', 'a'.repeat(CAP + 1)],
] as const

function start(files: Record<string, string> = FILES): void {
  host = createMockHost({ files, pick: () => picked, pickSave: () => saveTo, roots: ['/w'] })
  setHost(host)
}

beforeEach(async () => {
  picked = []
  saveTo = null
  start()
  resetWorkbench()
  resetDocuments()
  resetSession()
  await watchDisk()
})

afterEach(() => {
  resetSession()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
})

describe('a refused file (ISC-809, ISC-810)', () => {
  it.each(BINARY)('refuses %s by its extension, with no tab', async (name) => {
    await expect(openPath(`/w/${name}`)).rejects.toMatchObject({
      kind: 'binary-file',
      message: `${name} is not a text file, so mdmate cannot open it`,
    })
    expect(tabs()).toEqual([])
    expect(host.openDocuments().size).toBe(0)
  })

  it.each(['blob.dat', 'noext', 'nul.md'])('refuses %s by its first bytes', async (name) => {
    await expect(openPath(`/w/${name}`)).rejects.toMatchObject({ kind: 'binary-file' })
    expect(tabs()).toEqual([])
  })

  it('names the file in a toast from the open dialog', async () => {
    picked = ['/w/pack.zip', B]
    await openFromDialog()
    expect(toasts.messages).toEqual([
      'Could not open /w/pack.zip: pack.zip is not a text file, so mdmate cannot open it',
    ])
    expect(tabs()).toHaveLength(1)
  })

  it('refuses a drop', async () => {
    document.elementFromPoint = () => null
    host.simulateDrop(['/w/tool.exe'])
    await handleDrop(['/w/tool.exe'], { x: 0, y: 0 })
    await flush()
    expect(toasts.last).toContain('tool.exe is not a text file')
    expect(tabs()).toEqual([])
  })

  it('refuses a recent file that turned binary since it was last open', async () => {
    const tab = await openPath(A)
    requestCloseTab(tab)
    host.files.write(A, `x${NUL}`)
    await openRecentFile(A)
    expect(toasts.last).toContain('a.md is not a text file')
    expect(tabs()).toEqual([])
  })
})

describe('a refused file among several (ISC-809)', () => {
  let stop: () => void

  beforeEach(() => {
    // What the app shell does: a toast goes when the active tab changes.
    stop = watch(
      () => activeTabId(),
      () => toasts.clear(),
    )
  })

  afterEach(() => {
    stop()
    resetTree()
  })

  const toldOnce = async (): Promise<void> => {
    await flush()
    expect(toasts.messages).toEqual([expect.stringContaining('pack.zip is not a text file')])
    expect(tabs()).toHaveLength(2)
  }

  it('is still named after the open dialog opened the rest', async () => {
    picked = ['/w/pack.zip', A, B]
    await openFromDialog()
    await toldOnce()
  })

  it('is still named after a drop opened the rest', async () => {
    document.elementFromPoint = () => null
    const paths = ['/w/pack.zip', A, B]
    host.simulateDrop(paths)
    await handleDrop(paths, { x: 0, y: 0 })
    await toldOnce()
  })

  it('is still named after Open All opened the rest', async () => {
    await restoreWorkspace([])
    await flush()
    setSelection(['/w/pack.zip', A, B].map((path) => ({ root: '/w', path })))
    await openAllSelected()
    await toldOnce()
  })
})

describe('what still opens (ISC-811, ISC-812)', () => {
  it.each(['late.dat', 'wide.txt', 'empty.txt'])('opens %s', async (name) => {
    const tab = await openPath(`/w/${name}`)
    expect(tabRecord(tab)?.kind).toBe('text')
  })

  it('opens an image in an image tab', async () => {
    const tab = await openPath('/w/pic.png')
    expect(tabRecord(tab)?.kind).toBe('image')
  })

  it('refuses a file above the cap, naming its size and the cap', async () => {
    host.files.write('/w/over.txt', 'a'.repeat(CAP + 1))
    await expect(openPath('/w/over.txt')).rejects.toMatchObject({
      kind: 'too-large',
      message: 'over.txt is 32.1 MB, larger than the 32 MB mdmate opens',
    })
    expect(tabs()).toEqual([])
  })

  it('opens a file of exactly the cap', async () => {
    host.files.write('/w/cap.txt', 'a'.repeat(CAP))
    await openPath('/w/cap.txt')
    expect(tabs()).toHaveLength(1)
  })
})

describe.each(BECOMES)('an open file that becomes %s (ISC-813)', (_how, content) => {
  const notices = () => toasts.messages.filter((m) => m.includes('cannot be loaded'))

  it('keeps a clean tab and its text, says so once, and asks', async () => {
    const tab = await openPath(A)
    host.files.write(A, content)
    await flush()

    expect(textOf(tab)).toBe('one\ntwo\n')
    expect(metaOf(tab)).toMatchObject({ dirty: false, conflict: 'disk' })
    expect(notices()).toHaveLength(1)
    expect(toasts.lastLevel).toBe('warning')

    const other = await openPath(B)
    expect(await openPath(A)).toBe(tab)
    expect(tabs()).toEqual([tab, other])
    expect(notices()).toHaveLength(1)
    expect(toasts.all).toHaveLength(1)
  })

  it('keeps unsaved edits, says so, and a save asks without writing', async () => {
    const tab = await openPath(A)
    typeInto(tab, 0, 'mine ')
    host.files.write(A, content)
    await flush()

    expect(textOf(tab)).toBe('mine one\ntwo\n')
    expect(notices()).toHaveLength(1)
    expect(await saveDocument(idOf(tab))).toBe(false)
    expect(metaOf(tab)?.saveError).toContain('Keep mine or Load theirs')
    expect(host.files.read(A)).toBe(content)
  })

  it('asks in words that hold for a tab with no edits (ISC-824)', async () => {
    const tab = await openPath(A)
    host.files.write(A, content)
    await flush()
    const root = document.createElement('div')
    const app = createApp(PaneNotice, { docId: idOf(tab), tabId: tab })
    app.mount(root)

    const asked = root.querySelector('[data-testid="conflict-notice"] span')
    expect(asked?.textContent?.trim()).toBe('a.md changed on disk and no longer matches your text.')
    app.unmount()
  })

  it('lists the headings of the text the tab keeps (ISC-825)', async () => {
    host.files.write(A, '# Kept\n')
    await flush()
    const tab = await openPath(A)
    host.files.write(A, content)
    await flush()
    const answer = await documentOfTab(tab)?.headings()
    expect(answer?.headings.map((heading) => heading.text)).toEqual(['Kept'])
  })

  it('refuses Load theirs with the reason and keeps the text', async () => {
    const tab = await openPath(A)
    typeInto(tab, 0, 'mine ')
    host.files.write(A, content)
    await flush()
    toasts.clear()
    await resolveConflict(idOf(tab), 'theirs')

    expect(textOf(tab)).toBe('mine one\ntwo\n')
    expect(metaOf(tab)).toMatchObject({ dirty: true, conflict: 'disk' })
    expect(metaOf(tab)?.saveError).toContain('a.md is')
    // The conflict notice does not show that error, so the reason is told in a toast.
    expect(toasts.messages).toEqual([expect.stringContaining('cannot be loaded: a.md is')])
  })

  it('lets the next save write the file after Keep mine', async () => {
    const tab = await openPath(A)
    typeInto(tab, 0, 'mine ')
    host.files.write(A, content)
    await flush()
    await resolveConflict(idOf(tab), 'mine')

    expect(metaOf(tab)).toMatchObject({ dirty: true, conflict: null, saveError: null })
    expect(await saveDocument(idOf(tab))).toBe(true)
    expect(host.files.read(A)).toBe('mine one\r\ntwo\r\n')
    expect(metaOf(tab)).toMatchObject({ dirty: false })
  })

  it('writes after Keep mine even when the text is what was last saved', async () => {
    const tab = await openPath(A)
    host.files.write(A, content)
    await flush()
    await resolveConflict(idOf(tab), 'mine')
    expect(metaOf(tab)).toMatchObject({ dirty: true, conflict: null })
    // Typing and taking it back leaves the old text, which the disk no longer holds.
    typeInto(tab, 0, 'x')
    typeInto(tab, 0, '', 1)
    expect(metaOf(tab)?.dirty).toBe(true)
    expect(await saveDocument(idOf(tab))).toBe(true)
    expect(host.files.read(A)).toBe('one\r\ntwo\r\n')
    expect(metaOf(tab)).toMatchObject({ dirty: false })
  })

  it('saves at once after Keep mine when the question came from a save', async () => {
    const tab = await openPath(A)
    typeInto(tab, 0, 'mine ')
    host.withoutEvents(() => host.files.write(A, content))
    expect(await saveDocument(idOf(tab))).toBe(false)
    expect(metaOf(tab)?.conflict).toBe('save')
    await resolveConflict(idOf(tab), 'mine')

    expect(host.files.read(A)).toBe('mine one\r\ntwo\r\n')
    expect(metaOf(tab)).toMatchObject({ dirty: false, conflict: null })
  })

  it('focuses the tab and says so when no event told the app', async () => {
    const tab = await openPath(A)
    const other = await openPath(B)
    host.withoutEvents(() => host.files.write(A, content))
    selectTab(other)

    expect(await openPath(A)).toBe(tab)
    expect(textOf(tab)).toBe('one\ntwo\n')
    expect(metaOf(tab)?.conflict).toBe('disk')
    expect(notices()).toHaveLength(1)
    expect(tabs()).toHaveLength(2)
  })

  it('keeps the text on Revert, with the reason', async () => {
    const tab = await openPath(A)
    typeInto(tab, 0, 'mine ')
    host.files.write(A, content)
    await flush()
    expect(await revertDocument(idOf(tab))).toBe(false)
    expect(textOf(tab)).toBe('mine one\ntwo\n')
    expect(toasts.last).toContain('Could not revert a.md')
  })
})

describe('a restore of a file that is now refused (ISC-814)', () => {
  it.each(BECOMES)('keeps the unsaved text of a file that became %s', async (_how, content) => {
    const tab = await openPath(A)
    await openPath(B)
    typeInto(tab, 0, 'unsaved ')
    await flushSession()
    const session = host.session

    start({ ...FILES, [A]: content })
    host.session = session
    resetSession()
    resetDocuments()
    resetWorkbench()
    const report = await restoreSession()

    expect(host.recovered).toEqual([{ name: 'a.md', text: 'unsaved one\r\ntwo\r\n' }])
    expect(report?.notices.join(' ')).toContain('a.md')
    expect([...allDocuments()].map((doc) => doc.path)).toEqual([B])
  })
})

describe('what a restore says of a file it cannot open (ISC-822, ISC-823)', () => {
  const REASONS = {
    binary: 'a\\.md is not a text file, so mdmate cannot open it',
    'too large': 'a\\.md is 32\\.1 MB, larger than the 32 MB mdmate opens',
  } as const

  /** Opens a.md, lets `before` act on its tab, then starts again with the file as `files` has it. */
  async function restart(
    before: (tab: string) => void,
    files: Record<string, string>,
  ): Promise<readonly string[]> {
    const tab = await openPath(A)
    await openPath(B)
    before(tab)
    await flushSession()
    const session = host.session
    start(files)
    host.session = session
    resetSession()
    resetDocuments()
    resetWorkbench()
    return (await restoreSession())?.notices ?? []
  }
  const unsaved = (tab: string): void => typeInto(tab, 0, 'unsaved ')
  const clean = (): void => undefined

  it.each(BECOMES)('is one notice with the reason for unsaved text, %s', async (how, content) => {
    const notices = await restart(unsaved, { ...FILES, [A]: content })
    expect(notices).toEqual([
      expect.stringMatching(
        new RegExp(`^${REASONS[how]}: the unsaved text of a\\.md is in \\S`, 'u'),
      ),
    ])
  })

  it.each(BECOMES)('names the reason for a tab with no edits, %s', async (how, content) => {
    const notices = await restart(clean, { ...FILES, [A]: content })
    expect(notices).toEqual([expect.stringMatching(new RegExp(`^${REASONS[how]}\\.$`, 'u'))])
  })

  it('is one notice for a file that is gone, too', async () => {
    const notices = await restart(unsaved, { [B]: 'second\n' })
    expect(notices).toEqual([
      expect.stringMatching(/^a\.md could not be opened: the unsaved text of a\.md is in \S/u),
    ])
  })
})

describe('Save As to an ending mdmate does not open (ISC-826)', () => {
  it.each(['notes.pdf', 'notes.OBJ', 'notes.png'])('refuses %s, writing nothing', async (name) => {
    const tab = await openPath(A)
    saveTo = `/w/${name}`
    expect(await saveDocumentAs(idOf(tab))).toBe(false)
    expect(host.files.has(saveTo)).toBe(false)
    expect(documentOfTab(tab)?.path).toBe(A)
    expect(metaOf(tab)?.saveError).toContain(name)
  })

  it('still saves under a text ending', async () => {
    const tab = await openPath(A)
    saveTo = '/w/notes.log'
    expect(await saveDocumentAs(idOf(tab))).toBe(true)
    expect(host.files.read(saveTo)).toBe('one\r\ntwo\r\n')
  })
})
