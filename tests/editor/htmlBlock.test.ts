// @vitest-environment jsdom
/**
 * HTML blocks drawn as widgets (Phase 9.2, T24: ISC-1074 to ISC-1079). A block is read by the
 * browser's inert parser, copied into plain data through the allowlist, and built into fresh
 * elements. The model is read as data first, then the scan, then a mounted view; the hostile list
 * must come out inert at every step.
 */
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { htmlSetting } from '@/editor/html'
import { readTag } from '@/editor/htmlTag'
import { blockLinkElement, linkFollower } from '@/editor/links'
import { imageContext, imagesMoved, scanBlocks, type BlockItem } from '@/editor/livePreview/blocks'
import { buildHtmlModel, isBalanced, type HtmlNode } from '@/editor/livePreview/blocks/htmlModel'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
import { resetSettings } from '@/lib/settings'
import { blockStateOf, drawn, mountPreview } from '../helpers/blocks'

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

const context = imageContext.of({
  folder: () => '/notes/docs',
  boundary: () => null,
  url: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
})

const same = (address: string): string => address
const model = (source: string): HtmlNode[] | null => buildHtmlModel(source, same)

function items(doc: string, caret: number = doc.length, on = true): BlockItem[] {
  if (!on) applySettingsText('{"editor": {"html": false}}')
  const state = blockStateOf(doc, Math.min(caret, doc.length), [htmlSetting, context])
  return scanBlocks(state, [{ from: 0, to: doc.length }])
}

function mount(doc: string, caret: number = doc.length): EditorView {
  const view = mountPreview(doc, caret, [context])
  views.push(view)
  return view
}

const HEADER = `<div align="center">
  <img src="https://example.com/logo.png" width="96" alt="Logo">
  <h1>Riftle</h1>
  <p>Fast <b>keyboard</b> launcher. <a href="https://example.com/docs">Docs</a></p>
</div>`

describe('the model keeps only what the allowlist lists (ISC-1074)', () => {
  it('reads a README header into elements, text and a picture', () => {
    const nodes = model(HEADER)
    expect(nodes).not.toBeNull()
    const div = nodes?.find((node) => node.type === 'el')
    expect(div).toMatchObject({ type: 'el', tag: 'div', align: 'center' })
    const children = div?.type === 'el' ? div.children : []
    expect(children.some((node) => node.type === 'img')).toBe(true)
    expect(children.some((node) => node.type === 'el' && node.tag === 'h1')).toBe(true)
  })

  it('drops script, style and iframe with their content, and keeps the text of unlisted tags', () => {
    const nodes = model(
      '<div><script>alert(1)</script><style>p{}</style><iframe src="x">frame</iframe>kept <blink>text</blink></div>',
    )
    expect(JSON.stringify(nodes)).not.toMatch(/alert|p\{\}|frame|blink/)
    expect(JSON.stringify(nodes)).toContain('kept ')
    expect(JSON.stringify(nodes)).toContain('text')
  })

  it('never carries style, class, id, target or an event handler', () => {
    const nodes = model(
      '<div style="color:red" class="c" id="i" onclick="x()" onmouseover="y()" target="_blank">t</div>',
    )
    const text = JSON.stringify(nodes)
    for (const word of ['style', 'class', 'onclick', 'onmouseover', 'target', 'color', '"i"'])
      expect(text).not.toContain(word)
  })

  it('reads align only from the tags that take it, and only a known word', () => {
    expect(model('<p align="right">x</p>')?.[0]).toMatchObject({ tag: 'p', align: 'right' })
    expect(model('<center>x</center>')?.[0]).toMatchObject({ tag: 'center', align: 'center' })
    expect(model('<p align="url(javascript:x)">x</p>')?.[0]).toMatchObject({ align: null })
    expect(model('<div><span align="center">x</span></div>')).toMatchObject([
      { children: [{ tag: 'span', align: null }] },
    ])
  })

  it.each([
    ['javascript:alert(1)', null],
    ['JaVa\tScRiPt:alert(1)', null],
    ['data:text/html,x', null],
    ['file:///c:/x', null],
    ['https://example.com/a', 'https://example.com/a'],
    ['http://example.com/a', 'http://example.com/a'],
    ['mailto:a@b.c', 'mailto:a@b.c'],
    ['../docs/x.md', '../docs/x.md'],
    ['#part', '#part'],
    ['//evil.example/x', null],
  ])('reads the link %s as %s', (href, kept) => {
    const nodes = model(`<div><a href="${href}">x</a></div>`)
    const div = nodes?.[0]
    const link = div?.type === 'el' ? div.children[0] : undefined
    expect(link).toMatchObject({ tag: 'a', href: kept })
  })

  it('hands every picture address to the resolver, and keeps the answer, refusal included', () => {
    const asked: string[] = []
    const nodes = buildHtmlModel('<div><img src="a.png"><img src="javascript:x"></div>', (a) => {
      asked.push(a)
      return a.startsWith('javascript') ? null : `ok:${a}`
    })
    expect(asked).toEqual(['a.png', 'javascript:x'])
    const div = nodes?.[0]
    expect(
      div?.type === 'el' ? div.children.map((node) => node.type === 'img' && node.src) : [],
    ).toEqual(['ok:a.png', null])
  })

  it('never reads a <source> or an srcset, so no second address can be chosen', () => {
    const asked: string[] = []
    buildHtmlModel(
      '<picture><source srcset="https://evil.example/x.png 1x"><img src="a.png" srcset="https://evil.example/y.png 2x"></picture>',
      (a) => {
        asked.push(a)
        return a
      },
    )
    expect(asked).toEqual(['a.png'])
  })

  it('reads an <img> the way the single-tag reader does wherever that reader reads it', () => {
    for (const tag of [
      '<img src="a/" />',
      "<img src='a b'>",
      '<img SRC=a.png>',
      '<img src=a.png >',
    ]) {
      const read = readTag(tag)
      const picture = model(tag)?.[0]
      expect(picture?.type).toBe('img')
      expect(read).not.toBeNull()
      if (picture?.type === 'img') expect(picture.address).toBe(read?.attributes.get('src'))
    }
  })

  it('reads an unquoted address as a browser does; the single-tag reader declines it', () => {
    // `<img src=a/>` is src="a/" to a browser, and the single-tag reader leaves it as source.
    expect(readTag('<img src=a/>')).toBeNull()
    expect(model('<img src=a/>')?.[0]).toMatchObject({ type: 'img', address: 'a/' })
  })
})

describe('what stays source (ISC-1075)', () => {
  it('leaves a block whose tags do not balance', () => {
    expect(isBalanced('<div>x')).toBe(false)
    expect(isBalanced('x</div>')).toBe(false)
    expect(isBalanced('<div><p>x</p></div>')).toBe(true)
    expect(isBalanced('<div><p>x</div></p>')).toBe(false)
    expect(model('<div>\n<p>text</p>')).toBeNull()
  })

  it('leaves a block with a structure this version does not draw', () => {
    for (const html of [
      '<div><table><tr><td>x</td></tr></table></div>',
      '<div><ul><li>x</li></ul></div>',
      '<div><blockquote>x</blockquote></div>',
      '<div><pre>x</pre></div>',
    ])
      expect(model(html)).toBeNull()
  })

  it('leaves a block with nothing to see, and one that is too deep or too large', () => {
    expect(model('<div><script>x</script></div>')).toBeNull()
    expect(model('<div> </div>')).toBeNull()
    expect(model('<div>'.repeat(40) + 'x' + '</div>'.repeat(40))).toBeNull()
    expect(model('<div>' + 'x'.repeat(30000) + '</div>')).toBeNull()
  })

  it('draws a rule, a break and a picture as content', () => {
    expect(model('<div><hr></div>')).not.toBeNull()
    expect(model('<div><br></div>')).not.toBeNull()
    expect(model('<div><img src="a.png"></div>')).not.toBeNull()
  })
})

describe('the scan draws a block while no selection touches it (ISC-1076)', () => {
  const doc = `intro\n\n${HEADER}\n\nend`
  const start = doc.indexOf('<div')
  const end = start + HEADER.length

  it('draws one item over the whole lines of the block', () => {
    const found = items(doc, 0)
    const html = found.filter((item) => item.kind === 'html')
    expect(html).toHaveLength(1)
    expect([html[0]?.from, html[0]?.to]).toEqual([start, end])
  })

  it('shows the source while the caret is on or in the block, and draws it again away', () => {
    for (const caret of [start, start + 20, end]) {
      expect(drawn(blockStateOf(doc, caret, htmlSetting))).toEqual([])
    }
    expect(drawn(blockStateOf(doc, 0, htmlSetting))).toEqual([
      `html ${String(start)}-${String(end)}`,
    ])
  })

  it("draws the real Riftle README header and its demo block, each as one block (the owner's example)", () => {
    const readme = [
      '<div align="center">',
      '   <img src="./docs/images/riftle-logo.png" alt="Riftle Launcher logo" width="64" height="64">',
      '   <h1>Riftle Launcher</h1>',
      '</div>',
      '',
      'Riftle Launcher is a minimal Windows launcher.',
      '',
      '<div align="center">',
      '   <img src="./docs/images/riftle-demo.gif" alt="Riftle demo">',
      '</div>',
      '',
      '## Status',
    ].join('\n')
    const html = items(readme, readme.length).filter((item) => item.kind === 'html')
    expect(html).toHaveLength(2)
    expect(html.map((item) => item.source.split('\n').length)).toEqual([4, 3])
    const first = html[0]
    const div = first?.kind === 'html' ? first.nodes.find((node) => node.type === 'el') : undefined
    expect(div?.type === 'el' && div.children.map((node) => node.type)).toEqual([
      'text',
      'img',
      'text',
      'el',
      'text',
    ])
  })

  it('draws nothing with the setting off', () => {
    expect(items(doc, 0, false).filter((item) => item.kind === 'html')).toEqual([])
  })

  it('leaves a div split by a blank line as source, and a block of only <img> lines as pictures', () => {
    // The picture in the middle is a block of its own, drawn as ever; the div around it is not.
    const split = items('<div align="center">\n\n<img src="a.png">\n\n</div>\n\nend', 0)
    expect(split.map((item) => item.kind)).toEqual(['image'])
    // A block of only <img> lines is pictures whatever the switch says (an owner decision).
    const pictures = items('<img src="a.png">\n<img src="b.png">\n\nend', 0, false)
    expect(pictures.map((item) => item.kind)).toEqual(['image', 'image'])
  })

  it('does not take a block that starts after other text on its line', () => {
    expect(items('- <div>x</div>\n\nend', 0)).toEqual([])
  })
})

describe('the widget builds fresh elements from the model only (ISC-1077)', () => {
  const ALLOWED = new Set([
    'class',
    'style',
    'data-href',
    'data-hint',
    'src',
    'alt',
    'decoding',
    'draggable',
    'referrerpolicy',
    'width',
    'height',
  ])

  function block(view: EditorView): HTMLElement {
    const found = view.contentDOM.querySelector<HTMLElement>('.cm-md-html-block')
    if (found === null) throw new Error('no HTML block on the page')
    return found
  }

  it('draws the header: centred div, a heading with the document look, a picture and a link', () => {
    const view = mount(`intro\n\n${HEADER}\n\nend`, 0)
    const root = block(view)
    const div = root.querySelector<HTMLElement>(':scope > div')
    expect(div?.style.textAlign).toBe('center')
    expect(root.querySelector('h1.cm-md-h.cm-md-h1')?.textContent).toBe('Riftle')
    const img = root.querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://example.com/logo.png')
    expect(img?.alt).toBe('Logo')
    expect(root.querySelector('b, .cm-md-strong')?.textContent).toBe('keyboard')
    const link = root.querySelector<HTMLElement>('.cm-md-link')
    expect(link?.dataset.href).toBe('https://example.com/docs')
    expect(link?.getAttribute('href')).toBeNull()
  })

  it('loads a local picture through the folder rules and refuses an address outside them', () => {
    const view = mount(
      '<div>\n<img src="img/a.png">\n<img src="../../../etc/x.png" alt="outside">\n</div>\n\nend',
    )
    const root = block(view)
    const images = Array.from(root.querySelectorAll('img'))
    expect(images).toHaveLength(1)
    expect(images[0]?.getAttribute('src')).toContain('asset://localhost/')
    expect(root.querySelector('.cm-md-image-failed .cm-md-image-label')?.textContent).toBe(
      'outside',
    )
  })

  it('comes out inert for hostile input: no script, frame, handler, style address or navigation', () => {
    const hostile = [
      '<div onclick="alert(1)" style="background:url(https://evil.example/x)" class="x" id="y">',
      '<script>alert(1)</script><iframe src="https://evil.example"></iframe>',
      '<img src="x" onerror="alert(1)" srcset="https://evil.example/a.png 2x" style="width:1px">',
      '<a href="javascript:alert(1)" target="_blank" onclick="x()">link</a>',
      '<h1 onmouseover="x()">head</h1><p style="color:red">para</p>',
      '</div>',
    ].join('\n')
    const drawnRoot = block(mount(`${hostile}\n\nend`))
    expect(drawnRoot.querySelector('script, iframe, object, embed, form, style')).toBeNull()
    for (const element of Array.from(drawnRoot.querySelectorAll('*'))) {
      for (const name of element.getAttributeNames()) {
        expect(ALLOWED.has(name), `${element.tagName} has ${name}`).toBe(true)
        expect(name.startsWith('on')).toBe(false)
      }
      const style = element.getAttribute('style') ?? ''
      expect(style).not.toMatch(/url\(|expression/i)
    }
    expect(drawnRoot.querySelector('[href]')).toBeNull()
    expect(drawnRoot.querySelector('[data-href]')).toBeNull()
    expect(drawnRoot.querySelector('img')?.hasAttribute('srcset')).toBe(false)
  })
})

describe('pressing the block and following a link (ISC-1078)', () => {
  function press(target: Element, init: MouseEventInit = {}): void {
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, ...init }))
  }

  it('puts the caret at the start of the block, which shows the source', () => {
    const doc = `intro\n\n${HEADER}\n\nend`
    const view = mount(doc, 0)
    const root = view.contentDOM.querySelector('.cm-md-html-block')
    expect(root).not.toBeNull()
    if (root === null) return
    press(root.querySelector('h1') ?? root)
    expect(view.state.selection.main.head).toBe(doc.indexOf('<div'))
    expect(view.contentDOM.querySelector('.cm-md-html-block')).toBeNull()
  })

  it('follows a link on Ctrl+click only, as a Markdown link does', () => {
    const follow = vi.fn()
    const view = mountPreview(`${HEADER}\n\nend`, HEADER.length + 3, [
      context,
      linkFollower.of(follow),
    ])
    views.push(view)
    const link = view.contentDOM.querySelector('.cm-md-link[data-href]')
    expect(link).not.toBeNull()
    if (link === null) return
    press(link, { ctrlKey: true })
    expect(follow).toHaveBeenCalledTimes(1)
    expect(follow.mock.calls[0]?.[0]).toMatchObject({ href: 'https://example.com/docs' })
    // A plain click only moves the caret into the source.
    press(link)
    expect(follow).toHaveBeenCalledTimes(1)
  })
})

describe('pictures follow the folder (ISC-1077)', () => {
  it('loads a relative picture from the new folder when told the folder moved', () => {
    let folder = '/data/drafts/1'
    const moving = imageContext.of({
      folder: () => folder,
      boundary: () => null,
      url: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
    })
    const view = mountPreview('<div>\n<img src="assets/a.png">\n</div>\n\nend', 40, [moving])
    views.push(view)
    const src = (): string =>
      decodeURIComponent(
        (view.contentDOM.querySelector('.cm-md-html-block img')?.getAttribute('src') ?? '').replace(
          'asset://localhost/',
          '',
        ),
      )
    expect(src()).toBe('/data/drafts/1/assets/a.png')
    folder = '/notes/docs'
    view.dispatch({ effects: imagesMoved.of(null) })
    expect(src()).toBe('/notes/docs/assets/a.png')
  })
})

describe('the switch (ISC-1079)', () => {
  it('draws no block with the setting off, and both views follow it both ways', () => {
    const doc = `${HEADER}\n\nend`
    const a = mount(doc, doc.length)
    const b = mount(doc, doc.length)
    expect(a.contentDOM.querySelector('.cm-md-html-block')).not.toBeNull()
    applySettingsText('{"editor": {"html": false}}')
    for (const view of [a, b]) {
      expect(view.contentDOM.querySelector('.cm-md-html-block')).toBeNull()
    }
    applySettingsText('{}')
    for (const view of [a, b]) {
      expect(view.contentDOM.querySelector('.cm-md-html-block')).not.toBeNull()
    }
  })
})

describe('a fold draws as a native details element (ISC-1081)', () => {
  const FOLD = '<details>\n<summary>Title</summary>\nBody with <b>bold</b>.\n</details>'

  it('reads details and summary, and the open flag', () => {
    const nodes = model(FOLD)
    expect(nodes?.[0]).toMatchObject({ tag: 'details', open: false })
    expect(model('<details open><summary>t</summary>x</details>')?.[0]).toMatchObject({
      open: true,
    })
  })

  it('draws a closed fold, and an open one, from one block each', () => {
    const view = mount(`${FOLD}\n\n<details open>\n<summary>Open</summary>\nx\n</details>\n\nend`)
    const folds = Array.from(view.contentDOM.querySelectorAll('details'))
    expect(folds.map((fold) => fold.open)).toEqual([false, true])
    expect(folds[0]?.querySelector('summary')?.textContent).toBe('Title')
  })

  it('leaves a fold with its body after a blank line as source', () => {
    const doc = '<details>\n<summary>Split</summary>\n\nBody.\n\n</details>\n\nend'
    expect(items(doc).filter((item) => item.kind === 'html')).toEqual([])
  })

  it('keeps the focus in the editor and the caret where it was on a press on its title', () => {
    const doc = `${FOLD}\n\nend`
    const view = mount(doc)
    const caret = view.state.selection.main.head
    const summary = view.contentDOM.querySelector('summary')
    expect(summary).not.toBeNull()
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    summary?.dispatchEvent(press)
    // Not prevented, the browser would move the focus to the summary, and typing would go nowhere.
    expect(press.defaultPrevented).toBe(true)
    expect(view.state.selection.main.head).toBe(caret)
    expect(view.contentDOM.querySelector('details')).not.toBeNull()
  })

  it('keeps a fold open while the text elsewhere is edited', () => {
    const doc = `${FOLD}\n\nend`
    const view = mount(doc)
    const fold = view.contentDOM.querySelector('details')
    if (fold === null) throw new Error('no fold')
    fold.open = true
    view.dispatch({ changes: { from: doc.length, insert: ' more' } })
    expect(view.contentDOM.querySelector('details')).toBe(fold)
    expect(fold.open).toBe(true)
  })
})

describe('a block in a list item keeps the item indent (ISC-1082)', () => {
  const doc =
    '- First\n\n  <div align="center">\n    <p>Under the item.</p>\n  </div>\n\n- Second\n\nend'

  it('draws one item with the indent, away from the caret', () => {
    const html = items(doc, doc.length).filter((item) => item.kind === 'html')
    expect(html).toHaveLength(1)
    expect(html[0]?.kind === 'html' && html[0].indent + html[0].shift).not.toBe('')
  })

  it('is drawn after an invisible copy of the indent, and gives way to its source', () => {
    const view = mount(doc)
    const shell = view.contentDOM.querySelector('.cm-md-table-indented')
    expect(
      shell?.querySelector(':scope > .cm-md-table-indent')?.textContent?.length,
    ).toBeGreaterThan(0)
    expect(shell?.querySelector(':scope > .cm-md-html-block p')?.textContent).toBe(
      'Under the item.',
    )
  })

  it('makes the gap the width of the marker of the item and the space after it, so the block starts where the text of the item does', () => {
    const view = mount(doc)
    const gap = view.contentDOM.querySelector('.cm-md-table-indented > .cm-md-table-indent')
    const stand = gap?.querySelector('.cm-md-indent-marker')
    // A bullet is drawn as an en dash: the gap holds one (hidden with the rest of the gap), then the space.
    expect(stand?.textContent).toBe('–')
    expect(gap?.textContent).toBe('– ')
  })

  it('does the same for the number of an ordered item', () => {
    const ordered = `1. First

   <div>
     <p>Under it.</p>
   </div>

end`
    const view = mount(ordered)
    const gap = view.contentDOM.querySelector('.cm-md-table-indented > .cm-md-table-indent')
    expect(gap?.querySelector('.cm-md-indent-marker')?.textContent).toBe('1.')
    // The gap is as many columns as the blanks it stands for: the marker, its space and the blank typed past them.
    expect(gap?.textContent).toBe('1. ')
  })

  it('keeps the typed blanks where the text of the item starts earlier than the block', () => {
    const wide = `- First

     <div>
       <p>Far in.</p>
     </div>

end`
    const view = mount(wide)
    const gap = view.contentDOM.querySelector('.cm-md-table-indented > .cm-md-table-indent')
    expect(gap?.textContent).toBe('– ' + ' '.repeat(3))
  })

  it('does not take a block that starts after the list marker', () => {
    expect(items('- <div>x</div>\n\nend').filter((item) => item.kind === 'html')).toEqual([])
  })
})

describe('a vertical step does not jump over an HTML block (ISC-1084)', () => {
  const doc = 'above\n\n<div align="center">\n<p>x</p>\n</div>\n\nbelow'
  const start = doc.indexOf('<div')
  const end = doc.indexOf('</div>') + '</div>'.length
  const select = { userEvent: 'select' } as const

  it('sends a step down onto the first line of the block, which shows its source', () => {
    const state = blockStateOf(doc, start - 1, htmlSetting)
    expect(drawn(state)).toEqual([`html ${String(start)}-${String(end)}`])
    const stepped = state.update({ selection: { anchor: end + 1 }, ...select }).state
    expect(stepped.selection.main.head).toBe(start)
    expect(drawn(stepped)).toEqual([])
  })

  it('sends a step up onto the last line of the block', () => {
    const state = blockStateOf(doc, end + 1, htmlSetting)
    const stepped = state.update({ selection: { anchor: start - 1 }, ...select }).state
    expect(stepped.selection.main.head).toBe(end)
  })
})

describe('the pointer cursor over a link in an HTML block (polish after the owner review)', () => {
  it('knows a link drawn in an HTML block, and nothing else in it', () => {
    const view = mount(
      '<div>\n  <p>See <a href="https://example.com">here</a> and <b>bold</b>.</p>\n</div>\n\nend',
    )
    const link = view.contentDOM.querySelector('.cm-md-html-block [data-href]')
    expect(link).not.toBeNull()
    expect(blockLinkElement(link)).toBe(true)
    expect(blockLinkElement(view.contentDOM.querySelector('.cm-md-html-block b'))).toBe(false)
    expect(blockLinkElement(null)).toBe(false)
  })
})
