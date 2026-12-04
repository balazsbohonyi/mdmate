// @vitest-environment jsdom
/**
 * What the editor tells the preview panel (P9.2-T9): the diagram the caret is in as it moves and as the
 * text changes (ISC-998), the expand control and the preview button that open it (ISC-1002, ISC-1004),
 * and that a view with no panel has none of it. The panel itself is `tests/features/diagramPanel.test.ts`.
 */
import { EditorView } from '@codemirror/view'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createState, createView } from '@/editor/create'
import { selectedImageOf } from '@/editor/livePreview/blocks'
import { loadEngines } from '@/editor/diagram'
import {
  diagramPanelSupport,
  mermaidSourceAt,
  type DiagramPanelHost,
  type PanelOpening,
} from '@/editor/livePreview/blocks/diagramPanel'
import { codeCopy } from '@/editor/livePreview/codeCopy'
import { refreshLivePreview, refreshMermaid } from '@/editor/mermaid'
import { flipSetting } from '@/features/settings/quick'
import { loadSettings, resetSettingsState } from '@/features/settings/store'
import { resetSettings, settings } from '@/lib/settings'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { mountPreview } from '../helpers/blocks'

vi.setConfig({ testTimeout: 30_000 })

type Call =
  | { readonly kind: 'follow'; readonly code: string | null; readonly entered: boolean }
  | {
      readonly kind: 'open'
      readonly code: string
      readonly how: PanelOpening
      readonly owner: object | null
    }

const calls: Call[] = []
const host: DiagramPanelHost = {
  follow: (code, _owner, entered) => {
    calls.push({ kind: 'follow', code, entered })
  },
  open: (code, how, owner) => {
    calls.push({ kind: 'open', code, how, owner })
  },
}
const copy = codeCopy.of({ write: () => Promise.resolve(), notify: () => undefined })

const views: EditorView[] = []
const mount = (doc: string, caret: number, panel = true): EditorView => {
  const view = mountPreview(doc, caret, [copy, panel ? diagramPanelSupport(host) : []])
  views.push(view)
  return view
}

/**
 * A view made over a state that already has its caret, as a tab restored at the start is (the document
 * seeds the follower's selection): no update that moves a caret reaches the view afterwards.
 */
const mountRestored = (text: string, caret: number): EditorView => {
  const parent = document.createElement('div')
  document.body.append(parent)
  const state = createState(text, [copy, diagramPanelSupport(host)], { preview: true })
  const view = createView(parent, state.update({ selection: { anchor: caret } }).state)
  views.push(view)
  return view
}

beforeAll(async () => {
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  await loadEngines()
})

afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
  calls.length = 0
  resetSettings()
})

afterAll(() => {
  calls.length = 0
})

const FIRST = 'flowchart LR\n  A --> B'
const SECOND = 'sequenceDiagram\n  A->>B: hi'
const doc = `top\n\n\`\`\`mermaid\n${FIRST}\n\`\`\`\n\nmiddle\n\n\`\`\`mermaid\n${SECOND}\n\`\`\`\n\nbottom\n`
const inFirst = doc.indexOf('A --> B')
const inSecond = doc.indexOf('A->>B')
const inMiddle = doc.indexOf('middle')
const follows = (): Call[] => calls.filter((call) => call.kind === 'follow')

describe('the diagram the caret is in (ISC-998)', () => {
  it('tells the panel when the caret enters a Mermaid source, and when it leaves', () => {
    const view = mount(doc, 0)
    expect(calls).toEqual([])
    view.dispatch({ selection: { anchor: inFirst } })
    expect(follows()).toEqual([{ kind: 'follow', code: FIRST, entered: true }])
    view.dispatch({ selection: { anchor: inMiddle } })
    expect(follows().at(-1)).toEqual({ kind: 'follow', code: null, entered: false })
  })

  it('does not say it again while the caret moves inside the same diagram', () => {
    const view = mount(doc, inFirst)
    const before = calls.length
    view.dispatch({ selection: { anchor: inFirst + 2 } })
    view.dispatch({ selection: { anchor: inFirst + 5 } })
    expect(calls).toHaveLength(before)
  })

  it('says it is another diagram when the caret goes from one to the next, with no gap between', () => {
    const view = mount(doc, inFirst)
    view.dispatch({ selection: { anchor: inSecond } })
    expect(follows().at(-1)).toEqual({ kind: 'follow', code: SECOND, entered: true })
  })

  it('sends the new text on every edit, as an edit of the same diagram', () => {
    const view = mount(doc, inFirst)
    view.dispatch({ changes: { from: inFirst, insert: 'X' }, selection: { anchor: inFirst + 1 } })
    expect(follows().at(-1)).toEqual({
      kind: 'follow',
      code: FIRST.replace('A --> B', 'XA --> B'),
      entered: false,
    })
    view.dispatch({ changes: { from: 0, insert: 'above\n\n' } })
    // An edit above the diagram moves it but does not make it another one.
    view.dispatch({ changes: { from: view.state.selection.main.head, insert: 'Y' } })
    expect(follows().at(-1)?.kind === 'follow' && follows().at(-1)).toMatchObject({
      entered: false,
    })
  })

  it('finds the diagram from the closing fence and from the opening fence too', () => {
    const open = doc.indexOf('```mermaid')
    const close = doc.indexOf('```\n', open + 12)
    const view = mount(doc, 0)
    expect(mermaidSourceAt(view.state, open)).toBe(FIRST)
    expect(mermaidSourceAt(view.state, close + 3)).toBe(FIRST)
    expect(mermaidSourceAt(view.state, inMiddle)).toBeNull()
  })

  it('says nothing for another language, for a fence in a quote, or with the diagrams off', () => {
    const text =
      '```ts\nlet a = 1\n```\n\n> ```mermaid\n> flowchart LR\n> ```\n\n```mermaid\nflowchart LR\n```\n'
    const view = mount(text, 0)
    view.dispatch({ selection: { anchor: text.indexOf('let a') } })
    view.dispatch({ selection: { anchor: text.indexOf('> flowchart') + 3 } })
    expect(calls).toEqual([])
    settings.editor.mermaid = false
    refreshMermaid()
    view.dispatch({ selection: { anchor: text.lastIndexOf('flowchart') } })
    expect(calls).toEqual([])
  })

  it('tells the panel at once when a view is made with its caret in a diagram, as a restored tab is', () => {
    mountRestored(doc, inFirst)
    expect(follows()).toEqual([{ kind: 'follow', code: FIRST, entered: true }])
  })

  it('says nothing at once for a view made with its caret outside a diagram, or with the diagrams off', () => {
    mountRestored(doc, inMiddle)
    expect(calls).toEqual([])
    settings.editor.mermaid = false
    mountRestored(doc, inFirst)
    expect(calls).toEqual([])
  })

  it('tells the panel the view is gone, if the caret was in a diagram', () => {
    const view = mount(doc, inFirst)
    view.destroy()
    expect(follows().at(-1)).toEqual({ kind: 'follow', code: null, entered: false })
  })

  it('with no panel given, the view says nothing and has no preview button', () => {
    const view = mount(doc, inFirst, false)
    expect(calls).toEqual([])
    expect(view.contentDOM.querySelector('.cm-md-preview')).toBeNull()
  })
})

describe('the preview button of a Mermaid source (ISC-1002)', () => {
  const buttons = (view: EditorView): HTMLElement[] => [
    ...view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-preview'),
  ]

  it('sits in the raw block, right before its copy button, with a hint and no title', () => {
    const view = mount(doc, inFirst)
    const [button] = buttons(view)
    expect(buttons(view)).toHaveLength(1)
    expect(button?.dataset.hint).toBe('Preview diagram')
    expect(button?.hasAttribute('title')).toBe(false)
    const next = button?.nextElementSibling
    expect(next?.classList.contains('cm-md-copy')).toBe(true)
  })

  it('is there without a clipboard too, and not on a block of another language', () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = mountPreview(doc, inFirst, [diagramPanelSupport(host)])
    views.push(view)
    expect(buttons(view)).toHaveLength(1)
    expect(view.contentDOM.querySelector('.cm-md-copy')).toBeNull()
    const other = mount('```ts\nlet a = 1\n```\n', 4)
    expect(buttons(other)).toHaveLength(0)
  })

  it('is not there while diagrams are off, and comes back when they are on again', () => {
    const view = mount(doc, inFirst)
    expect(buttons(view)).toHaveLength(1)
    settings.editor.mermaid = false
    refreshMermaid()
    expect(buttons(view)).toHaveLength(0)
    settings.editor.mermaid = true
    refreshMermaid()
    expect(buttons(view)).toHaveLength(1)
  })

  it('is there only while the live preview is on, and the expand control is not tied to it', () => {
    const view = mount(doc, inFirst)
    expect(buttons(view)).toHaveLength(1)
    settings.editor.mermaidLivePreview = false
    refreshLivePreview()
    expect(buttons(view)).toHaveLength(0)
    // The show-rendered button is not the preview's, and stays.
    expect(view.contentDOM.querySelectorAll('.cm-md-rendered')).toHaveLength(1)
    settings.editor.mermaidLivePreview = true
    refreshLivePreview()
    expect(buttons(view)).toHaveLength(1)
  })

  it('follows the live preview setting through the palette command and the settings file, with no refresh by hand', async () => {
    setHost(createMockHost({}))
    try {
      resetSettingsState()
      await loadSettings()
      const view = mount(doc, inFirst)
      expect(buttons(view)).toHaveLength(1)
      // The command a palette entry runs, as the Settings row does: it writes the file and reads it back.
      await flipSetting('editor.mermaidLivePreview')
      expect(settings.editor.mermaidLivePreview).toBe(false)
      expect(buttons(view)).toHaveLength(0)
      await flipSetting('editor.mermaidLivePreview')
      expect(settings.editor.mermaidLivePreview).toBe(true)
      expect(buttons(view)).toHaveLength(1)
    } finally {
      setHost(undefined)
      resetSettingsState()
    }
  })

  it('opens the panel on its diagram when pressed, without taking the caret or the focus', () => {
    const view = mount(doc, inFirst)
    const head = view.state.selection.main.head
    const button = buttons(view)[0]
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button?.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    button?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(calls.at(-1)).toEqual({ kind: 'open', code: FIRST, how: 'preview', owner: view })
    expect(view.state.selection.main.head).toBe(head)
  })
})

describe('the show-rendered button of a Mermaid source (ISC-1021)', () => {
  const buttons = (view: EditorView): HTMLElement[] => [
    ...view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-rendered'),
  ]
  const FROM = doc.indexOf('```mermaid')
  const TO = FROM + '```mermaid\n'.length + FIRST.length + '\n```'.length

  it('sits right before the preview button, with a hint and no title', () => {
    const view = mount(doc, inFirst)
    const [button] = buttons(view)
    expect(buttons(view)).toHaveLength(1)
    expect(button?.dataset.hint).toBe('Show rendered diagram')
    expect(button?.getAttribute('aria-label')).toBe('Show rendered diagram')
    expect(button?.hasAttribute('title')).toBe(false)
    expect(button?.nextElementSibling?.classList.contains('cm-md-preview')).toBe(true)
  })

  it('is there with no panel too, and not on another language, in a quote, or with diagrams off', () => {
    expect(buttons(mount(doc, inFirst, false))).toHaveLength(1)
    expect(buttons(mount('```ts\nlet a = 1\n```\n', 4))).toHaveLength(0)
    const quoted = `> \`\`\`mermaid\n> ${FIRST.replace('\n', '\n> ')}\n> \`\`\`\n`
    expect(buttons(mount(quoted, quoted.indexOf('A -->')))).toHaveLength(0)
    const view = mount(doc, inFirst)
    expect(buttons(view)).toHaveLength(1)
    settings.editor.mermaid = false
    refreshMermaid()
    expect(buttons(view)).toHaveLength(0)
    settings.editor.mermaid = true
    refreshMermaid()
    expect(buttons(view)).toHaveLength(1)
  })

  it('moves over next to the copy button when there is no preview button, so no gap is left', () => {
    const view = mount(doc, inFirst)
    // jsdom has no layout and does not compute `calc`, so the rules the page gets are read from the style sheet.
    const rules = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .map((rule) => rule.cssText.replace(/\s+/g, ' '))
    const rightOf = (selector: string): string | undefined =>
      rules.find((text) => text.includes(`${selector} {`))?.match(/right: ([^;}]+)/)?.[1]
    // Alone, the show-rendered button is one step from copy; with a preview button right after it, two.
    expect(rightOf('.cm-md-rendered')).toBe('calc(0.5em + 26px)')
    expect(rightOf('.cm-md-rendered:has(+ .cm-md-preview)')).toBe('calc(0.5em + 52px)')
    expect(rightOf('.cm-md-preview')).toBe('calc(0.5em + 26px)')
    // In the page the buttons stand side by side in this order, and the preview one goes with the setting.
    expect(
      view.contentDOM.querySelector('.cm-md-rendered + .cm-md-preview + .cm-md-copy'),
    ).not.toBeNull()
    settings.editor.mermaidLivePreview = false
    refreshLivePreview()
    expect(view.contentDOM.querySelector('.cm-md-preview')).toBeNull()
    expect(view.contentDOM.querySelector('.cm-md-rendered + .cm-md-copy')).not.toBeNull()
    settings.editor.mermaidLivePreview = true
    refreshLivePreview()
  })

  it('moves the caret out of the source and shows the diagram, selected', () => {
    const view = mount(doc, inFirst)
    const button = buttons(view)[0]
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button?.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    button?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(view.state.selection.main.head).toBe(FROM - 1)
    expect(selectedImageOf(view.state)).toEqual({ from: FROM, to: TO })
    expect(view.contentDOM.querySelector('.cm-md-mermaid-block')).not.toBeNull()
    expect(buttons(view)).toHaveLength(0)
    // Only that diagram: the other one is still drawn, and its source was never shown.
    expect(view.contentDOM.querySelectorAll('.cm-md-mermaid-block')).toHaveLength(2)
  })
})

describe('the expand control of a drawn diagram (ISC-1004)', () => {
  it('opens the panel on its diagram, as an expansion of it', async () => {
    const view = mount(doc, inMiddle)
    await vi.waitFor(
      () => {
        expect(view.dom.querySelectorAll('.cm-md-diagram > svg')).toHaveLength(2)
      },
      { timeout: 10_000 },
    )
    const expand = view.contentDOM.querySelectorAll<HTMLElement>('[data-control="expand"]')
    expect(expand).toHaveLength(2)
    expect(expand[0]?.hasAttribute('data-disabled')).toBe(false)
    expand[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(calls.at(-1)).toEqual({ kind: 'open', code: SECOND, how: 'expand', owner: null })
  })
})
