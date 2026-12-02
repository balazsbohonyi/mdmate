// @vitest-environment jsdom
/**
 * Math in live preview (Phase 9.2, T4: ISC-967 to ISC-976). `$…$` and display math draw as
 * formulas while no selection touches them, and show their source when one does. The data layers
 * are read without a view (`scanPreview`, `scanBlocks`); the page is read in a jsdom view with
 * KaTeX loaded. jsdom has no layout, so the look in the real window is the owner's claim
 * (ISC-976, ISC-977) and the network log is ISC-973's.
 */
import { EditorSelection, EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createState, createView } from '@/editor/create'
import {
  blocksOf,
  scanBlocks,
  type MathBlockItem,
  type TableItem,
} from '@/editor/livePreview/blocks'
import { scanPreview, type MathItem } from '@/editor/livePreview/scan'
import { loadKatex, mathEnabled, refreshMath } from '@/editor/math'
import { withSourceEndings } from '@/editor/sourceCopy'
import { SETTING_ROWS } from '@/features/settings/rows'
import { isToggleOn } from '@/features/settings/quick'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
import { DEFAULT_SETTINGS, resetSettings, settings } from '@/lib/settings'
import { SETTING_DEFS } from '@/lib/settingsFile'
import { blockStateOf, drawn, mountPreview } from '../helpers/blocks'

beforeAll(async () => {
  await loadKatex()
})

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
function mount(doc: string, caret: number): EditorView {
  const view = mountPreview(doc, caret)
  views.push(view)
  return view
}

/** The inline formulas the preview layer draws over the whole document, for this selection. */
function inline(doc: string, caret: number | [number, number]): MathItem[] {
  const state = blockStateOf(doc, caret)
  return scanPreview(state, [{ from: 0, to: doc.length }]).filter(
    (item): item is MathItem => item.type === 'math',
  )
}

const mathOf = (view: EditorView): Element[] => [...view.dom.querySelectorAll('.cm-md-math')]

describe('inline math (ISC-967)', () => {
  const DOC = 'Euler said $e^{i\\pi}+1=0$ and left.\n'
  const FROM = DOC.indexOf('$e')
  const TO = DOC.indexOf('0$') + 2
  const AT_END = DOC.length - 1

  it('is drawn with the caret away, one item for the whole `$…$`', () => {
    const [item, ...rest] = inline(DOC, AT_END)
    expect(rest).toEqual([])
    expect(item).toMatchObject({ from: FROM, to: TO, tex: 'e^{i\\pi}+1=0' })
    expect(inline(DOC, 0)).toHaveLength(1)
  })

  it('is source when the caret is at either edge, or inside', () => {
    for (const caret of [FROM, FROM + 1, Math.round((FROM + TO) / 2), TO - 1, TO])
      expect(inline(DOC, caret), `caret ${String(caret)}`).toEqual([])
    expect(inline(DOC, FROM - 1)).toHaveLength(1)
    expect(inline(DOC, TO + 1)).toHaveLength(1)
  })

  it('is source while a selection touches it, even one that only reaches the edge', () => {
    expect(inline(DOC, [0, FROM])).toEqual([])
    expect(inline(DOC, [TO, DOC.length])).toEqual([])
    expect(inline(DOC, [0, FROM - 1])).toHaveLength(1)
  })

  it('draws a KaTeX formula in the page, and the source comes back at the caret', () => {
    const view = mount(DOC, AT_END)
    const [host] = mathOf(view)
    expect(host?.querySelector('.katex')).not.toBeNull()
    expect(host?.classList.contains('cm-md-math-error')).toBe(false)
    view.dispatch({ selection: { anchor: FROM + 2 } })
    expect(mathOf(view)).toEqual([])
    expect(view.dom.textContent).toContain('$e^{i\\pi}+1=0$')
  })

  it('draws every formula of a line, and none of the dollar signs that are not math', () => {
    const doc = 'It costs $5 and $a$ plus $b$ but not \\$c$.\n'
    expect(inline(doc, doc.length - 1).map((item) => item.tex)).toEqual(['a', 'b'])
  })

  it('draws math in a heading, a link text and emphasis', () => {
    const doc = '# Title $x$\n\n*em $y$ em* and [link $z$](http://a.test)\n'
    expect(inline(doc, doc.length - 1).map((item) => item.tex)).toEqual(['x', 'y', 'z'])
  })
})

describe('display math (ISC-968)', () => {
  const ONE = '$$x^2 + y^2 = z^2$$'
  const BLOCK = '$$\n\\int_0^1 x\\,dx\n$$'
  const FENCE = '```math\na = b\n```'
  const DOC = `before\n\n${ONE}\n\n${BLOCK}\n\n${FENCE}\n\nafter\n`
  const spans = [ONE, BLOCK, FENCE].map((text) => {
    const from = DOC.indexOf(text)
    return { from, to: from + text.length }
  })
  const AWAY = DOC.length - 1
  const names = (state: EditorState): string[] => drawn(state)

  it('draws each of the three forms with the selection away', () => {
    expect(names(blockStateOf(DOC, AWAY))).toEqual(
      spans.map((span) => `math ${String(span.from)}-${String(span.to)}`),
    )
  })

  it('reads the formula without its delimiters', () => {
    const items = scanBlocks(blockStateOf(DOC, AWAY), [{ from: 0, to: DOC.length }]).filter(
      (item): item is MathBlockItem => item.kind === 'math',
    )
    expect(items.map((item) => item.tex.trim())).toEqual([
      'x^2 + y^2 = z^2',
      '\\int_0^1 x\\,dx',
      'a = b',
    ])
  })

  it('shows the source of the one block a selection touches, edges included, and no other', () => {
    spans.forEach((span, index) => {
      for (const caret of [span.from, span.from + 3, span.to]) {
        const shown = names(blockStateOf(DOC, caret))
        const rest = spans
          .filter((_, other) => other !== index)
          .map((other) => `math ${String(other.from)}-${String(other.to)}`)
        expect(shown, `caret ${String(caret)}`).toEqual(rest)
      }
    })
  })

  it('does not draw one that has no closing line', () => {
    const doc = 'a\n\n$$\nx^2\n\nb\n'
    expect(drawn(blockStateOf(doc, 0))).toEqual([])
  })

  it('draws a block in the page: a KaTeX display formula that gives way to its source', () => {
    const view = mount(DOC, AWAY)
    expect(view.dom.querySelectorAll('.cm-md-math-block .katex-display')).toHaveLength(3)
    view.dispatch({ selection: { anchor: spans[1]!.from + 4 } })
    expect(view.dom.querySelectorAll('.cm-md-math-block')).toHaveLength(2)
    expect(view.dom.textContent).toContain('\\int_0^1 x\\,dx')
  })
})

describe('display math in a list item and a block quote (ISC-969)', () => {
  const DOC = [
    '- item',
    '',
    '  $$',
    '  x^2',
    '  $$',
    '',
    '> quoted',
    '>',
    '> $$',
    '> y^2',
    '> $$',
    '',
    'after',
    '',
  ].join('\n')
  const AWAY = DOC.length - 1

  it('draws both, with the formula read without the quote marks', () => {
    const state = blockStateOf(DOC, AWAY)
    const items = scanBlocks(state, [{ from: 0, to: DOC.length }]).filter(
      (item): item is MathBlockItem => item.kind === 'math',
    )
    expect(items.map((item) => [item.tex.trim(), item.quotes])).toEqual([
      ['x^2', 0],
      ['y^2', 1],
    ])
    expect(items[0]?.indent).toBe('  ')
    expect(drawn(state)).toHaveLength(2)
  })

  it('shows the source of the one the caret touches', () => {
    expect(drawn(blockStateOf(DOC, DOC.indexOf('x^2')))).toHaveLength(1)
    expect(drawn(blockStateOf(DOC, DOC.indexOf('y^2')))).toHaveLength(1)
  })

  it('puts the quote bar and the item indent on the widget', () => {
    const view = mount(DOC, AWAY)
    const blocks = [...view.dom.querySelectorAll('.cm-md-math-block')]
    expect(blocks).toHaveLength(2)
    expect(blocks[0]?.querySelector('.cm-md-table-indent')?.textContent).toBe('  ')
    expect(blocks[0]?.classList.contains('cm-md-math-quoted')).toBe(false)
    expect(blocks[1]?.classList.contains('cm-md-math-quoted')).toBe(true)
  })

  it('leaves a block it cannot keep the surroundings of as source', () => {
    // A list marker on the opening line would be lost with the line; a list in a quote has two prefixes.
    const marker = '- $$\n  x\n  $$\n\nafter\n'
    expect(drawn(blockStateOf(marker, marker.length - 1))).toEqual([])
    const mixed = '> - a\n>\n>   $$\n>   x\n>   $$\n\nafter\n'
    expect(drawn(blockStateOf(mixed, mixed.length - 1))).toEqual([])
  })
})

describe('inline math in a table cell (ISC-970)', () => {
  const TABLE = '| a | b |\n|---|---|\n| $x^2$ | plain |\n| 3 | $y$ |'
  const DOC = `before\n\n${TABLE}\n\nafter\n`

  it('reads the formula as a piece of the cell', () => {
    const state = blockStateOf(DOC, DOC.length - 1)
    const [table] = scanBlocks(state, [{ from: 0, to: DOC.length }]).filter(
      (item): item is TableItem => item.kind === 'table',
    )
    expect(table?.model.rows[0]?.[0]?.runs).toEqual([{ type: 'math', tex: 'x^2' }])
    expect(table?.model.rows[1]?.[1]?.runs).toEqual([{ type: 'math', tex: 'y' }])
  })

  it('draws it in the page', () => {
    const view = mount(DOC, DOC.length - 1)
    expect(view.dom.querySelectorAll('.cm-md-table td .cm-md-math .katex')).toHaveLength(2)
  })

  it('is source with the math switched off', () => {
    applySettingsText('{"editor": {"math": false}}')
    const view = mount(DOC, DOC.length - 1)
    expect(view.dom.querySelector('.cm-md-math')).toBeNull()
    expect(view.dom.textContent).toContain('$x^2$')
  })
})

describe('pressing a drawn formula (ISC-971)', () => {
  const press = (target: Element): void => {
    target.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
    )
  }

  it('puts the caret in the source of inline math, just inside its first dollar', () => {
    const doc = 'a $x^2$ b\n'
    const view = mount(doc, doc.length - 1)
    const [host] = mathOf(view)
    if (host === undefined) throw new Error('no formula drawn')
    press(host)
    expect(view.state.selection.main.head).toBe(doc.indexOf('$') + 1)
    expect(mathOf(view)).toEqual([])
  })

  it('puts the caret in the source of display math, on its first line of TeX', () => {
    const doc = 'a\n\n$$\nx^2\n$$\n\nb\n'
    const view = mount(doc, doc.length - 1)
    const host = view.dom.querySelector('.cm-md-math-block .cm-md-math')
    if (host === null) throw new Error('no formula drawn')
    press(host)
    expect(view.state.selection.main.head).toBe(doc.indexOf('x^2'))
    expect(blocksOf(view.state)).toEqual([])
  })

  it('puts the caret inside a one-line `$$…$$` after its first two dollars', () => {
    const doc = 'a\n\n$$x^2$$\n\nb\n'
    const view = mount(doc, doc.length - 1)
    const host = view.dom.querySelector('.cm-md-math-block .cm-md-math')
    if (host === null) throw new Error('no formula drawn')
    press(host)
    expect(view.state.selection.main.head).toBe(doc.indexOf('$$') + 2)
  })
})

describe('a formula KaTeX cannot read (ISC-972)', () => {
  it('shows its source in the error colour with the reason in data-hint, and no title', () => {
    const doc = 'a $\\nosuchcommand$ b\n\n$$\n\\frac{1\n$$\n\nend\n'
    const view = mount(doc, doc.length - 1)
    const failed = [...view.dom.querySelectorAll('.cm-md-math-error')]
    expect(failed).toHaveLength(2)
    expect(failed[0]?.textContent).toBe('$\\nosuchcommand$')
    expect(failed[1]?.textContent).toBe('$$\n\\frac{1\n$$')
    for (const host of failed) {
      expect((host as HTMLElement).dataset.hint).toMatch(/\S/)
      expect(host.hasAttribute('title')).toBe(false)
    }
    expect((failed[0] as HTMLElement).dataset.hint).toContain('\\nosuchcommand')
    expect(view.dom.querySelectorAll('[title]')).toHaveLength(0)
  })
})

describe('what a formula cannot do (security)', () => {
  it('draws no link and no image from \\href, \\url or \\includegraphics', () => {
    const doc =
      'x $\\href{https://example.com}{go}$ $\\url{https://example.com}$ $\\includegraphics{a.png}$ end\n'
    const view = mount(doc, doc.length - 1)
    // (CodeMirror's own buffer images sit beside widgets; they have no address.)
    expect(view.dom.querySelectorAll('a, img:not(.cm-widgetBuffer), [href], [src]')).toHaveLength(0)
    expect(view.dom.querySelectorAll('.cm-md-math')).toHaveLength(3)
  })

  it('stops a huge rule at the size cap', () => {
    const doc = 'x $\\rule{9999em}{9999em}$ end\n'
    const view = mount(doc, doc.length - 1)
    const rule = view.dom.querySelector<HTMLElement>('.cm-md-math .katex-rule')
    const width = Number.parseFloat(rule?.style.borderRightWidth ?? '0')
    expect(rule).not.toBeNull()
    expect(width).toBeLessThanOrEqual(30)
  })
})

describe('copying across formulas (ISC-974)', () => {
  const DOC = 'a $x^2$ b\n\n$$\ny^2\n$$\n\nc $z$ d\n'

  it('copies the source bytes, delimiters included, because the selection shows them', () => {
    const state = blockStateOf(DOC, [0, DOC.length])
    const copied = withSourceEndings(
      state,
      { dominant: 0, at: [], codes: [] },
      state.sliceDoc(0, DOC.length),
    )
    expect(copied).toBe(DOC)
    expect(drawn(state)).toEqual([])
    expect(inline(DOC, [0, DOC.length])).toEqual([])
  })

  it('copies the source of a selection that ends at a formula edge', () => {
    const from = DOC.indexOf('b')
    const to = DOC.indexOf('y^2') + 1
    const state = blockStateOf(DOC, [from, to])
    expect(state.sliceDoc(state.selection.main.from, state.selection.main.to)).toBe(
      DOC.slice(from, to),
    )
    expect(drawn(state)).toEqual([])
  })
})

describe('the setting editor.math (ISC-975)', () => {
  const DOC = 'a $x$ b\n\n$$\ny\n$$\n\nend\n'

  it('is on by default, checked as a boolean, and a switch in the Editor category', () => {
    expect(DEFAULT_SETTINGS.editor.math).toBe(true)
    expect(settings.editor.math).toBe(true)
    const def = SETTING_DEFS['editor.math']
    expect(def.path).toEqual(['editor', 'math'])
    expect(def.check(false)).toEqual({ ok: true, value: false })
    expect(def.check('yes').ok).toBe(false)
    const row = SETTING_ROWS.find((candidate) => candidate.key === 'editor.math')
    expect(row?.category).toBe('editor')
    expect(row?.control.kind).toBe('switch')
    expect(isToggleOn('editor.math')).toBe(true)
  })

  it('takes the drawing from every open view and gives it back, with the toggle following', () => {
    const [one, two] = [mount(DOC, DOC.length - 1), mount(DOC, DOC.length - 1)]
    const count = (view: EditorView): number => view.dom.querySelectorAll('.cm-md-math').length
    expect([count(one), count(two)]).toEqual([2, 2])
    applySettingsText('{"editor": {"math": false}}')
    expect(isToggleOn('editor.math')).toBe(false)
    expect([count(one), count(two)]).toEqual([0, 0])
    expect(one.dom.textContent).toContain('$x$')
    applySettingsText('{}')
    expect(isToggleOn('editor.math')).toBe(true)
    expect([count(one), count(two)]).toEqual([2, 2])
  })

  it('reaches a tab that was not on show when the setting changed', async () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const state = createState(DOC, [], { preview: true })
    const first = createView(parent, state)
    const held = first.state
    first.destroy()
    applySettingsText('{"editor": {"math": false}}')
    expect(mathEnabled(held)).toBe(true)
    const again = createView(parent, held)
    views.push(again)
    await Promise.resolve()
    await Promise.resolve()
    expect(mathEnabled(again.state)).toBe(false)
    expect(again.dom.querySelectorAll('.cm-md-math')).toHaveLength(0)
  })

  it('draws nothing in a state that has no layer to ask', () => {
    expect(mathEnabled(EditorState.create({ doc: DOC }))).toBe(false)
    refreshMath()
  })

  it('keeps the selection where it was when it is switched', () => {
    const view = mount(DOC, 3)
    view.dispatch({ selection: EditorSelection.single(5) })
    applySettingsText('{"editor": {"math": false}}')
    expect(view.state.selection.main.head).toBe(5)
  })
})
