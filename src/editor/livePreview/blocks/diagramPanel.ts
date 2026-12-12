/**
 * What the editor tells the preview panel (P9.2-T9), and what it asks of it. The panel is a Vue
 * component outside `src/editor/` (`no-vue-in-editor`), so the editor knows it only through the
 * `diagramPanel` facet, as `codeCopy` knows the clipboard: a view without one has no panel, no preview
 * button, and an expand control that does nothing.
 *
 * Three things reach the panel from here (and the show-rendered button, which does not go to it):
 * - the diagram the caret is in, as the caret moves and the text changes (`follow`), for the live preview;
 * - the expand control of a drawn diagram (`diagramExpand`, T8), which opens the panel on that diagram;
 * - the preview button of a diagram's source, which opens it on that one.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import { Facet, type EditorState, type Extension } from '@codemirror/state'
import { ViewPlugin, WidgetType, type EditorView, type ViewUpdate } from '@codemirror/view'
import { mermaidEnabled } from '../../mermaid'
import { codeBlockText, icon } from '../codeCopy'
import { diagramAt, showDrawing } from './diagramSource'
import { diagramExpand } from './diagramZoom'

/** How a panel came to be opened by the diagram itself: its expand control, or the preview button. */
export type PanelOpening = 'expand' | 'preview'

/** What the preview panel does for a view. */
export interface DiagramPanelHost {
  /**
   * The caret of `owner` is in the source of the diagram `code`, or in none (null). Called when that
   * changes and on every edit inside the diagram. `entered` is true when it is another diagram than the
   * one before (the caret came in, or moved to the next), false for an edit of the same one. The panel
   * decides what to do with it: follow it when the live preview is on, nothing when it is not.
   */
  follow(code: string | null, owner: object, entered: boolean): void
  /** Opens the panel on `code`, whatever the live preview setting is. `owner` is the view that asked, or null. */
  open(code: string, how: PanelOpening, owner: object | null): void
}

/** The panel of a view. Without one, no panel is shown for its diagrams. */
export const diagramPanel = Facet.define<DiagramPanelHost, DiagramPanelHost | null>({
  combine: (values) => values[0] ?? null,
})

/**
 * The text of the Mermaid fence that has `pos` inside it, or null when `pos` is in none. A fence in a
 * quote is not drawn (D23), so it has no panel either.
 */
export function mermaidSourceAt(state: EditorState, pos: number): string | null {
  return mermaidFenceAt(state, pos)?.code ?? null
}

/** The Mermaid fence that has `pos` inside it: where it starts, and what it says. */
function mermaidFenceAt(
  state: EditorState,
  pos: number,
): { readonly from: number; readonly code: string } | null {
  // The end of a fence belongs to it, and so does its start: look both ways.
  const node = fenceAt(state, pos, 1) ?? fenceAt(state, pos, -1)
  if (node === null) return null
  for (let parent = node.parent; parent !== null; parent = parent.parent)
    if (parent.name === 'Blockquote') return null
  const info = node.getChild('CodeInfo')
  if (info === null) return null
  const word = /\S+/.exec(state.doc.sliceString(info.from, info.to))?.[0]
  const code = word === 'mermaid' ? codeBlockText(state, node.from) : null
  return code === null ? null : { from: node.from, code }
}

/** The fenced block around `pos`, looking into what starts there (1) or what ends there (-1). */
function fenceAt(state: EditorState, pos: number, side: 1 | -1): SyntaxNode | null {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side);
    node;
    node = node.parent
  )
    if (node.name === 'FencedCode') return node
  return null
}

/** How far past the caret the syntax tree is made sure of, in characters, when a view is made. */
const SETTLE = 50_000

/** Tells the panel where the caret is, and that its view has gone. */
const follower = ViewPlugin.fromClass(
  class {
    /** What the panel was last told, and where that diagram starts (kept in step with the edits). */
    told: string | null = null
    from = -1
    readonly view: EditorView

    constructor(view: EditorView) {
      this.view = view
      // A view made with its caret already in a diagram (a tab restored at the start, or come back to)
      // gets no update that moves a caret, so its panel is told here.
      const { state } = view
      ensureSyntaxTree(state, Math.min(state.doc.length, state.selection.main.head + SETTLE), 100)
      this.look(state, (pos) => pos)
    }

    update(update: ViewUpdate): void {
      if (!update.docChanged && !update.selectionSet) return
      this.look(update.state, (pos) => update.changes.mapPos(pos))
    }

    /** Tells the panel what diagram the caret is in now, if that is not what it was told last. */
    look(state: EditorState, mapPos: (pos: number) => number): void {
      const host = state.facet(diagramPanel)
      if (host === null) return
      const found = mermaidEnabled(state) ? mermaidFenceAt(state, state.selection.main.head) : null
      const code = found?.code ?? null
      // The same diagram as before if it starts where the one before did, whatever the edits above it.
      const entered = found !== null && (this.from < 0 || found.from !== mapPos(this.from))
      this.from = found?.from ?? -1
      if (code === this.told) return
      this.told = code
      host.follow(code, this.view, entered)
    }

    destroy(): void {
      if (this.told === null) return
      this.view.state.facet(diagramPanel)?.follow(null, this.view, false)
    }
  },
)

/** The panel for a view: the facet, the follower, and the expand control of its diagrams. */
export function diagramPanelSupport(host: DiagramPanelHost): Extension {
  return [
    diagramPanel.of(host),
    diagramExpand.of((code) => {
      host.open(code, 'expand', null)
    }),
    follower,
  ]
}

const previewIcon = (): SVGElement =>
  icon([
    {
      d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0',
    },
    { tag: 'circle', cx: '12', cy: '12', r: '3' },
  ])

const renderedIcon = (): SVGElement =>
  icon([
    { tag: 'rect', width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2' },
    { tag: 'circle', cx: '9', cy: '9', r: '2' },
    { d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' },
  ])

/**
 * The preview button of a Mermaid source, drawn before its copy button: it opens the panel on the
 * diagram and turns the live preview on. All buttons are alike; the block is found when one is pressed.
 */
export class PreviewWidget extends WidgetType {
  override eq(other: WidgetType): boolean {
    return other instanceof PreviewWidget
  }

  override toDOM(view: EditorView): HTMLElement {
    const button = document.createElement('span')
    button.className = 'cm-md-preview'
    button.setAttribute('role', 'button')
    button.setAttribute('aria-label', 'Preview diagram')
    // Hints in the editor are drawn from this attribute (hoverHints.ts), never from `title`.
    button.dataset.hint = 'Preview diagram'
    button.append(previewIcon())
    // A press must not move the caret, start a selection or take the focus from the text.
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
    })
    button.addEventListener('click', (event) => {
      event.preventDefault()
      const host = view.state.facet(diagramPanel)
      if (host === null || !button.isConnected) return
      const code = mermaidSourceAt(view.state, view.posAtDOM(button))
      if (code !== null) host.open(code, 'preview', view)
    })
    return button
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/**
 * The show-rendered button of a Mermaid source, drawn before its preview button: it moves the caret out
 * of the source and shows the drawn diagram, selected (`diagramSource.ts`). Only a fence that is drawn
 * when no selection touches it has one.
 */
export class RenderedWidget extends WidgetType {
  override eq(other: WidgetType): boolean {
    return other instanceof RenderedWidget
  }

  override toDOM(view: EditorView): HTMLElement {
    const button = document.createElement('span')
    button.className = 'cm-md-rendered'
    button.setAttribute('role', 'button')
    button.setAttribute('aria-label', 'Show rendered diagram')
    // Hints in the editor are drawn from this attribute (hoverHints.ts), never from `title`.
    button.dataset.hint = 'Show rendered diagram'
    button.append(renderedIcon())
    // A press must not move the caret, start a selection or take the focus from the text.
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
    })
    button.addEventListener('click', (event) => {
      event.preventDefault()
      if (!button.isConnected) return
      const item = diagramAt(view.state, view.posAtDOM(button))
      if (item !== null) showDrawing(view, item)
    })
    return button
  }

  override ignoreEvent(): boolean {
    return true
  }
}
