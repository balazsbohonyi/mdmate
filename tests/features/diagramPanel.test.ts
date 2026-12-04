// @vitest-environment jsdom
/**
 * The preview panel (P9.2-T9): the store that says what it shows and why it is open (ISC-998,
 * ISC-1002, ISC-1003, ISC-1004), and the mounted panel that draws it: the redraw after the last key,
 * the last good drawing under an error strip (ISC-999), moving, resizing and remembering its place
 * (ISC-1000), the wheel and the drag (ISC-1001), and no focus taken (ISC-1006). jsdom has no layout, so
 * the sizes are stood in for; the look and the real wheel are checked in the real window.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, type App } from 'vue'
import { loadEngines } from '@/editor/diagram'
import { diagramPanelSupport } from '@/editor/livePreview/blocks/diagramPanel'
import { redrawDiagrams } from '@/editor/mermaid'
import DiagramPanel from '@/features/diagramPanel/DiagramPanel.vue'
import { panelRect, restorePanelRect, setPanelRect } from '@/features/diagramPanel/rect'
import {
  closePanel,
  diagramPanelHost,
  panelShown,
  resetDiagramPanel,
} from '@/features/diagramPanel/store'
import { loadSettings, resetSettingsState } from '@/features/settings/store'
import { resetSettings, settings } from '@/lib/settings'
import { setHost } from '@/platform'
import { createMockHost, MOCK_SETTINGS_FILE, type MockHost } from '@/platform/mock'
import { parseJsonc } from '../helpers/jsonc'
import { mountPreview } from '../helpers/blocks'
import { tooltipApp } from '../helpers/tooltips'

vi.setConfig({ testTimeout: 30_000 })

const FIRST = 'flowchart LR\n  A[One] --> B[Two]'
const SECOND = 'sequenceDiagram\n  A->>B: hi'
const BROKEN = 'definitely not a diagram'
const VIEW = { width: 400, height: 300 }
/** The size the stubbed viewport reports; a test changes it to give the panel more room. */
const view = { size: VIEW }
const DRAWN = { width: 400, height: 200 }

const owner = {}
let host: MockHost
let app: App | undefined
let root: HTMLElement

async function start(file?: string): Promise<void> {
  host = createMockHost(file === undefined ? {} : { files: { [MOCK_SETTINGS_FILE]: file } })
  setHost(host)
  await loadSettings()
}

const fileObject = (): unknown => {
  const text = host.files.read(MOCK_SETTINGS_FILE)
  return text === undefined ? undefined : parseJsonc(text)
}

beforeAll(async () => {
  // jsdom has no layout: the viewport is 400 by 300 and a drawing 400 by 200.
  for (const name of ['clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight'] as const)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        const wide = name.endsWith('Width')
        if (name.startsWith('client')) {
          if (this.dataset.panelViewport === undefined) return 0
          return wide ? view.size.width : view.size.height
        }
        if (this.dataset.panelHost === undefined) return 0
        return wide ? DRAWN.width : DRAWN.height
      },
    })
  // jsdom has no text layout, which the editor in the tests of the panel measures with.
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  await loadEngines()
})

afterAll(() => {
  for (const name of ['clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight'])
    Reflect.deleteProperty(HTMLElement.prototype, name)
})

beforeEach(() => {
  resetSettings()
  resetSettingsState()
  resetDiagramPanel()
})

afterEach(() => {
  app?.unmount()
  app = undefined
  root?.remove()
  vi.useRealTimers()
  closePanel()
  resetDiagramPanel()
  setHost(undefined)
  view.size = VIEW
})

describe('what the panel shows, and why it is open', () => {
  it('follows the caret into a diagram and out again, with the live preview on (ISC-998)', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    expect(panelShown.value).toMatchObject({ code: FIRST, origin: 'live', owner })
    diagramPanelHost.follow(null, owner, false)
    expect(panelShown.value).toBeNull()
  })

  it('counts an edit of the same diagram as the same entry, and another diagram as a new one', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    const first = panelShown.value?.entry
    diagramPanelHost.follow(`${FIRST}\n  B --> C`, owner, false)
    expect(panelShown.value?.entry).toBe(first)
    expect(panelShown.value?.code).toContain('B --> C')
    diagramPanelHost.follow(SECOND, owner, true)
    expect(panelShown.value?.entry).not.toBe(first)
  })

  it('is not opened by a caret with the live preview off, or with diagrams off', async () => {
    await start('{"editor": {"mermaidLivePreview": false}}')
    diagramPanelHost.follow(FIRST, owner, true)
    expect(panelShown.value).toBeNull()
    await start('{"editor": {"mermaid": false}}')
    diagramPanelHost.follow(FIRST, owner, true)
    expect(panelShown.value).toBeNull()
  })

  it('leaves a panel that another view follows alone when this view’s caret leaves', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    diagramPanelHost.follow(null, {}, false)
    expect(panelShown.value?.code).toBe(FIRST)
  })

  it('closing a live panel leaves the setting alone, and typing in the diagram does not open it again (ISC-1002)', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    closePanel()
    expect(panelShown.value).toBeNull()
    expect(settings.editor.mermaidLivePreview).toBe(true)
    expect(fileObject()).toBeUndefined()
    // The caret still in the diagram and typing does not open it again.
    diagramPanelHost.follow(`${FIRST}\n  B --> C`, owner, false)
    expect(panelShown.value).toBeNull()
    diagramPanelHost.follow(`${FIRST}\n  B --> C\n  C --> D`, owner, false)
    expect(panelShown.value).toBeNull()
  })

  it('a panel closed by hand opens again when the caret enters a diagram again (ISC-1002)', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    closePanel()
    // Into another diagram's source: that is entering.
    diagramPanelHost.follow(SECOND, owner, true)
    expect(panelShown.value).toMatchObject({ code: SECOND, origin: 'live' })
    closePanel()
    // Out of the source and back in, to the same diagram.
    diagramPanelHost.follow(null, owner, false)
    diagramPanelHost.follow(SECOND, owner, true)
    expect(panelShown.value).toMatchObject({ code: SECOND, origin: 'live' })
  })

  it('the preview button opens a closed panel on its diagram, which it then follows (ISC-1002)', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    closePanel()
    diagramPanelHost.open(FIRST, 'preview', owner)
    expect(panelShown.value).toMatchObject({ code: FIRST, origin: 'live', owner })
    // Typing in it is followed again, and so is the caret in another diagram.
    diagramPanelHost.follow(`${FIRST}\n  B --> C`, owner, false)
    expect(panelShown.value?.code).toContain('B --> C')
    diagramPanelHost.follow(SECOND, owner, true)
    expect(panelShown.value?.code).toBe(SECOND)
    expect(settings.editor.mermaidLivePreview).toBe(true)
  })

  it('nothing the panel does writes the setting: it is changed from the settings only (ISC-1002)', async () => {
    await start('{"editor": {"mermaidLivePreview": false}}')
    // The preview button is not drawn with the setting off; a panel opened that way is an expanded one.
    diagramPanelHost.open(FIRST, 'preview', owner)
    expect(panelShown.value).toMatchObject({ code: FIRST, origin: 'expand' })
    closePanel()
    expect(settings.editor.mermaidLivePreview).toBe(false)
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    closePanel()
    diagramPanelHost.open(FIRST, 'preview', owner)
    closePanel()
    expect(settings.editor.mermaidLivePreview).toBe(true)
    expect(fileObject()).toBeUndefined()
  })

  it('turning the setting on opens the diagram the caret is in, even after the panel was closed by hand', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    closePanel()
    settings.editor.mermaidLivePreview = false
    await nextTick()
    settings.editor.mermaidLivePreview = true
    await nextTick()
    expect(panelShown.value).toMatchObject({ code: FIRST, origin: 'live' })
  })

  it('closing a panel the expand control opened leaves the setting alone (ISC-1003)', async () => {
    await start()
    diagramPanelHost.open(FIRST, 'expand', null)
    expect(panelShown.value).toMatchObject({ code: FIRST, origin: 'expand' })
    closePanel()
    expect(panelShown.value).toBeNull()
    await nextTick()
    expect(settings.editor.mermaidLivePreview).toBe(true)
    expect(host.files.read(MOCK_SETTINGS_FILE)).toBeUndefined()
  })

  it('opens on expand whatever the setting is, and stays when the caret leaves a source (ISC-1004)', async () => {
    await start('{"editor": {"mermaidLivePreview": false}}')
    diagramPanelHost.open(SECOND, 'expand', null)
    expect(panelShown.value).toMatchObject({ code: SECOND, origin: 'expand' })
    diagramPanelHost.follow(null, owner, false)
    expect(panelShown.value?.code).toBe(SECOND)
    closePanel()
    expect(settings.editor.mermaidLivePreview).toBe(false)
  })

  it('an expanded panel shows the edits of its own diagram with the live preview off, and of no other', async () => {
    await start('{"editor": {"mermaidLivePreview": false}}')
    diagramPanelHost.open(FIRST, 'expand', null)
    const entry = panelShown.value?.entry
    // The caret goes into another diagram and edits it: the panel is none of its business.
    diagramPanelHost.follow(SECOND, owner, true)
    diagramPanelHost.follow(`${SECOND}\n  B->>A: ho`, owner, false)
    expect(panelShown.value?.code).toBe(FIRST)
    // Into the source of the diagram it shows, and typing there: the same entry, with the new text.
    diagramPanelHost.follow(FIRST, owner, true)
    const edited = `${FIRST}\n  B --> C`
    diagramPanelHost.follow(edited, owner, false)
    expect(panelShown.value).toMatchObject({ code: edited, origin: 'expand', entry })
    // Once the caret has left, what is typed in a diagram elsewhere does not reach it.
    diagramPanelHost.follow(null, owner, false)
    diagramPanelHost.follow(SECOND, owner, true)
    diagramPanelHost.follow(`${SECOND}\n  B->>A: ho`, owner, false)
    expect(panelShown.value?.code).toBe(edited)
    // Coming back into it takes its edits up again.
    diagramPanelHost.follow(edited, owner, true)
    diagramPanelHost.follow(`${edited}\n  C --> D`, owner, false)
    expect(panelShown.value?.code).toContain('C --> D')
  })

  it('an expanded panel does not take the edits of a caret that was in another diagram when it was opened', async () => {
    await start('{"editor": {"mermaidLivePreview": false}}')
    diagramPanelHost.open(FIRST, 'expand', null)
    diagramPanelHost.follow(FIRST, owner, true)
    // Another diagram is expanded while the caret is still in the first one's source.
    diagramPanelHost.open(SECOND, 'expand', null)
    diagramPanelHost.follow(`${FIRST}\n  B --> C`, owner, false)
    expect(panelShown.value?.code).toBe(SECOND)
  })

  it('takes a live panel away when the setting is turned off elsewhere, and brings it back on', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    settings.editor.mermaidLivePreview = false
    await nextTick()
    expect(panelShown.value).toBeNull()
    settings.editor.mermaidLivePreview = true
    await nextTick()
    expect(panelShown.value).toMatchObject({ code: FIRST, origin: 'live' })
  })

  it('does not take an expanded panel away with the setting', async () => {
    await start()
    diagramPanelHost.open(FIRST, 'expand', null)
    settings.editor.mermaidLivePreview = false
    await nextTick()
    expect(panelShown.value?.code).toBe(FIRST)
  })
})

describe('the mounted panel', () => {
  const panel = (): HTMLElement | null => root.querySelector<HTMLElement>('[data-diagram-panel]')
  const svgs = (): SVGElement[] => [...root.querySelectorAll<SVGElement>('[data-panel-host] svg')]
  const viewportOf = (): HTMLElement => {
    const found = root.querySelector<HTMLElement>('[data-panel-viewport]')
    if (found === null) throw new Error('no viewport')
    return found
  }
  const frontHost = (): HTMLElement => {
    const found = [...root.querySelectorAll<HTMLElement>('[data-panel-host]')].find(
      (element) => !element.classList.contains('invisible'),
    )
    if (found === undefined) throw new Error('no front host')
    return found
  }
  const textOf = (): string =>
    svgs()
      .map((svg) => svg.textContent)
      .join('|')

  async function mountPanel(): Promise<void> {
    root = document.createElement('div')
    document.body.append(root)
    app = tooltipApp(DiagramPanel)
    app.mount(root)
    await nextTick()
  }

  async function openOn(code: string): Promise<void> {
    await mountPanel()
    diagramPanelHost.open(code, 'expand', null)
    await vi.waitFor(() => {
      expect(svgs()).toHaveLength(1)
    })
  }

  const mouse = (
    target: EventTarget,
    type: string,
    x: number,
    y: number,
    buttons = type === 'mouseup' ? 0 : 1,
  ): MouseEvent => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons,
      clientX: x,
      clientY: y,
    })
    target.dispatchEvent(event)
    return event
  }

  it('draws a panel that was opened before it was mounted, as a view restored at the start does', async () => {
    await start()
    diagramPanelHost.follow(FIRST, owner, true)
    await mountPanel()
    await vi.waitFor(() => {
      expect(svgs()).toHaveLength(1)
    })
    expect(panel()?.style.width).toBe('380px')
  })

  it.each([
    [
      'a Sankey chart',
      '---\nconfig:\n  sankey:\n    showValues: false\n---\nsankey\n\nAlpha,Beta,10\nAlpha,Gamma,20',
      'Beta',
      'Zeta',
    ],
    [
      'a requirement diagram',
      'requirementDiagram\n\n  requirement test_req {\n    id: 1\n    text: the test text.\n    risk: high\n    verifymethod: test\n  }\n',
      'the test text.',
      'changed words',
    ],
    ['a pie chart', 'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85', 'Dogs', 'Wolves'],
  ])(
    'draws the edits typed in the source of the expanded diagram, with the live preview off: %s',
    async (_name, code, from, to) => {
      await start('{"editor": {"mermaidLivePreview": false}}')
      await mountPanel()
      const doc = `top\n\n\`\`\`mermaid\n${code}\n\`\`\`\n\nbottom\n`
      const view = mountPreview(doc, 0, [diagramPanelSupport(diagramPanelHost)])
      const press = (name: string): void => {
        view.contentDOM
          .querySelector<HTMLElement>(`[data-control="${name}"]`)
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      }
      try {
        // The expand control of the drawn diagram opens the panel, and its edit-source control puts
        // the caret in the fence: the texts the two tell the panel are the ones the panel compares.
        await vi.waitFor(() => {
          expect(view.contentDOM.querySelector('[data-control="expand"]')).not.toBeNull()
        })
        press('expand')
        await vi.waitFor(() => {
          expect(svgs()).toHaveLength(1)
        })
        expect(panelShown.value?.origin).toBe('expand')
        press('source')
        expect(view.state.selection.main.head).toBeGreaterThan(doc.indexOf('```mermaid'))
        const at = view.state.doc.toString().indexOf(from)
        view.dispatch({ changes: { from: at, to: at + from.length, insert: to } })
        await vi.waitFor(() => {
          expect(textOf()).toContain(to.split(' ')[0])
        })
        expect(panelShown.value?.origin).toBe('expand')
      } finally {
        view.destroy()
      }
    },
  )

  it('shows nothing while no diagram is asked for', async () => {
    await start()
    await mountPanel()
    expect(panel()).toBeNull()
  })

  it('draws the diagram in a rounded panel with a header, in the first place of the window (ISC-1000)', async () => {
    await start()
    await openOn(FIRST)
    const found = panel()
    expect(found?.classList.contains('rounded-lg')).toBe(true)
    expect(found?.getAttribute('role')).toBe('dialog')
    expect(root.querySelector('[data-panel-header]')?.textContent).toContain('Diagram preview')
    const left = Number.parseFloat(found?.style.left ?? '')
    const top = Number.parseFloat(found?.style.top ?? '')
    const width = Number.parseFloat(found?.style.width ?? '')
    const height = Number.parseFloat(found?.style.height ?? '')
    expect(left + width).toBeLessThanOrEqual(window.innerWidth)
    expect(top + height).toBeLessThanOrEqual(window.innerHeight)
    // The bottom right of the window (jsdom has no editor pane to put it in).
    expect(left + width).toBe(window.innerWidth - 16)
    expect(top + height).toBe(window.innerHeight - 16)
  })

  it('redraws after the last key, not before, and each key puts it off again (ISC-999)', async () => {
    await start()
    await mountPanel()
    diagramPanelHost.follow(FIRST, owner, true)
    await vi.waitFor(() => {
      expect(svgs()).toHaveLength(1)
    })
    expect(textOf()).toContain('One')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    diagramPanelHost.follow(FIRST.replace('One', 'Uno'), owner, false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(100)
    diagramPanelHost.follow(FIRST.replace('One', 'Eins'), owner, false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(150)
    // 250 ms after the first edit, but only 150 after the last: not drawn yet.
    expect(textOf()).toContain('One')
    await vi.advanceTimersByTimeAsync(150)
    vi.useRealTimers()
    await vi.waitFor(() => {
      expect(textOf()).toContain('Eins')
    })
    expect(svgs()).toHaveLength(1)
  })

  it('draws the diagram it shows again when the document fonts change, as the page does', async () => {
    await start()
    await openOn(FIRST)
    const first = svgs()[0]
    redrawDiagrams()
    await vi.waitFor(() => {
      expect(svgs()).toHaveLength(1)
      expect(svgs()[0]).not.toBe(first)
    })
    expect(textOf()).toContain('One')
  })

  it('keeps the last good drawing and shows the error in a strip while the text is broken (ISC-999)', async () => {
    await start()
    await mountPanel()
    diagramPanelHost.follow(FIRST, owner, true)
    await vi.waitFor(() => {
      expect(svgs()).toHaveLength(1)
    })
    expect(root.querySelector('[data-panel-error]')).toBeNull()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    diagramPanelHost.follow(BROKEN, owner, false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    vi.useRealTimers()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-panel-error]')).not.toBeNull()
    })
    expect(textOf()).toContain('One')
    expect(svgs()).toHaveLength(1)
    // Fixing it clears the strip and draws the new text.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    diagramPanelHost.follow(FIRST.replace('One', 'Fixed'), owner, false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    vi.useRealTimers()
    await vi.waitFor(() => {
      expect(textOf()).toContain('Fixed')
    })
    expect(root.querySelector('[data-panel-error]')).toBeNull()
  })

  it('moves by its header and stays inside the window, and remembers where it was left (ISC-1000)', async () => {
    await start()
    await openOn(FIRST)
    const header = root.querySelector<HTMLElement>('[data-panel-header]')
    if (header === null) throw new Error('no header')
    const before = panel()
    const x = Number.parseFloat(before?.style.left ?? '')
    const y = Number.parseFloat(before?.style.top ?? '')
    mouse(header, 'mousedown', 500, 500)
    mouse(window, 'mousemove', 460, 470)
    await nextTick()
    expect(Number.parseFloat(panel()?.style.left ?? '')).toBe(x - 40)
    expect(Number.parseFloat(panel()?.style.top ?? '')).toBe(y - 30)
    mouse(window, 'mousemove', -9000, -9000)
    await nextTick()
    expect(panel()?.style.left).toBe('0px')
    expect(panel()?.style.top).toBe('0px')
    mouse(window, 'mouseup', -9000, -9000)
    expect(panelRect.value).toMatchObject({ x: 0, y: 0 })
    // Closed and opened again: it is where it was left, at the size it had.
    closePanel()
    await nextTick()
    expect(panel()).toBeNull()
    diagramPanelHost.open(SECOND, 'expand', null)
    await nextTick()
    expect(panel()?.style.left).toBe('0px')
    expect(panel()?.style.top).toBe('0px')
  })

  it('resizes from an edge and a corner, and not below its minimum (ISC-1000)', async () => {
    await start()
    setPanelRect({ x: 100, y: 100, width: 400, height: 300 })
    await openOn(FIRST)
    const edge = (name: string): HTMLElement => {
      const found = root.querySelector<HTMLElement>(`[data-panel-edge="${name}"]`)
      if (found === null) throw new Error(`no ${name}`)
      return found
    }
    mouse(edge('e'), 'mousedown', 500, 200)
    mouse(window, 'mousemove', 560, 200)
    mouse(window, 'mouseup', 560, 200)
    await nextTick()
    expect(panel()?.style.width).toBe('460px')
    expect(panel()?.style.left).toBe('100px')
    mouse(edge('nw'), 'mousedown', 100, 100)
    mouse(window, 'mousemove', 140, 130)
    mouse(window, 'mouseup', 140, 130)
    await nextTick()
    expect(panel()?.style.left).toBe('140px')
    expect(panel()?.style.top).toBe('130px')
    expect(panel()?.style.width).toBe('420px')
    expect(panel()?.style.height).toBe('270px')
    mouse(edge('se'), 'mousedown', 560, 400)
    mouse(window, 'mousemove', -9000, -9000)
    mouse(window, 'mouseup', -9000, -9000)
    await nextTick()
    expect(panel()?.style.width).toBe('240px')
    expect(panel()?.style.height).toBe('160px')
    expect(panelRect.value).toMatchObject({ x: 140, y: 130, width: 240, height: 160 })
  })

  it('reads a place saved for a larger window as one inside this window', async () => {
    await start()
    restorePanelRect({ x: 5000, y: 5000, width: 400, height: 300 })
    await openOn(FIRST)
    expect(Number.parseFloat(panel()?.style.left ?? '') + 400).toBeLessThanOrEqual(
      window.innerWidth,
    )
    expect(Number.parseFloat(panel()?.style.top ?? '') + 300).toBeLessThanOrEqual(
      window.innerHeight,
    )
  })

  it('zooms with the plain wheel about the pointer, and leaves Ctrl+wheel to the app (ISC-1001)', async () => {
    await start()
    await openOn(FIRST)
    const view = viewportOf()
    const transform = (): string => frontHost().style.transform
    const wheel = (ctrl: boolean): WheelEvent => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaY: -200,
        ctrlKey: ctrl,
        clientX: 200,
        clientY: 150,
      })
      view.dispatchEvent(event)
      return event
    }
    // jsdom puts the viewport at (0, 0).
    expect(transform()).toBe('translate(0px, 50px) scale(1)')
    const ctrl = wheel(true)
    expect(ctrl.defaultPrevented).toBe(false)
    expect(transform()).toBe('translate(0px, 50px) scale(1)')
    const plain = wheel(false)
    expect(plain.defaultPrevented).toBe(true)
    await nextTick()
    const match = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(transform())
    const scale = Number(match?.[3])
    expect(scale).toBeGreaterThan(1)
    // The point under the pointer stays over the same spot of the drawing.
    expect((200 - Number(match?.[1])) / scale).toBeCloseTo(200, 3)
    expect((150 - Number(match?.[2])) / scale).toBeCloseTo(100, 3)
  })

  it('pans with a drag once zoomed, and a double click goes back to the fitted view (ISC-1001)', async () => {
    await start()
    await openOn(FIRST)
    const view = viewportOf()
    view.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaY: -400,
        clientX: 200,
        clientY: 150,
      }),
    )
    const read = (): { x: number; y: number; scale: number } => {
      const match = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(
        frontHost().style.transform,
      )
      return { x: Number(match?.[1]), y: Number(match?.[2]), scale: Number(match?.[3]) }
    }
    await nextTick()
    const zoomed = read()
    expect(zoomed.scale).toBeGreaterThan(1)
    mouse(view, 'mousedown', 200, 150)
    mouse(window, 'mousemove', 190, 140)
    await nextTick()
    const moved = read()
    expect(moved.x).toBeCloseTo(zoomed.x - 10, 6)
    expect(moved.y).toBeCloseTo(zoomed.y - 10, 6)
    // A move that arrives with no button down ends the drag.
    mouse(window, 'mousemove', 100, 100, 0)
    mouse(window, 'mousemove', 50, 50)
    await nextTick()
    expect(read()).toEqual(moved)
    view.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(frontHost().style.transform).toBe('translate(0px, 50px) scale(1)')
  })

  it('lays a diagram out for the width of the page, not of the panel, so it is scaled down to fit (ISC-1001)', async () => {
    await start()
    await openOn(FIRST)
    // The panel is 380 wide, and both hosts are laid out for 960.
    expect(panel()?.style.width).toBe('380px')
    for (const host of root.querySelectorAll<HTMLElement>('[data-panel-host]'))
      expect(host.style.width).toBe('960px')
  })

  it('has zoom buttons: in and out step about the middle, and fit goes back (ISC-1001)', async () => {
    await start()
    await openOn(FIRST)
    const button = (name: string): HTMLButtonElement => {
      const found = root.querySelector<HTMLButtonElement>(`[data-panel-zoom-${name}]`)
      if (found === null) throw new Error(`no ${name} button`)
      return found
    }
    const scale = (): number => Number(/scale\(([-\d.e]+)\)/.exec(frontHost().style.transform)?.[1])
    await nextTick()
    // At the fitted view there is nothing to fit, and it can still zoom either way.
    expect(button('reset').disabled).toBe(true)
    expect(button('in').disabled).toBe(false)
    expect(button('out').disabled).toBe(false)
    const down = mouse(button('in'), 'mousedown', 1, 1)
    expect(down.defaultPrevented).toBe(true)
    button('in').click()
    await nextTick()
    expect(scale()).toBeCloseTo(1.25, 6)
    expect(button('reset').disabled).toBe(false)
    button('out').click()
    button('out').click()
    await nextTick()
    expect(scale()).toBeCloseTo(0.8, 6)
    button('reset').click()
    await nextTick()
    expect(frontHost().style.transform).toBe('translate(0px, 50px) scale(1)')
    expect(button('reset').disabled).toBe(true)
    // At the limits the button that would go further is off.
    for (let step = 0; step < 12; step++) button('in').click()
    await nextTick()
    expect(scale()).toBe(8)
    expect(button('in').disabled).toBe(true)
  })

  it('a double click of the header switches between the panel’s own size and the whole window, and keeps the own one (ISC-1000)', async () => {
    await start()
    setPanelRect({ x: 100, y: 100, width: 600, height: 500 })
    await openOn(FIRST)
    const header = root.querySelector<HTMLElement>('[data-panel-header]') ?? root
    const double = async (): Promise<void> => {
      header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      await nextTick()
    }
    // Pressing and letting go of the header without moving keeps what was saved.
    mouse(header, 'mousedown', 50, 50)
    mouse(window, 'mouseup', 50, 50)
    expect(panelRect.value).toEqual({ x: 100, y: 100, width: 600, height: 500 })
    // The first double click fills the window (the area the panel may lie in), and saves nothing for it.
    await double()
    expect(panel()?.style.left).toBe('0px')
    expect(panel()?.style.top).toBe('0px')
    expect(panel()?.style.width).toBe(`${String(window.innerWidth)}px`)
    expect(panel()?.style.height).toBe(`${String(window.innerHeight)}px`)
    expect(panelRect.value).toEqual({ x: 100, y: 100, width: 600, height: 500 })
    // The next one goes back to the size the panel was left at, which is still the saved one.
    await double()
    expect(panel()?.style.left).toBe('100px')
    expect(panel()?.style.width).toBe('600px')
    expect(panel()?.style.height).toBe('500px')
    expect(panelRect.value).toEqual({ x: 100, y: 100, width: 600, height: 500 })
  })

  it('a panel that was never moved goes to the whole window at the first double click, and back to its first size', async () => {
    await start()
    await openOn(FIRST)
    const header = root.querySelector<HTMLElement>('[data-panel-header]') ?? root
    const double = async (): Promise<void> => {
      header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      await nextTick()
    }
    expect(panel()?.style.width).toBe('380px')
    await double()
    expect(panel()?.style.width).toBe(`${String(window.innerWidth)}px`)
    expect(panelRect.value).toBeNull()
    await double()
    expect(panel()?.style.width).toBe('380px')
    expect(panel()?.style.height).toBe('280px')
    expect(panelRect.value).toBeNull()
  })

  it('fits the diagram again to the room it has on maximize and on restore, larger than its natural size only in the whole window (ISC-1054)', async () => {
    await start()
    await openOn(FIRST)
    const button = (name: string): HTMLButtonElement => {
      const found = root.querySelector<HTMLButtonElement>(`[data-panel-zoom-${name}]`)
      if (found === null) throw new Error(`no ${name} button`)
      return found
    }
    const maximize = async (): Promise<void> => {
      root
        .querySelector<HTMLElement>('[data-panel-maximize]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await nextTick()
      await nextTick()
    }
    const read = (): { x: number; y: number; scale: number } => {
      // jsdom writes a y of 0 out as nothing: translate(100px).
      const match = /translate\(([-\d.e]+)px(?:, ([-\d.e]+)px)?\) scale\(([-\d.e]+)\)/.exec(
        frontHost().style.transform,
      )
      return { x: Number(match?.[1]), y: Number(match?.[2] ?? 0), scale: Number(match?.[3]) }
    }
    await nextTick()
    // In its own size a diagram that fits is at its natural size, and zoomed in it is not fitted.
    button('in').click()
    await nextTick()
    expect(read().scale).toBeCloseTo(1.25, 6)
    // The whole window is 800 by 300 here (jsdom has no layout): the 400 by 200 drawing is fitted to the
    // height, 1.5 times its natural size, in the middle, and the zoom made before is gone.
    view.size = { width: 800, height: 300 }
    await maximize()
    expect(read()).toEqual({ x: 100, y: 0, scale: 1.5 })
    expect(button('reset').disabled).toBe(true)
    // A bigger window still does not make it larger than three times its natural size.
    // (jsdom has no resize observer, so a zoom step is what makes the panel measure again.)
    view.size = { width: 2000, height: 1500 }
    button('in').click()
    await nextTick()
    button('reset').click()
    await nextTick()
    expect(read().scale).toBe(3)
    // Zoomed in the whole window, restoring fits it again, at its natural size in the panel's own one.
    button('in').click()
    await nextTick()
    expect(read().scale).toBeGreaterThan(3)
    view.size = VIEW
    await maximize()
    expect(read()).toEqual({ x: 0, y: 50, scale: 1 })
    expect(button('reset').disabled).toBe(true)
    expect(root.querySelector('[data-panel-maximize]')?.getAttribute('data-sizing')).toBe('free')
  })

  it('keeps the size and the zoom it was given when the caret enters the source of the diagram it shows', async () => {
    await start()
    await openOn(FIRST)
    root
      .querySelector<HTMLElement>('[data-panel-maximize]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(panel()?.style.width).toBe(`${String(window.innerWidth)}px`)
    const entry = panelShown.value?.entry
    // "Edit source" on the expanded diagram, with the live preview on: the panel goes live on the same entry.
    diagramPanelHost.follow(FIRST, owner, true)
    await nextTick()
    expect(panelShown.value).toMatchObject({ code: FIRST, origin: 'live', entry })
    expect(panel()?.style.width).toBe(`${String(window.innerWidth)}px`)
    // Another diagram is another entry, and gets the panel's own size.
    diagramPanelHost.follow(SECOND, owner, true)
    await nextTick()
    expect(panelShown.value?.entry).not.toBe(entry)
    expect(panel()?.style.width).toBe('380px')
  })

  it('has a button before the close button that maximizes and restores, as the double click does', async () => {
    await start()
    setPanelRect({ x: 100, y: 100, width: 600, height: 500 })
    await openOn(FIRST)
    const header = root.querySelector<HTMLElement>('[data-panel-header]')
    const buttons = [...(header?.querySelectorAll<HTMLElement>('button') ?? [])]
    const maximize = root.querySelector<HTMLElement>('[data-panel-maximize]')
    expect(maximize).not.toBeNull()
    // Right before the close button, at the end of the header.
    expect(buttons.at(-1)?.hasAttribute('data-panel-close')).toBe(true)
    expect(buttons.at(-2)).toBe(maximize)
    expect(maximize?.getAttribute('aria-label')).toBe('Maximize')
    const click = async (): Promise<void> => {
      maximize?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await nextTick()
    }
    await click()
    expect(panel()?.style.width).toBe(`${String(window.innerWidth)}px`)
    expect(maximize?.getAttribute('aria-label')).toBe('Restore')
    expect(panelRect.value).toEqual({ x: 100, y: 100, width: 600, height: 500 })
    await click()
    expect(panel()?.style.width).toBe('600px')
    expect(maximize?.getAttribute('aria-label')).toBe('Maximize')
    // A double click on the button is not a double click on the header.
    maximize?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(panel()?.style.width).toBe('600px')
  })

  it('does not open as large as the window again after it was made that large', async () => {
    await start()
    await openOn(FIRST)
    const header = root.querySelector<HTMLElement>('[data-panel-header]') ?? root
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(panel()?.style.width).toBe(`${String(window.innerWidth)}px`)
    closePanel()
    await nextTick()
    diagramPanelHost.open(SECOND, 'expand', null)
    await nextTick()
    expect(panel()?.style.width).toBe('380px')
  })

  it('after a drag the next double click goes to the whole window, and the one after it back to where the drag left it', async () => {
    await start()
    await openOn(FIRST)
    const header = root.querySelector<HTMLElement>('[data-panel-header]') ?? root
    mouse(header, 'mousedown', 50, 50)
    mouse(window, 'mousemove', 20, 20)
    mouse(window, 'mouseup', 20, 20)
    const dragged = panelRect.value
    expect(dragged).not.toBeNull()
    await nextTick()
    const left = panel()?.style.left
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(panel()?.style.width).toBe(`${String(window.innerWidth)}px`)
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(panelRect.value).toEqual(dragged)
    expect(panel()?.style.left).toBe(left)
    expect(panel()?.style.width).toBe('380px')
  })

  it('keeps filling the window when the window changes size', async () => {
    await start()
    await openOn(FIRST)
    const header = root.querySelector<HTMLElement>('[data-panel-header]') ?? root
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    const width = window.innerWidth
    try {
      window.innerWidth = width - 200
      window.dispatchEvent(new Event('resize'))
      await nextTick()
      expect(panel()?.style.width).toBe(`${String(width - 200)}px`)
    } finally {
      window.innerWidth = width
    }
  })

  it('does not reset its place when a button of the header is double-clicked', async () => {
    await start()
    await openOn(FIRST)
    const saved = { x: 100, y: 100, width: 600, height: 500 }
    setPanelRect(saved)
    const zoom = root.querySelector<HTMLElement>('[data-panel-zoom-in]')
    zoom?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(panelRect.value).toEqual(saved)
  })

  it('takes no focus when it opens, redraws, moves, resizes or is pressed (ISC-1006)', async () => {
    await start()
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    await mountPanel()
    diagramPanelHost.follow(FIRST, owner, true)
    await vi.waitFor(() => {
      expect(svgs()).toHaveLength(1)
    })
    expect(document.activeElement).toBe(input)
    const header = root.querySelector<HTMLElement>('[data-panel-header]')
    const down = mouse(header ?? root, 'mousedown', 300, 300)
    // The press is not allowed to move the focus: its default is prevented, on the header and on the body.
    expect(down.defaultPrevented).toBe(true)
    mouse(window, 'mouseup', 300, 300)
    expect(mouse(viewportOf(), 'mousedown', 300, 300).defaultPrevented).toBe(true)
    mouse(window, 'mouseup', 300, 300)
    expect(
      mouse(root.querySelector('[data-panel-edge="se"]') ?? root, 'mousedown', 1, 1)
        .defaultPrevented,
    ).toBe(true)
    mouse(window, 'mouseup', 1, 1)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    diagramPanelHost.follow(FIRST.replace('One', 'Uno'), owner, false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    vi.useRealTimers()
    await vi.waitFor(() => {
      expect(textOf()).toContain('Uno')
    })
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('does not let a press on the close button take the focus from the editor either (ISC-1006)', async () => {
    await start()
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    await mountPanel()
    diagramPanelHost.open(FIRST, 'expand', null)
    await nextTick()
    const close = root.querySelector<HTMLElement>('[data-panel-close]')
    expect(mouse(close ?? root, 'mousedown', 5, 5).defaultPrevented).toBe(true)
    mouse(window, 'mouseup', 5, 5)
    close?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('does not draw a diagram that was asked for before the panel went to another one (ISC-998)', async () => {
    await start()
    await mountPanel()
    diagramPanelHost.follow(FIRST, owner, true)
    // Another diagram at once, while the first is still being drawn.
    diagramPanelHost.follow(SECOND, owner, true)
    await vi.waitFor(() => {
      expect(textOf()).toContain('hi')
    })
    // Give a late drawing of the first the time it would need to show up.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(svgs()).toHaveLength(1)
    expect(textOf()).not.toContain('One')
  })

  it('closes with its close button, and leaves the setting alone whatever opened it', async () => {
    await start()
    await mountPanel()
    const close = (): void => {
      root
        .querySelector<HTMLElement>('[data-panel-close]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
    diagramPanelHost.open(FIRST, 'expand', null)
    await nextTick()
    close()
    await nextTick()
    expect(panel()).toBeNull()
    expect(settings.editor.mermaidLivePreview).toBe(true)
    diagramPanelHost.follow(FIRST, owner, true)
    await nextTick()
    close()
    await nextTick()
    expect(panel()).toBeNull()
    expect(settings.editor.mermaidLivePreview).toBe(true)
    expect(fileObject()).toBeUndefined()
  })
})
