// @vitest-environment jsdom
/**
 * ISC-61: a per-tab toggle shows raw source. The view belongs to the tab, so another pane (even one
 * on the same document) is untouched, and a tab that comes up in a pane is drawn in the view it is
 * shown with, whatever view it was last shown in (ISC-1104, ISC-1107). The panes here are the real
 * `PaneEditor` the app uses.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Document } from '@/documents/document'
import { previewShown } from '@/editor/previewMode'
import { uniformEndings } from '@/lib/endings'
import type { OpenedFile } from '@/platform'
import { PaneEditor } from '@/workbench/paneEditor'

const TEXT = '# Title\n\nsome **bold** and `code` here\n'
/** What a reader sees with live preview on and with raw Markdown. */
const RENDERED = 'Titlesome bold and code here'
const RAW = '# Titlesome **bold** and `code` here'

const panes: PaneEditor[] = []

beforeAll(() => {
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

afterEach(() => {
  for (const pane of panes.splice(0)) pane.destroy()
  document.body.replaceChildren()
})

function open(text = TEXT, options: { parser?: boolean } = {}): Document {
  const opened: OpenedFile = {
    id: 1,
    path: '/t/a.md',
    name: 'a.md',
    encoding: 'utf-8',
    bom: false,
    readOnly: null,
    size: text.length,
    hash: '0'.repeat(32),
    kind: 'markdown',
    text,
    endings: uniformEndings(),
  }
  return new Document(opened, () => undefined, options)
}

function pane(): PaneEditor {
  const parent = document.createElement('div')
  document.body.append(parent)
  const editor = new PaneEditor(parent)
  panes.push(editor)
  return editor
}

/** The page of a pane. The caret is moved away from every element first, so nothing is revealed. */
function page(editor: PaneEditor): string {
  const view = editor.view
  if (view === undefined) throw new Error('nothing shown')
  view.dispatch({ selection: { anchor: view.state.doc.length } })
  return view.contentDOM.textContent
}

describe('one pane at a time', () => {
  it('shows raw Markdown in the pane that was toggled and leaves the other one alone', () => {
    const doc = open()
    const a = pane()
    const b = pane()
    a.show(doc.followerFor('a'))
    b.show(doc.followerFor('b'))
    expect(page(a)).toBe(RENDERED)
    expect(page(b)).toBe(RENDERED)

    a.setView('source')
    expect(page(a)).toBe(RAW)
    expect(page(b)).toBe(RENDERED)

    b.setView('source')
    a.setView('live')
    expect(page(a)).toBe(RENDERED)
    expect(page(b)).toBe(RAW)
  })

  it('changes no text, makes no edit and leaves nothing to undo', () => {
    const doc = open()
    const a = pane()
    const follower = doc.followerFor('a')
    a.show(follower)
    a.setView('source')
    a.setView('live')
    a.setView('source')
    expect(doc.master.doc.toString()).toBe(TEXT)
    expect(follower.state.doc.toString()).toBe(TEXT)
    expect(doc.dirty).toBe(false)
    expect(follower.undo()).toBe(false)
  })
})

describe('tabs inside a pane', () => {
  it('are drawn in the view each is shown with, and a switch of the tab on show is not an edit', () => {
    const doc = open()
    const a = pane()
    const first = doc.followerFor('one')
    const second = doc.followerFor('two')
    a.show(first, false, false, 'source')
    expect(page(a)).toBe(RAW)

    a.show(second, false, false, 'live')
    expect(page(a)).toBe(RENDERED)
    a.show(first, false, false, 'source')
    expect(page(a)).toBe(RAW)

    a.setView('live')
    expect(page(a)).toBe(RENDERED)
    // `second` was last shown rendered and is shown raw now.
    a.show(second, false, false, 'source')
    expect(page(a)).toBe(RAW)
  })

  it('come up in the view they are shown with, not the one they were last shown in', () => {
    const doc = open()
    const rawPane = pane()
    const livePane = pane()
    const follower = doc.followerFor('moving')
    rawPane.show(follower, false, false, 'source')
    expect(previewShown(follower.state)).toBe(false)

    // The tab is dragged to the other pane, and has still its own view: it is not raw there.
    rawPane.show(doc.followerFor('other'))
    livePane.show(follower, false, false, 'live')
    expect(page(livePane)).toBe(RENDERED)
    expect(previewShown(follower.state)).toBe(true)
  })

  it('are drawn raw from the first show of a tab whose view is source', () => {
    const doc = open()
    const a = pane()
    a.show(doc.followerFor('one'), false, false, 'source')
    expect(page(a)).toBe(RAW)
  })
})

describe('plain source', () => {
  it('has no preview to switch, so a toggle changes nothing and breaks nothing', () => {
    const doc = open(TEXT, { parser: false })
    const a = pane()
    a.show(doc.followerFor('big'))
    const before = page(a)
    expect(before).toBe('# Titlesome **bold** and `code` here')
    a.setView('source')
    a.setView('live')
    expect(page(a)).toBe(before)
  })
})
