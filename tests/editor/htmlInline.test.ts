// @vitest-environment jsdom
/**
 * Inline HTML pairs (Phase 9.2, T22: ISC-1062 to ISC-1066). `<mark>TODO:</mark>` and the other
 * phrasing tags the allowlist lists are drawn over their text with the tags hidden, until a
 * selection touches the pair; anything that is not a pair, or not listed, stays source. The scan is
 * read as plain data first, then a mounted view shows what the page does with it.
 */
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { htmlSetting } from '@/editor/html'
import { linkAt } from '@/editor/links'
import { classes, scanPreview, type PreviewItem } from '@/editor/livePreview/scan'
import { isLinkTarget } from '@/editor/htmlAllowlist'
import { pairTags, type PlacedTag } from '@/editor/livePreview/htmlInline'
import { readTag } from '@/editor/htmlTag'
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

function stateOf(doc: string, caret: number = doc.length): EditorState {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.single(caret),
    extensions: [markdownSupport(), htmlSetting],
  })
  if (ensureSyntaxTree(state, doc.length, 5000) === null)
    throw new Error('the parse did not finish')
  return state.update({}).state
}

function scan(doc: string, caret: number = doc.length): PreviewItem[] {
  return scanPreview(stateOf(doc, caret), [{ from: 0, to: doc.length }])
}

/**
 * The marks and hidden ranges of a scan as `class from-to` and `hide from-to`, in text order. The code
 * look of a tag that shows as text is left out here (`sourceOf` reads it): what these tests read is
 * what is drawn and what is hidden.
 */
function seen(items: readonly PreviewItem[]): string[] {
  return items
    .flatMap((item) =>
      item.type === 'mark' && item.class !== classes.htmlSource
        ? [`${item.class} ${String(item.from)}-${String(item.to)}`]
        : item.type === 'hide'
          ? [`hide ${String(item.from)}-${String(item.to)}`]
          : [],
    )
    .sort((a, b) => Number(/(\d+)-/.exec(a)?.[1]) - Number(/(\d+)-/.exec(b)?.[1]))
}

const TAIL = '\n\nend'

/** The ranges of tags that show as text, in the code look, as `from-to`. */
function sourceOf(items: readonly PreviewItem[]): string[] {
  return items.flatMap((item) =>
    item.type === 'mark' && item.class === classes.htmlSource
      ? [`${String(item.from)}-${String(item.to)}`]
      : [],
  )
}

describe('a pair is drawn over its text with the tags hidden (ISC-1062)', () => {
  it('marks <mark>TODO:</mark> in a line and hides both tags', () => {
    const doc = `say <mark>TODO:</mark> now${TAIL}`
    expect(seen(scan(doc))).toEqual(['hide 4-10', `${classes.htmlMark} 10-15`, 'hide 15-22'])
  })

  it('draws a pair at the very start of a line, which the parser still reads as a paragraph', () => {
    const doc = `<mark>TODO:</mark> now${TAIL}`
    expect(seen(scan(doc))).toEqual(['hide 0-6', `${classes.htmlMark} 6-11`, 'hide 11-18'])
  })

  it.each([
    ['b', classes.strong],
    ['strong', classes.strong],
    ['i', classes.emphasis],
    ['em', classes.emphasis],
    ['cite', classes.emphasis],
    ['dfn', classes.emphasis],
    ['var', classes.emphasis],
    ['s', classes.strike],
    ['strike', classes.strike],
    ['del', classes.strike],
    ['u', classes.htmlUnderline],
    ['ins', classes.htmlUnderline],
    ['kbd', classes.htmlKbd],
    ['mark', classes.htmlMark],
    ['sub', classes.htmlSub],
    ['sup', classes.htmlSup],
    ['small', classes.htmlSmall],
    ['abbr', classes.htmlAbbr],
    ['q', classes.htmlQuote],
    ['code', classes.code],
    ['tt', classes.code],
    ['samp', classes.code],
  ])('draws <%s> with its own look', (name, look) => {
    const doc = `a <${name}>x</${name}> b${TAIL}`
    const open = 4 + name.length
    expect(seen(scan(doc))).toEqual([
      'hide 2-' + String(open),
      `${look} ${String(open)}-${String(open + 1)}`,
      `hide ${String(open + 1)}-${String(open + 1 + name.length + 3)}`,
    ])
  })

  it.each(['span', 'time', 'bdo'])('hides the tags of <%s> and adds no look', (name) => {
    const doc = `a <${name}>x</${name}> b${TAIL}`
    expect(seen(scan(doc)).map((entry) => entry.split(' ')[0])).toEqual(['hide', 'hide'])
  })

  it('draws a pair inside a heading, inside emphasis, and with Markdown inside it', () => {
    expect(seen(scan(`# a <mark>x</mark>${TAIL}`))).toContain(`${classes.htmlMark} 10-11`)
    expect(seen(scan(`*<b>x</b>*${TAIL}`))).toContain(`${classes.strong} 4-5`)
    expect(seen(scan(`<mark>a **b** c</mark> d${TAIL}`))).toContain(`${classes.htmlMark} 6-15`)
  })

  it('nests pairs and lets one run over a line break inside a paragraph, hiding a line at a time', () => {
    const nested = `<b><i>x</i></b> y${TAIL}`
    expect(new Set(seen(scan(nested)))).toEqual(
      new Set([
        'hide 0-3',
        `${classes.strong} 3-11`,
        'hide 3-6',
        `${classes.emphasis} 6-7`,
        'hide 7-11',
        'hide 11-15',
      ]),
    )
    const wrapped = `a <mark>one\ntwo</mark> b${TAIL}`
    const items = scan(wrapped)
    expect(seen(items).filter((entry) => entry.startsWith(classes.htmlMark))).toEqual([
      `${classes.htmlMark} 8-15`,
    ])
    for (const item of items) {
      if (item.type !== 'hide') continue
      expect(wrapped.slice(item.from, item.to)).not.toContain('\n')
    }
  })
})

describe('the tags show while a selection touches the pair (ISC-1063)', () => {
  const doc = `say <mark>TODO:</mark> now${TAIL}`

  it('keeps the look and shows the tags with the caret inside, at either edge, or in a selection', () => {
    for (const caret of [4, 10, 12, 15, 22]) {
      expect(seen(scan(doc, caret))).toEqual([`${classes.htmlMark} 10-15`])
    }
    const state = EditorState.create({
      doc,
      selection: EditorSelection.single(0, 6),
      extensions: [markdownSupport(), htmlSetting],
    })
    ensureSyntaxTree(state, doc.length, 5000)
    expect(seen(scanPreview(state.update({}).state, [{ from: 0, to: doc.length }]))).toEqual([
      `${classes.htmlMark} 10-15`,
    ])
  })

  it('hides them again with the caret elsewhere', () => {
    expect(seen(scan(doc, 2))).toHaveLength(3)
    expect(seen(scan(doc, doc.length))).toHaveLength(3)
  })
})

describe('only a pair of a listed tag is drawn, and nothing else is ever hidden (ISC-1064)', () => {
  it.each([
    ['an opening tag with no partner', `a <mark>x b${TAIL}`],
    ['a closing tag with no partner', `a x</mark> b${TAIL}`],
    ['a tag that is not listed', `a <foo>x</foo> b${TAIL}`],
    ['a tag that goes with its content', `a <script>x</script> b${TAIL}`],
    ['a layout tag in a line', `a <div>x</div> b${TAIL}`],
    ['a self-closing tag', `a <span/>x b${TAIL}`],
    ['a pair with nothing between its tags', `a <b></b> b${TAIL}`],
    ['a tag with a quote left open', `a <b title="x>y</b> b${TAIL}`],
  ])('leaves %s as source', (_label, doc) => {
    expect(seen(scan(doc))).toEqual([])
  })

  it('pairs a closing tag with the nearest open one and leaves what was opened in between', () => {
    const doc = `<b><i>x</b> y${TAIL}`
    // The <b> pairs with the </b> and the <i> opened inside it stays source, text and all.
    expect(seen(scan(doc))).toEqual(['hide 0-3', `${classes.strong} 3-7`, 'hide 7-11'])
  })

  it('does not draw a line that holds only a tag, which the parser makes an HTML block', () => {
    expect(seen(scan(`<mark>\nx\n</mark>${TAIL}`))).toEqual([])
  })

  it('pairs by the allowlist, in the order the tags come (the pairer on its own)', () => {
    const placed = (text: string): PlacedTag[] => {
      const tags: PlacedTag[] = []
      for (const match of text.matchAll(/<[^>]*>/g)) {
        const tag = readTag(match[0])
        if (tag !== null) tags.push({ from: match.index, to: match.index + match[0].length, tag })
      }
      return tags
    }
    const names = (text: string): string[] => pairTags(placed(text)).map((pair) => pair.name)
    expect(names('<b><i>x</i></b>')).toEqual(['i', 'b'])
    expect(names('<b><i>x</b></i>')).toEqual(['b'])
    expect(names('<b>x</i>')).toEqual([])
    expect(names('<b><b>x</b></b>')).toEqual(['b', 'b'])
    expect(names('<B>x</b>')).toEqual(['b'])
    expect(names('<div><b>x</b></div>')).toEqual(['b'])
  })
})

describe('an <a href> pair is a link that opens as a Markdown link does (ISC-1065)', () => {
  it('styles an address a Markdown link would open, and nothing else', () => {
    for (const href of [
      'https://a.test/x',
      'http://a.test',
      'mailto:a@b.test',
      './docs/a.md',
      '#top',
    ]) {
      expect(isLinkTarget(href)).toBe(true)
    }
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,x',
      'file:///c:/x',
      '//evil.test/x',
      '',
      '  ',
      // A browser drops tabs and line breaks inside an address, and control characters around it.
      'java\tscript:x',
      'java\nscript:x',
      '\u0001javascript:x',
      ' JaVaScRiPt:x',
    ]) {
      expect(isLinkTarget(href)).toBe(false)
    }
    const good = `see <a href="https://a.test">the docs</a> now${TAIL}`
    expect(seen(scan(good))).toContain(`${classes.link} 29-37`)
    const bad = `see <a href="javascript:alert(1)">the docs</a> now${TAIL}`
    expect(seen(scan(bad)).some((entry) => entry.startsWith(classes.link))).toBe(false)
    // The tags still go, as GitHub keeps the text and drops the address.
    expect(seen(scan(bad)).filter((entry) => entry.startsWith('hide'))).toHaveLength(2)
  })

  it('answers Ctrl+click on the text, with the address, and on nothing outside the pair', () => {
    const doc = `see <a href="https://a.test/x">the docs</a> now${TAIL}`
    const state = stateOf(doc)
    const text = doc.indexOf('the docs')
    expect(linkAt(state, text + 2)?.href).toBe('https://a.test/x')
    expect(linkAt(state, 1)).toBeNull()
    expect(linkAt(state, doc.indexOf(' now') + 2)).toBeNull()
    const refused = stateOf(`p <a href="javascript:x">y</a> z${TAIL}`)
    expect(linkAt(refused, 25)).toBeNull()
  })
})

describe('the HTML switch (ISC-1066)', () => {
  it('draws nothing with the setting off, and every view follows the switch as it is flipped', () => {
    const doc = `say <mark>TODO:</mark> now${TAIL}`
    const one = mountPreview(doc, doc.length)
    const two = mountPreview(doc, doc.length)
    views.push(one, two)
    const text = (view: EditorView): string => view.contentDOM.textContent ?? ''
    const marks = (view: EditorView): number =>
      view.contentDOM.querySelectorAll('.cm-md-html-mark').length
    expect([marks(one), marks(two)]).toEqual([1, 1])
    expect(text(one)).toContain('say TODO: now')
    applySettingsText('{"editor": {"html": false}}')
    expect([marks(one), marks(two)]).toEqual([0, 0])
    expect(text(one)).toContain('say <mark>TODO:</mark> now')
    expect(seen(scanPreview(stateOf(doc), [{ from: 0, to: doc.length }]))).toEqual([])
    applySettingsText('{}')
    expect([marks(one), marks(two)]).toEqual([1, 1])
    expect(text(two)).toContain('say TODO: now')
  })

  it('shows the source when the caret enters the pair in a mounted view, and hides it again', () => {
    const doc = `say <mark>TODO:</mark> now${TAIL}`
    const view = mountPreview(doc, doc.length)
    views.push(view)
    expect(view.contentDOM.textContent).toContain('say TODO: now')
    view.dispatch({ selection: { anchor: 12 } })
    expect(view.contentDOM.textContent).toContain('say <mark>TODO:</mark> now')
    view.dispatch({ selection: { anchor: doc.length } })
    expect(view.contentDOM.textContent).toContain('say TODO: now')
  })
})

describe('HTML source is code, and a title is a hint (polish after the owner review)', () => {
  it('gives the tags of a pair no code look while they are hidden, and the code look while they show', () => {
    const doc = `say <mark>TODO:</mark> now${TAIL}`
    expect(sourceOf(scan(doc, doc.length))).toEqual([])
    expect(sourceOf(scan(doc, 12))).toEqual(['4-10', '15-22'])
  })

  it('gives a tag with no partner and a tag that is not listed the code look', () => {
    const doc = `a <mark>x and <blink>y</blink>${TAIL}`
    expect(sourceOf(scan(doc))).toEqual(['2-8', '14-21', '22-30'])
  })

  it('gives a pair of tags with nothing between them the code look', () => {
    expect(sourceOf(scan(`a <b></b> c${TAIL}`))).toEqual(['2-5', '5-9'])
  })

  it('gives the lines of an HTML block and of a comment on its own lines the code line look', () => {
    const doc = '<div>\ntext\n</div>\n\n<!-- a\nb -->\n\nend'
    const lines = scan(doc).flatMap((item) =>
      item.type === 'line' && item.class === classes.htmlSourceLine ? [item.from] : [],
    )
    expect(lines).toEqual([0, 6, 11, 19, 26])
  })

  it('carries the title of a pair as the hover hint over its text, and nothing without one', () => {
    const doc = `an <abbr title="HyperText Markup Language">HTML</abbr> file${TAIL}`
    const hint = (text: string): string[] =>
      scan(text).flatMap((item) =>
        item.type === 'mark' && item.hint !== undefined ? [item.hint] : [],
      )
    expect(hint(doc)).toEqual(['HyperText Markup Language'])
    expect(hint(`an <abbr>HTML</abbr> file${TAIL}`)).toEqual([])
  })
})
