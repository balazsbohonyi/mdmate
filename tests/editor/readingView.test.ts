// @vitest-environment jsdom
/**
 * Reading view in the editor (P9.2-T29, ISC-1108 to ISC-1110, ISC-1114, ISC-1115): a tab in it
 * cannot be edited, shows no syntax wherever the selection is, draws no line numbers, and shows the
 * edits another tab makes. The panes are the real `PaneEditor` the app uses, over one document.
 */
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Document } from '@/documents/document'
import { createState } from '@/editor/create'
import { linkNavigation, type LinkHit } from '@/editor/links'
import { isReading, readingEffect, readingSlot } from '@/editor/readingView'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
import { uniformEndings } from '@/lib/endings'
import { resetSettings } from '@/lib/settings'
import type { OpenedFile } from '@/platform'
import { PaneEditor } from '@/workbench/paneEditor'

const TEXT = '# Title\n\nsome **bold** and `code` here\n\n- [ ] task\n'
const panes: PaneEditor[] = []

beforeAll(() => {
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

beforeEach(() => {
  resetSettings()
  resetSettingsState()
})

afterEach(() => {
  for (const pane of panes.splice(0)) pane.destroy()
  document.body.replaceChildren()
  resetSettings()
  resetSettingsState()
})

function open(text = TEXT): Document {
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
  return new Document(opened, () => undefined)
}

function pane(): PaneEditor {
  const parent = document.createElement('div')
  document.body.append(parent)
  const editor = new PaneEditor(parent)
  panes.push(editor)
  return editor
}

function viewOf(editor: PaneEditor): NonNullable<PaneEditor['view']> {
  if (editor.view === undefined) throw new Error('nothing shown')
  return editor.view
}

const textOf = (editor: PaneEditor): string => viewOf(editor).contentDOM.textContent
const BOLD = TEXT.indexOf('bold')

describe('ISC-1108: nothing in reading view changes the document', () => {
  it('is read-only and not editable, and its editor says so', () => {
    const a = pane()
    a.show(open().followerFor('one'), false, false, 'reading')
    const view = viewOf(a)
    expect(isReading(view.state)).toBe(true)
    expect(view.state.readOnly).toBe(true)
    expect(view.contentDOM.getAttribute('contenteditable')).toBe('false')
    expect(view.dom.classList.contains('cm-reading')).toBe(true)
  })

  it('drops a change a control of a drawn block dispatches, and keeps the document unedited', () => {
    const doc = open()
    const a = pane()
    a.show(doc.followerFor('one'), false, false, 'reading')
    const view = viewOf(a)
    view.dispatch({ changes: { from: 0, insert: 'typed ' }, userEvent: 'input.type' })
    view.dispatch({ changes: { from: 0, to: 1, insert: '' }, userEvent: 'delete' })
    expect(view.state.doc.toString()).toBe(TEXT)
    expect(doc.dirty).toBe(false)
  })

  it('edits as before in live and source view', () => {
    const doc = open()
    const a = pane()
    a.show(doc.followerFor('one'), false, false, 'live')
    viewOf(a).dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' })
    expect(viewOf(a).state.doc.toString()).toBe('x' + TEXT)
    expect(doc.dirty).toBe(true)
    a.setView('reading')
    a.setView('source')
    viewOf(a).dispatch({ changes: { from: 0, insert: 'y' }, userEvent: 'input.type' })
    expect(viewOf(a).state.doc.toString()).toBe('yx' + TEXT)
  })
})

describe('ISC-1109: no syntax shows in reading view', () => {
  it('leaves a bold word drawn as it is under a selection, which live preview would reveal', () => {
    const a = pane()
    const doc = open()
    a.show(doc.followerFor('one'), false, false, 'live')
    viewOf(a).dispatch({ selection: EditorSelection.range(BOLD, BOLD + 2) })
    expect(textOf(a)).toContain('**bold**')

    a.setView('reading')
    expect(textOf(a)).not.toContain('**')
    expect(textOf(a)).toContain('bold')
    viewOf(a).dispatch({ selection: EditorSelection.range(BOLD - 1, BOLD + 3) })
    expect(textOf(a)).not.toContain('**')
    viewOf(a).dispatch({ selection: EditorSelection.cursor(2) })
    expect(textOf(a)).not.toContain('# ')
  })

  it('draws every kind of block as it is under a selection over the whole page', () => {
    const page = [
      '# Head',
      '',
      '```js',
      'let a = 1',
      '```',
      '',
      '| a | b |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      'a [link](u.md), *em*, `code` and $x^2$',
      '',
      '> quote',
      '',
    ].join('\n')
    const a = pane()
    a.show(open(page).followerFor('one'), false, false, 'live')
    viewOf(a).dispatch({ selection: EditorSelection.range(0, page.length) })
    const revealed = textOf(a)
    expect(revealed).toContain('```')

    a.setView('reading')
    viewOf(a).dispatch({ selection: EditorSelection.range(0, page.length) })
    const text = textOf(a)
    for (const syntax of ['```', '|---|', '](u.md)', '`code`', '*em*', '# Head']) {
      expect(text, syntax).not.toContain(syntax)
    }
    expect(viewOf(a).contentDOM.querySelector('table')).not.toBeNull()
    expect(text).toContain('let a = 1')
  })

  it('keeps the selection for when the tab is edited again (ISC-1115)', () => {
    const a = pane()
    a.show(open().followerFor('one'), false, false, 'live')
    viewOf(a).dispatch({ selection: EditorSelection.range(BOLD, BOLD + 4) })
    a.setView('reading')
    a.setView('live')
    expect(viewOf(a).state.selection.main.from).toBe(BOLD)
    expect(viewOf(a).state.selection.main.to).toBe(BOLD + 4)
    expect(textOf(a)).toContain('**bold**')
  })
})

describe('ISC-1110: no line numbers in reading view', () => {
  it('draws the gutter in the other views and takes it away in reading', () => {
    applySettingsText('{"editor": {"lineNumbers": true}}')
    const a = pane()
    a.show(open().followerFor('one'), false, false, 'live')
    expect(viewOf(a).dom.classList.contains('cm-lineNumbersOn')).toBe(true)
    a.setView('reading')
    expect(viewOf(a).dom.classList.contains('cm-lineNumbersOn')).toBe(false)
    a.setView('source')
    expect(viewOf(a).dom.classList.contains('cm-lineNumbersOn')).toBe(true)
  })
})

describe('ISC-1112: a task checkbox in reading view', () => {
  const box = (editor: PaneEditor): HTMLElement => {
    const found = viewOf(editor).contentDOM.querySelector<HTMLElement>('.cm-md-checkbox')
    if (found === null) throw new Error('no checkbox')
    return found
  }

  it('changes nothing in reading view, and flips as before in live view', () => {
    const doc = open()
    const a = pane()
    a.show(doc.followerFor('one'), false, false, 'reading')
    box(a).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(viewOf(a).state.doc.toString()).toBe(TEXT)
    expect(doc.dirty).toBe(false)

    a.setView('live')
    box(a).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(viewOf(a).state.doc.toString()).toContain('- [x] task')
  })
})

describe('ISC-1114: an edit made in another tab shows at once', () => {
  it('reaches a tab in reading view', () => {
    const doc = open()
    const reader = pane()
    const writer = pane()
    reader.show(doc.followerFor('one'), false, false, 'reading')
    writer.show(doc.followerFor('two'), false, false, 'live')
    viewOf(writer).dispatch({ changes: { from: 0, insert: 'NEW ' }, userEvent: 'input.type' })
    expect(viewOf(reader).state.doc.toString()).toBe('NEW ' + TEXT)
    expect(textOf(reader)).toContain('NEW')
    expect(isReading(viewOf(reader).state)).toBe(true)
  })
})

describe('ISC-1112: a plain click follows a link in reading view only', () => {
  function mounted(doc: string, onFollow: (hit: LinkHit) => void, inReading: boolean): EditorView {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({
      state: createState(doc, [readingSlot(), linkNavigation(onFollow)]),
      parent,
    })
    ensureSyntaxTree(view.state, view.state.doc.length, 5000)
    if (inReading) {
      const effect = readingEffect(view.state, true)
      if (effect !== null) view.dispatch({ effects: effect })
    }
    return view
  }

  function click(view: EditorView, pos: number, init: MouseEventInit = {}): MouseEvent {
    view.posAtCoords = () => pos
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
    view.contentDOM.dispatchEvent(event)
    return event
  }

  it('follows the link under a plain click', () => {
    const hits: LinkHit[] = []
    const view = mounted('Go [there](b.md) now.', (hit) => hits.push(hit), true)
    click(view, 5)
    expect(hits.map((hit) => hit.href)).toEqual(['b.md'])
    view.destroy()
  })

  it('leaves a click that ended a selection, and a click away from a link, alone', () => {
    const hits: LinkHit[] = []
    const view = mounted('Go [there](b.md) now.', (hit) => hits.push(hit), true)
    view.dispatch({ selection: EditorSelection.range(3, 8) })
    click(view, 5)
    view.dispatch({ selection: EditorSelection.cursor(0) })
    click(view, 18)
    expect(hits).toEqual([])
    view.destroy()
  })

  it('does not follow it in live or source view', () => {
    const hits: LinkHit[] = []
    const view = mounted('Go [there](b.md) now.', (hit) => hits.push(hit), false)
    click(view, 5)
    expect(hits).toEqual([])
    view.destroy()
  })
})
