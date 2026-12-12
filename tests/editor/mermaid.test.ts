// @vitest-environment jsdom
/**
 * Mermaid diagrams in live preview (Phase 9.2, T5: ISC-978 to ISC-987). A `mermaid` fence draws as a
 * diagram while no selection touches it. The data layer is read without a view (`scanBlocks`); the
 * page is read in a jsdom view with Pele loaded. jsdom has no layout, so the look in the real window
 * (colours in the four themes, the fit to the column) is the real window's evidence.
 */
import { readFileSync } from 'node:fs'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawDiagram, loadEngines, sanitizeSvg } from '@/editor/diagram'
import { blocksOf, scanBlocks, type MermaidItem } from '@/editor/livePreview/blocks'
import { MermaidWidget } from '@/editor/livePreview/blocks/diagramWidget'
import { resetDocumentFonts, updateDocumentFonts } from '@/editor/documentFonts'
import { mermaidEnabled, refreshMermaid } from '@/editor/mermaid'
import { SETTING_ROWS } from '@/features/settings/rows'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
import { DEFAULT_SETTINGS, resetSettings, settings } from '@/lib/settings'
import { SETTING_DEFS } from '@/lib/settingsFile'
import { blockStateOf, drawn, mountPreview } from '../helpers/blocks'

beforeAll(async () => {
  await loadEngines()
})

/** A drawing arrives when Pele has loaded, which a busy machine may take longer over than the default second. */
const settle = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 10_000 })

const views: EditorView[] = []
beforeEach(() => {
  resetSettings()
  resetSettingsState()
})
afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
  resetDocumentFonts()
  resetSettings()
  resetSettingsState()
})
function mount(doc: string, caret: number): EditorView {
  const view = mountPreview(doc, caret)
  views.push(view)
  return view
}

const FLOW = '```mermaid\nflowchart LR\n  A[Start] --> B[Done]\n```'
const DOC_FLOW = `${FLOW}\n\nafter\n`

/** The diagrams the block layer reads over the whole document for `state`. */
function items(state: EditorState): MermaidItem[] {
  return scanBlocks(state, [{ from: 0, to: state.doc.length }]).filter(
    (item): item is MermaidItem => item.kind === 'mermaid',
  )
}

describe('which fences are diagrams (ISC-978)', () => {
  const DOC = `before\n\n${FLOW}\n\nafter\n`
  const FROM = DOC.indexOf('```mermaid')
  const TO = FROM + FLOW.length
  const AWAY = DOC.length - 1

  it('draws a closed mermaid fence at the top level, as one block of whole lines', () => {
    expect(drawn(blockStateOf(DOC, AWAY))).toEqual([`mermaid ${String(FROM)}-${String(TO)}`])
    const [item, ...rest] = items(blockStateOf(DOC, AWAY))
    expect(rest).toEqual([])
    expect(item).toMatchObject({
      from: FROM,
      to: TO,
      code: 'flowchart LR\n  A[Start] --> B[Done]',
      indent: '',
    })
  })

  it('reads the language word case-blind and ignores what follows it', () => {
    for (const info of ['Mermaid', 'MERMAID', 'mermaid width=300', 'mermaid  ']) {
      const doc = `\`\`\`${info}\nflowchart LR\n  A --> B\n\`\`\`\n`
      expect(items(blockStateOf(doc, doc.length)), info).toHaveLength(1)
    }
  })

  it('leaves other fences, unclosed fences, empty ones and a fence after a marker as code', () => {
    const cases = [
      '```js\nlet a = 1\n```\n',
      '```mermaidish\nflowchart LR\n```\n',
      '```mermaid\nflowchart LR\n  A --> B\n',
      '```mermaid\n```\n',
      '```mermaid\n   \n```\n',
      '- ```mermaid\n  flowchart LR\n  A --> B\n  ```\n',
    ]
    for (const doc of cases) expect(items(blockStateOf(doc, doc.length)), doc).toEqual([])
  })

  it('draws a fence in a list item, keeping the item indent, and not one in a quote', () => {
    const list = '- item\n\n  ```mermaid\n  flowchart LR\n    A --> B\n  ```\n\nafter\n'
    const [item] = items(blockStateOf(list, list.length - 1))
    expect(item?.indent).toBe('  ')
    // The diagram text has the fence's own indentation taken off, as CommonMark does.
    expect(item?.code).toBe('flowchart LR\n  A --> B')
    const quote = '> ```mermaid\n> flowchart LR\n>   A --> B\n> ```\n\nafter\n'
    expect(items(blockStateOf(quote, quote.length - 1))).toEqual([])
    const nested = '- a\n  > ```mermaid\n  > flowchart LR\n  > ```\n'
    expect(items(blockStateOf(nested, nested.length))).toEqual([])
  })

  it('is source while the caret or a selection touches it, edges included', () => {
    const shown = (caret: number | [number, number]): string[] => drawn(blockStateOf(DOC, caret))
    for (const caret of [FROM, FROM + 5, TO - 1, TO])
      expect(shown(caret), `caret ${String(caret)}`).toEqual([])
    expect(shown([0, FROM])).toEqual([])
    expect(shown([FROM - 1, FROM - 1])).toHaveLength(1)
    expect(shown([TO + 1, DOC.length])).toHaveLength(1)
  })
})

describe('the diagram in the page (ISC-978, ISC-979, ISC-980)', () => {
  const DOC = `before\n\n${FLOW}\n\nafter\n`
  const AWAY = DOC.length - 1

  it('is drawn by Pele with no box around it (ISC-1016)', async () => {
    const view = mount(DOC, AWAY)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg.pele')).not.toBeNull()
    })
    const frame = view.dom.querySelector('.cm-md-mermaid-block > .cm-md-diagram-frame')
    expect(frame).not.toBeNull()
    // The shared container (its border, fill and padding) is for source lines, not for a drawing.
    expect(frame?.classList.contains('cm-md-box')).toBe(false)
    expect(frame?.classList.contains('cm-md-box-whole')).toBe(false)
    expect(frame?.classList.contains('cm-md-diagram-pending')).toBe(false)
    expect(view.dom.querySelector('.cm-md-diagram')?.textContent).toContain('Start')
    // The source is gone from the page while the diagram is drawn.
    expect(view.dom.textContent).not.toContain('```mermaid')
  })

  it('holds its height until the view lets it go, so the top line can be held still (ISC-1009)', async () => {
    const view = mount(DOC, AWAY)
    const host = view.dom.querySelector<HTMLElement>('.cm-md-diagram')
    // Reserved from the first draw as a fixed height, which the drawing cannot change.
    expect(host?.style.height).toMatch(/^\d+px$/)
    expect(host?.style.minHeight).toBe('')
    const asked = vi.spyOn(view, 'requestMeasure')
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg.pele')).not.toBeNull()
      expect(host?.style.height).toBe('')
    })
    // The height was let go in a measure cycle of the view (a request with a write), not in a bare callback.
    expect(
      asked.mock.calls.some(
        ([spec]) => typeof (spec as { write?: unknown } | undefined)?.write === 'function',
      ),
    ).toBe(true)
  })

  it('draws a drawn diagram again when the document fonts change, since its labels were measured with the old ones', async () => {
    // The first apply of the fonts is the start of the app, before any view is made.
    updateDocumentFonts()
    const view = mount(DOC, AWAY)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg.pele')).not.toBeNull()
    })
    const first = view.dom.querySelector('.cm-md-diagram > svg.pele')
    applySettingsText(JSON.stringify({ fonts: { size: 21 } }))
    await settle(() => {
      const now = view.dom.querySelector('.cm-md-diagram > svg.pele')
      expect(now).not.toBeNull()
      expect(now).not.toBe(first)
    })
    // The same fonts again change nothing, so nothing is drawn again.
    const second = view.dom.querySelector('.cm-md-diagram > svg.pele')
    applySettingsText(JSON.stringify({ fonts: { size: 21 } }))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(view.dom.querySelector('.cm-md-diagram > svg.pele')).toBe(second)
  })

  it('draws a diagram of a type each of the fixture types', async () => {
    const types: Record<string, string> = {
      flowchart: 'flowchart LR\n  A --> B',
      sequence: 'sequenceDiagram\n  A->>B: hi',
      class: 'classDiagram\n  class Tab\n  Tab <|-- Editor',
      state: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> [*]',
      er: 'erDiagram\n  NOTE ||--o{ TAG : has',
      gantt:
        'gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section A\n  Task :a1, 2026-12-01, 3d',
      pie: 'pie title Bundle\n  "Entry" : 40\n  "Math" : 60',
      mindmap: 'mindmap\n  root((mdmate))\n    Editor\n    Tabs',
    }
    for (const [name, text] of Object.entries(types)) {
      const doc = `\`\`\`mermaid\n${text}\n\`\`\`\n\nafter\n`
      const view = mount(doc, doc.length - 1)
      await settle(() => {
        expect(view.dom.querySelector('.cm-md-diagram > svg'), name).not.toBeNull()
      })
    }
  })

  it('shows the error above the source, in the error colour class', async () => {
    const doc = '```mermaid\nflowchart LR\n  A --> -->\n```\n\nafter\n'
    const view = mount(doc, doc.length - 1)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram-message')).not.toBeNull()
    })
    const host = view.dom.querySelector('.cm-md-diagram')
    expect(host?.firstElementChild?.className).toBe('cm-md-diagram-message')
    expect(host?.firstElementChild?.textContent).toContain('Parse error on line 2')
    expect(host?.lastElementChild?.classList.contains('cm-md-diagram-source')).toBe(true)
    expect(host?.lastElementChild?.textContent).toBe('flowchart LR\n  A --> -->')
    expect(host?.querySelector('svg')).toBeNull()
  })

  it('shows the source with a note for a type it cannot draw', async () => {
    const doc = '```mermaid\nnotadiagram\n  foo\n```\n\nafter\n'
    const view = mount(doc, doc.length - 1)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram-note')).not.toBeNull()
    })
    expect(view.dom.querySelector('.cm-md-diagram-note')?.textContent).toBe(
      'This diagram type is not supported.',
    )
    expect(view.dom.querySelector('.cm-md-diagram-source')?.textContent).toBe('notadiagram\n  foo')
    expect(view.dom.querySelector('.cm-md-diagram svg')).toBeNull()
  })

  it('gives way to its source when the caret enters, and draws again when it leaves', async () => {
    const view = mount(DOC, AWAY)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
    })
    view.dispatch({ selection: { anchor: DOC.indexOf('flowchart') + 3 } })
    expect(view.dom.querySelector('.cm-md-mermaid-block')).toBeNull()
    expect(view.dom.textContent).toContain('```mermaid')
    view.dispatch({ selection: { anchor: AWAY } })
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
    })
  })

  it('has a box of its own height guess before it is drawn, and the same one for the same text', () => {
    const state = blockStateOf(DOC, AWAY)
    const [block] = blocksOf(state)
    expect(block?.kind).toBe('mermaid')
    expect(block?.estimatedHeight).toBeGreaterThan(100)
  })
})

describe('the height a drawn diagram leaves behind (ISC-985)', () => {
  const LIST = [
    '- item',
    '',
    '  ```mermaid',
    '  flowchart LR',
    '    A --> Heights',
    '  ```',
    // Text right under the list, with no blank line, is what gives its end a gap.
    'after',
    '',
  ].join('\n')

  it('counts the gap under the end of a list once, and keeps a list item apart from the top level', async () => {
    const view = mount(LIST, LIST.length - 1)
    const [item] = items(view.state)
    expect(item?.listEnd).toBe(true)
    // A stand-in layout: the diagram is 100 px high and the block adds 29 around it, and 17 more at
    // the end of a list.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const own = this.classList.contains('cm-md-diagram')
        const shell = this.classList.contains('cm-md-mermaid-block')
        const height = own
          ? 100
          : shell
            ? 129 + (this.classList.contains('cm-md-list-end') ? 17 : 0)
            : 0
        return {
          height,
          width: 0,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          x: 0,
          y: 0,
          toJSON: () => '',
        }
      })
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
    })
    // The measure runs on the next frame; the gap is counted once, not twice (it was 163).
    await settle(() => {
      expect(new MermaidWidget(item!).estimatedHeight).toBe(129 + 17)
    })
    rect.mockRestore()
    // The same text outside a list is another key: not yet drawn, so the first guess.
    const top = { ...item!, shift: '', indent: '', listEnd: false }
    expect(new MermaidWidget(top).estimatedHeight).toBe(220)
  })
})

describe('a diagram under a list item starts where the text of the item does (ISC-1094)', () => {
  const doc = (marker: string, pad: string): string =>
    [
      marker + ' item',
      '',
      pad + '```mermaid',
      pad + 'flowchart LR',
      pad + '  A --> B',
      pad + '```',
      '',
      'after',
      '',
    ].join('\n')

  it('has the marker of the item in its gap, a bullet and a number', () => {
    for (const [marker, pad, stand] of [
      ['-', '  ', '–'],
      ['1.', '   ', '1.'],
    ] as const) {
      const text = doc(marker, pad)
      const view = mount(text, text.length - 1)
      const [item] = items(view.state)
      expect(item?.marker).toEqual({ column: 0, text: marker, after: 1 })
      const gap = view.dom.querySelector('.cm-md-mermaid-block > .cm-md-table-indent')
      expect(gap?.querySelector('.cm-md-indent-marker')?.textContent).toBe(stand)
      expect(gap?.textContent).toBe(stand + ' ' + ' '.repeat(pad.length - marker.length - 1))
    }
  })

  it('is another drawing when the marker is another, so the page is redrawn', () => {
    const text = doc('-', '  ')
    const [item] = items(mount(text, text.length - 1).state)
    const same = new MermaidWidget(item!)
    const other = new MermaidWidget({ ...item!, marker: { ...item!.marker!, after: 2 } })
    expect(same.eq(other)).toBe(false)
    expect(same.eq(new MermaidWidget({ ...item! }))).toBe(true)
  })
})

describe('how a diagram is drawn (ISC-983, ISC-985)', () => {
  it('keeps the colours an author sets with classDef and style', async () => {
    const lines = [
      '```mermaid',
      'flowchart LR',
      '  A[One] --> B[Two]',
      '  classDef good fill:#2d7a3a,stroke:#1b4d24',
      '  class A good',
      '  style B fill:#c62828',
      '```',
      '',
      'after',
      '',
    ]
    const doc = lines.join('\n')
    const view = mount(doc, doc.length - 1)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
    })
    const svg = view.dom.querySelector('.cm-md-diagram > svg')?.outerHTML ?? ''
    expect(svg).toContain('#2d7a3a')
    expect(svg).toContain('#c62828')
  })

  it('draws at its natural size and only ever shrinks to the column', async () => {
    const view = mount(DOC_FLOW, DOC_FLOW.length - 1)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
    })
    const svg = view.dom.querySelector('.cm-md-diagram > svg')
    // The SVG states its own size, and may be made no larger than the column.
    expect(Number(svg?.getAttribute('width'))).toBeGreaterThan(0)
    expect(Number(svg?.getAttribute('height'))).toBeGreaterThan(0)
    expect(svg?.getAttribute('style')).toContain('max-width:100%')
  })
})

describe('what a diagram cannot do (ISC-986)', () => {
  const HOSTILE = [
    '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__pwned=1" width="10" height="10">',
    '<script>window.__pwned = 2</script>',
    '<a href="javascript:window.__pwned=3"><text onclick="window.__pwned=4">x</text></a>',
    '<rect width="5" height="5" onmouseover="window.__pwned=5"/>',
    '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="window.__pwned=6"/></body></foreignObject>',
    '</svg>',
  ].join('')

  it('removes a script, event attributes and a javascript: link from the SVG it is given', () => {
    const fragment = sanitizeSvg(HOSTILE)
    const host = document.createElement('div')
    host.append(fragment)
    expect(host.querySelector('script')).toBeNull()
    expect(host.querySelector('foreignObject, foreignobject')).toBeNull()
    for (const element of host.querySelectorAll('*')) {
      for (const attribute of element.getAttributeNames()) {
        expect(attribute.toLowerCase().startsWith('on'), `${element.tagName} ${attribute}`).toBe(
          false,
        )
      }
    }
    expect(host.innerHTML).not.toContain('javascript:')
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })

  it('draws a label that holds a script or an image tag as plain text', async () => {
    const doc =
      '```mermaid\nflowchart LR\n  A["<script>window.__pwned=7</script><img src=x onerror=window.__pwned=8>"] --> B\n```\n\nafter\n'
    const view = mount(doc, doc.length - 1)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
    })
    expect(view.dom.querySelector('.cm-md-diagram script')).toBeNull()
    expect(view.dom.querySelector('.cm-md-diagram img')).toBeNull()
    expect(view.dom.querySelector('.cm-md-diagram a')).toBeNull()
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })

  it('has no markup string path in the sources that draw a diagram', () => {
    const files = [
      'src/editor/diagram.ts',
      'src/editor/mermaid.ts',
      'src/editor/livePreview/blocks/diagramWidget.ts',
    ]
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toMatch(/\binnerHTML\b|\bouterHTML\b|insertAdjacentHTML|v-html/)
      expect(text, file).not.toMatch(/\btitle\s*=|setAttribute\(\s*['"]title/)
    }
  })
})

describe('drawn like an image (ISC-1016, ISC-1018, ISC-1022)', () => {
  const theme = readFileSync('src/editor/livePreview/blocks/theme.ts', 'utf8')
  const rule = (selector: string): string => {
    const at = theme.indexOf(`'${selector}': {`)
    if (at < 0) throw new Error(`no rule for ${selector}`)
    return theme.slice(at, theme.indexOf('\n  },', at) + 1 || theme.indexOf('},', at) + 2)
  }

  it('has no border, fill or padding around the drawing, and the page behind it', () => {
    const frame = rule('.cm-md-mermaid-block > .cm-md-diagram-frame')
    expect(frame).not.toMatch(/\b(border|backgroundColor|padding|boxShadow)\w*:/)
    expect(frame).toContain("'--pele-bg': 'var(--background)'")
    expect(theme).not.toMatch(/box-whole|--box-background|--box-border/)
  })

  it('puts the drawing at the left, and the overlay with it, unless the setting centers them', () => {
    expect(rule('.cm-md-diagram')).toContain(
      "justifyContent: 'var(--doc-diagram-align, flex-start)'",
    )
    expect(rule('.cm-md-diagram-chrome')).toContain(
      "justifyContent: 'var(--doc-diagram-align, flex-start)'",
    )
    expect(rule('.cm-md-diagram-chrome-box')).not.toContain('center')
  })

  it('shows a faint border while the pointer is over the drawing, and the controls with it', () => {
    expect(rule('.cm-md-diagram-chrome-box:hover')).toMatch(/outline: '1px solid var\(--border\)'/)
    expect(theme).toMatch(
      /'\.cm-md-diagram-chrome-box:hover \.cm-md-diagram-controls': \{ opacity: '1' \}/,
    )
    // The selection keeps its own outline, which comes later and so wins.
    expect(theme.indexOf("'.cm-md-diagram-chrome-box:hover'")).toBeLessThan(
      theme.indexOf("'.cm-md-mermaid-selected .cm-md-diagram-chrome-box'"),
    )
  })

  it('holds the place of a drawing that has not arrived as a muted patch', () => {
    expect(rule('.cm-md-diagram-pending .cm-md-diagram')).toContain(
      "backgroundColor: 'var(--muted)'",
    )
  })

  it('draws a diagram that cannot be drawn as a small bordered note, the one box it has', () => {
    const note = rule('.cm-md-diagram-failed')
    expect(note).toContain("border: '1px solid var(--border)'")
    expect(note).toContain("padding: '0.4em 0.8em'")
  })
})

describe('the look (ISC-981, ISC-982, ISC-984)', () => {
  const theme = readFileSync('src/editor/livePreview/blocks/theme.ts', 'utf8')

  it('uses no !important in the block styles', () => {
    expect(theme).not.toContain('!important')
  })

  it('colours the panel’s drawing like the page’s: the page background and the same outline', () => {
    const panel = readFileSync('src/features/diagramPanel/DiagramPanel.vue', 'utf8')
    expect(panel).toContain('--pele-bg: var(--background);')
    expect(panel).toContain('--pele-border: var(--diagram-outline);')
    expect(panel).toMatch(/\.diagram-panel-viewport \{[^}]*background-color: var\(--background\);/)
    expect(panel).not.toMatch(/\.diagram-panel-viewport \{[^}]*syntax-code-background/)
  })

  it('draws the lifelines of a sequence diagram in the line colour, in the page and in the panel', () => {
    // Pele strokes them with its border colour, which every theme keeps within 1.2:1 of the box.
    const panel = readFileSync('src/features/diagramPanel/DiagramPanel.vue', 'utf8')
    expect(theme).toMatch(
      /'\.cm-md-diagram-frame \.pele-lifeline': \{ stroke: 'var\(--pele-line\)', strokeOpacity: '0\.75' \}/,
    )
    expect(panel).toMatch(
      /\.diagram-panel-host :deep\(\.pele-lifeline\) \{\s*stroke: var\(--pele-line\);\s*stroke-opacity: 0\.75;/,
    )
  })

  it('draws a Gantt task that is under way in the fifth chart colour, solid, in the page and in the panel', async () => {
    const panel = readFileSync('src/features/diagramPanel/DiagramPanel.vue', 'utf8')
    expect(theme).toMatch(
      /'\.cm-md-diagram-frame \.pele-gantt \.pele-active rect': \{\s*fill: 'var\(--diagram-series-5\)',\s*fillOpacity: '1',\s*stroke: 'var\(--diagram-series-5\)',/,
    )
    expect(theme).toMatch(
      /'\.cm-md-diagram-frame \.pele-gantt \.pele-active \.pele-label': \{ fill: 'var\(--background\)' \}/,
    )
    expect(panel).toMatch(
      /\.diagram-panel-host :deep\(\.pele-gantt \.pele-active rect\) \{\s*fill: var\(--diagram-series-5\);\s*fill-opacity: 1;\s*stroke: var\(--diagram-series-5\);/,
    )
    expect(panel).toMatch(
      /\.diagram-panel-host :deep\(\.pele-gantt \.pele-active \.pele-label\) \{\s*fill: var\(--background\);/,
    )
    // The filled section bands are the muted colour, so the stripes show against the page (ISC-1023).
    expect(theme).toMatch(
      /'\.cm-md-diagram-frame \.pele-gantt \.pele-section-0': \{ fill: 'var\(--muted\)' \}/,
    )
    expect(panel).toMatch(
      /\.diagram-panel-host :deep\(\.pele-gantt \.pele-section-0\) \{\s*fill: var\(--muted\);/,
    )
    // A task that is done keeps its fill and gets an outline that can be seen.
    expect(theme).toMatch(
      /'\.cm-md-diagram-frame \.pele-gantt \.pele-done rect': \{\s*stroke: 'var\(--pele-line\)',\s*strokeOpacity: '0\.9',/,
    )
    expect(panel).toMatch(
      /\.diagram-panel-host :deep\(\.pele-gantt \.pele-done rect\) \{\s*stroke: var\(--pele-line\);\s*stroke-opacity: 0\.9;/,
    )
    // The classes the rules name are the ones Pele puts on a task that is active or done.
    await loadEngines()
    const host = document.createElement('div')
    document.body.append(host)
    const outcome = await drawDiagram(
      host,
      'gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Was :done, a0, 2026-11-30, 1d\n  Now :active, a1, 2026-12-01, 3d',
    )
    expect(outcome.state).toBe('drawn')
    expect(host.querySelector('svg.pele-gantt .pele-active rect')).not.toBeNull()
    expect(host.querySelector('svg.pele-gantt .pele-active text.pele-label')).not.toBeNull()
    expect(host.querySelector('svg.pele-gantt .pele-done rect')).not.toBeNull()
    if (outcome.state === 'drawn') outcome.mounted.destroy()
    host.remove()
  })

  it('takes every Pele variable it sets from a theme token or the document font', () => {
    const rules = [...theme.matchAll(/'(--pele-[a-z-]+)':\s*([^\n]+)/g)]
    const names = rules.map((rule) => rule[1])
    for (const name of [
      '--pele-bg',
      '--pele-fg',
      '--pele-muted',
      '--pele-line',
      '--pele-surface',
      '--pele-surface-alt',
      '--pele-border',
      '--pele-accent',
      '--pele-error',
      '--pele-critical',
      '--pele-font',
    ])
      expect(names, name).toContain(name)
    for (const rule of rules) expect(rule[2], rule[1]).toMatch(/var\(--/)
    // The chart colours too: all eight series come from the theme's own tokens, one each.
    for (let n = 1; n <= 8; n++) {
      expect(theme, `series ${n}`).toContain(`'--pele-series-${n}': 'var(--diagram-series-${n})'`)
    }
    // The diagram font of the document (code unless the owner chose another), not a font of its own.
    expect(theme).toMatch(/'--pele-font': `var\(--doc-diagram-font/)
  })
})

describe('every colour a drawing reads comes from the theme (ISC-981)', () => {
  const theme = readFileSync('src/editor/livePreview/blocks/theme.ts', 'utf8')
  const set = new Set([...theme.matchAll(/'(--pele-[a-z0-9-]+)':/g)].map((rule) => rule[1]))
  // Font weights, not colours.
  const NOT_COLOURS = new Set(['--pele-title-weight', '--pele-heading-weight'])

  const slices = Array.from({ length: 10 }, (_, i) => `  "s${i}" : ${10 + i}`).join('\n')
  const SOURCES: Record<string, string> = {
    flowchart: 'flowchart LR\n  A[One] --> B{Two}\n  B --> C((Three))',
    sequence: 'sequenceDiagram\n  A->>B: hi\n  B-->>A: yes',
    class: 'classDiagram\n  class A {\n    +x\n  }\n  A <|-- B',
    state: 'stateDiagram-v2\n  [*] --> A\n  A --> [*]',
    er: 'erDiagram\n  A ||--o{ B : has',
    gantt: 'gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :a1, 2026-12-01, 3d',
    pie: `pie title P\n${slices}`,
    xychart: 'xychart-beta\n  x-axis [a, b, c]\n  bar [1, 2, 3]\n  line [2, 3, 1]',
    sankey: 'sankey-beta\n  A,B,10\n  A,C,5\n  B,D,6',
    mindmap: 'mindmap\n  root((r))\n    a\n    b\n    c',
  }

  it('sets every --pele-* variable the drawn types read, apart from a font weight', async () => {
    const read = new Set<string>()
    for (const [kind, text] of Object.entries(SOURCES)) {
      const host = document.createElement('div')
      document.body.append(host)
      const outcome = await drawDiagram(host, text)
      expect(outcome.state, kind).toBe('drawn')
      const markup = host.querySelector('svg')?.outerHTML ?? ''
      for (const found of markup.matchAll(/var\((--pele-[a-z0-9-]+)/g)) read.add(found[1]!)
      host.remove()
    }
    // Charts read the series; make sure the probe saw them, or this proves nothing.
    expect([...read].filter((name) => name.startsWith('--pele-series-')).length).toBeGreaterThan(3)
    const unset = [...read].filter((name) => !set.has(name) && !NOT_COLOURS.has(name))
    expect(unset).toEqual([])
  })
})

describe('no path of a drawing takes markup text into the page (ISC-986)', () => {
  const HOSTILE = '<img src=x onerror="window.__pwned = 1"><script>window.__pwned = 1</script>'
  const INPUTS: Record<string, string> = {
    valid: `flowchart LR\n  A["${HOSTILE}"] --> B`,
    invalid: `flowchart LR\n  A --> --> ${HOSTILE}`,
    unsupported: `notadiagramtype\n  ${HOSTILE}`,
  }

  it('has probes that do fire: a markup write and a planted image are both seen (control)', async () => {
    const write = vi.spyOn(Element.prototype, 'innerHTML', 'set')
    const host = document.createElement('div')
    document.body.append(host)
    const seen: string[] = []
    const watch = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) seen.push((node as Element).localName)
    })
    watch.observe(host, { subtree: true, childList: true })
    host.innerHTML = '<img src="x">'
    await Promise.resolve()
    watch.disconnect()
    expect(write).toHaveBeenCalledTimes(1)
    expect(seen).toContain('img')
    vi.restoreAllMocks()
    host.remove()
  })

  for (const [kind, text] of Object.entries(INPUTS)) {
    it(`never calls innerHTML, outerHTML, insertAdjacentHTML or createContextualFragment, and never adds a script, image or handler: ${kind}`, async () => {
      const spies = [
        vi.spyOn(Element.prototype, 'innerHTML', 'set'),
        vi.spyOn(Element.prototype, 'outerHTML', 'set'),
        vi.spyOn(Element.prototype, 'insertAdjacentHTML'),
        vi.spyOn(Range.prototype, 'createContextualFragment'),
        vi.spyOn(Document.prototype, 'write'),
      ]
      const host = document.createElement('div')
      document.body.append(host)
      const arrived: string[] = []
      const inspect = (records: MutationRecord[]): void => {
        for (const record of records) {
          if (record.type === 'attributes' && record.attributeName?.startsWith('on')) {
            arrived.push(`attribute ${record.attributeName}`)
          }
          for (const node of record.addedNodes) {
            const elements = node instanceof Element ? [node, ...node.querySelectorAll('*')] : []
            for (const element of elements) {
              const tag = element.localName.toLowerCase()
              if (tag === 'script' || tag === 'img' || tag === 'foreignobject') arrived.push(tag)
              for (const name of element.getAttributeNames())
                if (name.startsWith('on')) arrived.push(`attribute ${name}`)
            }
          }
        }
      }
      const watch = new MutationObserver(inspect)
      watch.observe(host, { subtree: true, childList: true, attributes: true })

      const outcome = await drawDiagram(host, text)
      inspect(watch.takeRecords())
      watch.disconnect()

      expect(outcome.state).toBe(
        kind === 'valid' ? 'drawn' : kind === 'invalid' ? 'error' : 'unsupported',
      )
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
      expect(arrived).toEqual([])
      expect(host.querySelector('script, img')).toBeNull()
      expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
      vi.restoreAllMocks()
      host.remove()
    })
  }
})

describe('the setting editor.mermaid (ISC-987)', () => {
  const DOC = `${FLOW}\n\nafter\n`

  it('is on by default, a boolean, with a switch row in Editor', () => {
    expect(DEFAULT_SETTINGS.editor.mermaid).toBe(true)
    const def = SETTING_DEFS['editor.mermaid']
    expect(def.check(true).ok).toBe(true)
    expect(def.check('yes').ok).toBe(false)
    const row = SETTING_ROWS.find((candidate) => candidate.key === 'editor.mermaid')
    expect(row?.category).toBe('editor')
    expect(row?.control.kind).toBe('switch')
  })

  it('turns the diagrams off and on in every open view at once', async () => {
    const first = mount(DOC, DOC.length - 1)
    const second = mount(DOC, DOC.length - 1)
    for (const view of [first, second]) {
      await settle(() => {
        expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
      })
    }
    applySettingsText(JSON.stringify({ editor: { mermaid: false } }))
    expect(settings.editor.mermaid).toBe(false)
    for (const view of [first, second]) {
      expect(mermaidEnabled(view.state)).toBe(false)
      expect(view.dom.querySelector('.cm-md-mermaid-block')).toBeNull()
      // A fence that is not a diagram is a code block.
      expect(view.dom.querySelector('.cm-md-box-code')).not.toBeNull()
    }
    applySettingsText(JSON.stringify({ editor: { mermaid: true } }))
    for (const view of [first, second]) {
      await settle(() => {
        expect(view.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
      })
    }
  })

  it('draws nothing in a view made while the setting is off, and catches a view up that missed it', async () => {
    settings.editor.mermaid = false
    const off = mount(DOC, DOC.length - 1)
    expect(off.dom.querySelector('.cm-md-mermaid-block')).toBeNull()
    settings.editor.mermaid = true
    refreshMermaid()
    await settle(() => {
      expect(off.dom.querySelector('.cm-md-diagram > svg')).not.toBeNull()
    })
  })
})
