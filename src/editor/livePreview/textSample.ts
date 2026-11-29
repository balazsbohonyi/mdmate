/**
 * Keeps code lines from setting the editor's text size (P9.1-T68). CodeMirror works out every
 * height it has not measured from one line in view: it takes the first of at most 20 characters,
 * all printable ASCII. A code line has smaller text than the body, so when it was that line the
 * whole document's height was estimated again, in a large file by about 13%, and a scroll in
 * progress landed somewhere else. An empty element at its end takes such a line out of the running.
 */
import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'

/** The lines CodeMirror may take its text size from (found by trying them in the app). */
const SAMPLED = /^[ -~]{1,20}$/

class Unsampled extends WidgetType {
  override eq(): boolean {
    return true
  }
  override toDOM(): HTMLElement {
    const element = document.createElement('span')
    element.className = 'cm-md-unsampled'
    element.setAttribute('aria-hidden', 'true')
    return element
  }
}

const unsampled = Decoration.widget({ widget: new Unsampled(), side: 1 })

function build(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const doc = view.state.doc
  /** The end of the last line marked: two visible ranges can share a line. */
  let done = -1
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        if (node.name !== 'FencedCode') return undefined
        const last = doc.lineAt(Math.min(node.to, to)).number
        for (let n = doc.lineAt(Math.max(node.from, from)).number; n <= last; n++) {
          const line = doc.line(n)
          if (line.to > done && SAMPLED.test(line.text)) {
            builder.add(line.to, line.to, unsampled)
            done = line.to
          }
        }
        return false
      },
    })
  }
  return builder.finish()
}

export const textSample = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = build(view)
    }
    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      )
        this.decorations = build(update.view)
    }
  },
  { decorations: (plugin) => plugin.decorations },
)
