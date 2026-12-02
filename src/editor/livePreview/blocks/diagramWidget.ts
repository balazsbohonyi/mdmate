/**
 * A Mermaid diagram as a block widget: the shared container (`cm-md-box cm-md-box-whole`) with
 * Pele's drawing inside it.
 *
 * Pele and DOMPurify load lazily (`../../mermaid`), so a diagram met before they have loaded shows
 * an empty box of the size it is guessed to have, and draws when the load ends. A diagram Pele
 * cannot read shows the reason above its source in the error colour; one of a type it has no
 * drawing for shows its source with a note. The size a diagram came to is remembered by its text,
 * so a rebuilt widget starts at the height it will have and the page does not jump.
 *
 * A press puts the caret in the source (the first line of the diagram), which a selection that
 * touches the block then shows. The native `title` is never used.
 */
import { WidgetType, type EditorView } from '@codemirror/view'
import { drawDiagram } from '../../diagram'
import { box } from '../box'
import type { MermaidItem } from './scan'
import { BlockWidget } from './widgets'

/** The height of a diagram not yet drawn, in px, when its text has never been drawn before. */
const DIAGRAM_HEIGHT = 220
/** Extra height of the gap below a list that ends in this block, as for the other blocks. */
const LIST_GAP_EXTRA = 17
/** How many sizes are remembered; the oldest go first. */
const REMEMBERED = 200

/** The height each diagram text came to, newest last. */
const heights = new Map<string, number>()

function rememberHeight(code: string, height: number): void {
  if (!(height > 0)) return
  heights.delete(code)
  heights.set(code, height)
  if (heights.size > REMEMBERED) {
    const oldest = heights.keys().next()
    if (oldest.done !== true) heights.delete(oldest.value)
  }
}

/** What a widget's element holds, so one that leaves the page takes its drawing's listeners with it. */
interface Life {
  gone: boolean
  mounted: { destroy(): void } | null
}
const lives = new WeakMap<HTMLElement, Life>()

export class MermaidWidget extends BlockWidget {
  readonly kind = 'mermaid'
  readonly item: MermaidItem

  constructor(item: MermaidItem) {
    super()
    this.item = item
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof MermaidWidget &&
      other.item.source === this.item.source &&
      other.item.indent === this.item.indent &&
      other.item.shift === this.item.shift &&
      other.item.listEnd === this.item.listEnd
    )
  }

  override get estimatedHeight(): number {
    return (
      (heights.get(this.item.code) ?? DIAGRAM_HEIGHT) + (this.item.listEnd ? LIST_GAP_EXTRA : 0)
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const item = this.item
    const shell = document.createElement('div')
    shell.className = 'cm-md-mermaid-block'
    if (item.listEnd) shell.classList.add('cm-md-list-end')
    const indent = item.shift + item.indent
    if (indent !== '') {
      // The invisible stand-in for the typed whitespace, so the diagram lines up under the item's text.
      const gap = document.createElement('span')
      gap.className = 'cm-md-table-indent'
      gap.textContent = indent
      shell.append(gap)
    }
    const frame = document.createElement('div')
    frame.className = `${box.whole} ${box.kind('mermaid')} cm-md-diagram-pending`
    const host = document.createElement('div')
    host.className = 'cm-md-diagram'
    host.style.minHeight = `${heights.get(item.code) ?? DIAGRAM_HEIGHT}px`
    frame.append(host)
    shell.append(frame)

    const life: Life = { gone: false, mounted: null }
    lives.set(shell, life)
    drawDiagram(host, item.code).then(
      (outcome) => {
        if (life.gone) {
          if (outcome.state === 'drawn') outcome.mounted.destroy()
          return
        }
        frame.classList.remove('cm-md-diagram-pending')
        host.style.minHeight = ''
        if (outcome.state === 'drawn') {
          life.mounted = outcome.mounted
        } else {
          frame.classList.add('cm-md-diagram-failed')
          if (outcome.state === 'unsupported')
            showFailure(host, item.code, 'This diagram type is not supported.', true)
          else showFailure(host, item.code, outcome.message, false)
        }
        view.requestMeasure({
          read: () => shell.getBoundingClientRect().height,
          write: (height) => rememberHeight(item.code, height),
        })
      },
      () => {
        if (life.gone) return
        frame.classList.remove('cm-md-diagram-pending')
        frame.classList.add('cm-md-diagram-failed')
        host.style.minHeight = ''
        showFailure(host, item.code, 'The diagram renderer could not be loaded.', false)
      },
    )
    shell.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      // Where the widget is now: its element can outlive edits that moved it.
      const start = view.posAtDOM(shell)
      event.preventDefault()
      view.dispatch({ selection: { anchor: start + item.inside }, scrollIntoView: true })
      view.focus()
    })
    return shell
  }

  override destroy(dom: HTMLElement): void {
    const life = lives.get(dom)
    if (life === undefined) return
    life.gone = true
    life.mounted?.destroy()
    lives.delete(dom)
  }
}

/** The reason over the source, in the error colour. */
function showFailure(host: HTMLElement, code: string, reason: string, note: boolean): void {
  const message = document.createElement('div')
  message.className = note ? 'cm-md-diagram-message cm-md-diagram-note' : 'cm-md-diagram-message'
  message.textContent = reason
  const source = document.createElement('pre')
  // The code block's own size and family (box.ts), so the failed source reads like any code.
  source.className = 'cm-md-diagram-source cm-md-box-code'
  source.textContent = code
  host.replaceChildren(message, source)
}
