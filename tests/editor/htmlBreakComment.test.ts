// @vitest-environment jsdom
/**
 * `<br>` and HTML comments (Phase 9.2, T23: ISC-1069 to ISC-1072). A `<br>` is drawn as a line break
 * while no selection touches it, and an HTML comment is dim and never hidden. The scan is read as
 * plain data first, then a mounted view shows what the page does with it.
 */
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { htmlSetting } from '@/editor/html'
import { hiddenFor } from '@/editor/livePreview'
import { classes, scanPreview, type PreviewItem } from '@/editor/livePreview/scan'
import { markdownSupport } from '@/editor/markdownSupport'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
import { resetSettings } from '@/lib/settings'
import { mountPreview } from '../helpers/blocks'

const views: EditorView[] = []
beforeEach(() => {
  resetSettings()
  resetSettingsState()
})
afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
  resetSettings()
  resetSettingsState()
})

function stateOf(doc: string, caret: number = doc.length, on = true): EditorState {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.single(caret),
    extensions: [markdownSupport(), on ? htmlSetting : []],
  })
  if (ensureSyntaxTree(state, doc.length, 5000) === null)
    throw new Error('the parse did not finish')
  return state.update({}).state
}

function scan(doc: string, caret: number = doc.length, on = true): PreviewItem[] {
  return scanPreview(stateOf(doc, caret, on), [{ from: 0, to: doc.length }])
}

const breaks = (items: readonly PreviewItem[]): string[] =>
  items.flatMap((item) =>
    item.type === 'break' ? [`${String(item.from)}-${String(item.to)}`] : [],
  )

const comments = (items: readonly PreviewItem[]): string[] =>
  items.flatMap((item) =>
    item.type === 'mark' && item.class === classes.htmlComment
      ? [`${String(item.from)}-${String(item.to)}`]
      : [],
  )

const TAIL = '\n\nend'

describe('<br> is drawn as a line break (ISC-1069)', () => {
  it.each([
    ['<br>', 4],
    ['<br/>', 5],
    ['<br />', 6],
    ['<BR>', 4],
    ['<Br  />', 7],
  ])('draws %s over its own range', (tag, length) => {
    const doc = `one${tag}two${TAIL}`
    expect(breaks(scan(doc))).toEqual([`3-${String(3 + length)}`])
  })

  it('draws a break that carries attributes, as a browser does', () => {
    expect(breaks(scan(`a<br class="x">b${TAIL}`))).toEqual(['1-15'])
  })

  it('draws every break of a paragraph, and keeps a pair around one', () => {
    const doc = `a<br>b<br/>c${TAIL}`
    expect(breaks(scan(doc))).toEqual(['1-5', '6-11'])
    const paired = scan(`<b>a<br>b</b> c${TAIL}`)
    expect(breaks(paired)).toEqual(['4-8'])
    expect(paired.filter((item) => item.type === 'hide')).toHaveLength(2)
  })

  it('does not draw what is not a break: a closing tag, another tag, a longer name, text', () => {
    for (const doc of ['a</br>b', 'a<brx>b', 'a &lt;br&gt; b']) {
      expect(breaks(scan(doc + TAIL))).toEqual([])
    }
  })

  it('is one step for the caret, like the other drawn syntax', () => {
    const doc = `one<br>two${TAIL}`
    const items = scan(doc)
    const ranges: string[] = []
    const set = hiddenFor(items)
    set.between(0, doc.length, (from, to) => {
      ranges.push(`${String(from)}-${String(to)}`)
    })
    expect(ranges).toEqual(['3-7'])
  })
})

describe('a <br> that ends its line is hidden, since the line already breaks (ISC-1069)', () => {
  const hides = (items: readonly PreviewItem[]): string[] =>
    items.flatMap((item) =>
      item.type === 'hide' ? [`${String(item.from)}-${String(item.to)}`] : [],
    )

  it('hides it, with no second break, at a line end, before trailing blanks, and at the end of the text', () => {
    for (const doc of [
      `one<br>
two${TAIL}`,
      `one<br>  
two${TAIL}`,
      `one<br>	
two${TAIL}`,
    ]) {
      const items = scan(doc, doc.length)
      expect(breaks(items)).toEqual([])
      expect(hides(items)).toEqual(['3-7'])
    }
    const last = scan('one<br>', 0)
    expect(breaks(last)).toEqual([])
    expect(hides(last)).toEqual(['3-7'])
  })

  it('keeps a break that has text after it on its line, and treats each <br> of a line by itself', () => {
    const items = scan(`a<br>b<br>
c${TAIL}`)
    expect(breaks(items)).toEqual(['1-5'])
    expect(hides(items)).toEqual(['6-10'])
  })

  it('shows the tag again with the caret on it', () => {
    const doc = `one<br>
two${TAIL}`
    expect(hides(scan(doc, 5))).toEqual([])
    expect(hides(scan(doc, doc.length))).toEqual(['3-7'])
  })
})

describe('the source shows while a selection touches the tag (ISC-1070)', () => {
  const doc = `one<br>two${TAIL}`

  it('draws no break with the caret in the tag or at either edge', () => {
    for (const caret of [3, 5, 7]) expect(breaks(scan(doc, caret))).toEqual([])
    expect(breaks(scan(doc, 0))).toEqual(['3-7'])
    expect(breaks(scan(doc, doc.length))).toEqual(['3-7'])
  })

  it('shows the tag in a mounted view with the caret there, and draws the break with it away', () => {
    const view = mountPreview(doc, doc.length)
    views.push(view)
    const widgets = (): number => view.contentDOM.querySelectorAll('.cm-md-html-br br').length
    expect(widgets()).toBe(1)
    expect(view.contentDOM.textContent).not.toContain('<br>')
    view.dispatch({ selection: { anchor: 5 } })
    expect(widgets()).toBe(0)
    expect(view.contentDOM.textContent).toContain('one<br>two')
    view.dispatch({ selection: { anchor: doc.length } })
    expect(widgets()).toBe(1)
  })
})

describe('an HTML comment is dim and never hidden (ISC-1071)', () => {
  it('marks a comment in a line, a comment over lines, and several in a document', () => {
    expect(comments(scan(`a <!-- x --> b${TAIL}`))).toEqual(['2-12'])
    expect(comments(scan(`<!-- one\ntwo -->${TAIL}`))).toEqual(['0-16'])
    expect(comments(scan(`a <!-- x --> b <!--y-->${TAIL}`))).toEqual(['2-12', '15-23'])
  })

  it('hides nothing of it, however the caret sits', () => {
    const doc = `a <!-- x --> b${TAIL}`
    for (const caret of [0, 5, doc.length]) {
      const items = scan(doc, caret)
      expect(items.some((item) => item.type === 'hide' || item.type === 'break')).toBe(false)
      expect(comments(items)).toEqual(['2-12'])
    }
  })

  it('does not take an unfinished comment, or the text of a code span, for a comment', () => {
    expect(comments(scan(`a <!-- never closed${TAIL}`))).toEqual([])
    expect(comments(scan(`a \`<!-- x -->\` b${TAIL}`))).toEqual([])
  })

  it('is drawn dim in a mounted view', () => {
    const view = mountPreview(`a <!-- note --> b${TAIL}`, 0)
    views.push(view)
    const found = [...view.contentDOM.querySelectorAll('.cm-md-html-comment')]
    expect(found.map((element) => element.textContent).join('')).toBe('<!-- note -->')
  })
})

describe('the HTML switch covers breaks and comments (ISC-1072)', () => {
  it('draws neither with the setting off, and every view follows the switch', () => {
    const doc = `one<br>two <!-- note -->${TAIL}`
    expect(breaks(scan(doc, doc.length, false))).toEqual([])
    expect(comments(scan(doc, doc.length, false))).toEqual([])
    const one = mountPreview(doc, doc.length)
    const two = mountPreview(doc, doc.length)
    views.push(one, two)
    const count = (view: EditorView): number[] => [
      view.contentDOM.querySelectorAll('.cm-md-html-br').length,
      view.contentDOM.querySelectorAll('.cm-md-html-comment').length,
    ]
    expect([count(one), count(two)]).toEqual([
      [1, 1],
      [1, 1],
    ])
    applySettingsText('{"editor": {"html": false}}')
    expect([count(one), count(two)]).toEqual([
      [0, 0],
      [0, 0],
    ])
    expect(one.contentDOM.textContent).toContain('one<br>two <!-- note -->')
    applySettingsText('{}')
    expect([count(one), count(two)]).toEqual([
      [1, 1],
      [1, 1],
    ])
  })
})
