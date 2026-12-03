/**
 * A Mermaid diagram as a block widget: Pele's drawing, with no box around it. It is drawn like an
 * image: left-aligned at its natural width on the page, outlined when the pointer is over it and when
 * it is selected. The container with the fences shows only while its source is shown. A diagram that
 * cannot be drawn is the one case with a box: a small bordered note.
 *
 * Pele and DOMPurify load lazily (`../../mermaid`), so a diagram met before they have loaded shows
 * an empty space of the size it is guessed to have, and draws when the load ends. A diagram Pele
 * cannot read shows the reason above its source in the error colour; one of a type it has no
 * drawing for shows its source with a note. The size a diagram came to is remembered by its text,
 * so a rebuilt widget starts at the height it will have and the page does not jump.
 *
 * A press selects the diagram, as for an image (`imageSelect.ts`): it stays drawn, outlined and with
 * a resize handle, and the keys act on it. A double press, Enter, an arrow key or the edit-source
 * control puts the caret in the source (the first line of the diagram), which a selection that touches
 * the block shows; Escape there comes back (`diagramSource.ts`). A
 * `width=N` word in the fence's info string sets how wide the drawing is. The native `title` is
 * never used.
 */
import { WidgetType, type EditorView } from '@codemirror/view'
import { drawDiagram, type DiagramOutcome } from '../../diagram'
import { countDiagramOnPage, currentDrawEpoch } from '../../mermaid'
import { createChrome, drawingWidth, drawnSvg, fitChrome, watchDrawing } from './diagramDrawing'
import { createDiagramHandle } from './diagramHandle'
import { attachZoom, type DiagramZoom } from './diagramZoom'
import { cancelDrag } from './imageHandle'
import { reveal, selectImage } from './imageSelect'
import type { MermaidItem } from './scan'
import { BlockWidget, keepLine, lineItWouldMove } from './widgets'

/** The height of a diagram not yet drawn, in px, when its text has never been drawn before. */
const DIAGRAM_HEIGHT = 220
/** What the block adds around a diagram's own height, for a first guess: its padding above and below. */
const FRAME_CHROME = 18
/** Extra height of the gap below a list that ends in this block, as for the other blocks. */
const LIST_GAP_EXTRA = 17
/** How many sizes are remembered; the oldest go first. */
const REMEMBERED = 200

/** What a drawn diagram came to: its own height and width, and what the block adds around it. */
interface Size {
  readonly host: number
  /** The width of the drawing, which the minimap draws its box at. */
  readonly width: number
  /** The block's padding and border, without the gap below a list's last item. */
  readonly chrome: number
}

/** The size each diagram text came to, newest last. */
const sizes = new Map<string, Size>()

/**
 * A diagram in a list item has a narrower column than one outside, so it may draw to another
 * height, and one with a width of its own draws to a height of its own.
 */
function sizeKey(item: MermaidItem): string {
  const place = item.shift + item.indent === '' ? 'top' : 'list'
  return `${place}\n${String(item.width ?? '')}\n${item.code}`
}

function rememberSize(key: string, size: Size): void {
  if (!(size.host > 0)) return
  sizes.delete(key)
  sizes.set(key, size)
  if (sizes.size > REMEMBERED) {
    const oldest = sizes.keys().next()
    if (oldest.done !== true) sizes.delete(oldest.value)
  }
}

/** What a widget's element holds, so one that leaves the page takes its drawing's listeners with it. */
interface Life {
  gone: boolean
  mounted: { destroy(): void } | null
  /** Zoom and pan of the drawing, once it is drawn (`diagramZoom.ts`). */
  zoom: DiagramZoom | null
  /** Stops watching the host for a new drawing. */
  unwatch: (() => void) | null
  /** All the element is drawn from but the selection: whether a new widget may reuse it. */
  readonly drawing: string
  /** Shows or hides the selection (outline and handle) with no redraw. */
  select(selected: boolean): void
  /** Whether the diagram is selected now. */
  selected: boolean
}
const lives = new WeakMap<HTMLElement, Life>()

/** What a diagram's element is drawn from, selection aside: its text, its indent and its place at the end of a list. */
function drawingOf(item: MermaidItem, epoch: number): string {
  return JSON.stringify([item.source, item.indent, item.shift, item.listEnd, epoch])
}

export class MermaidWidget extends BlockWidget {
  readonly kind = 'mermaid'
  readonly item: MermaidItem
  /** True while the diagram is the selected one (`imageSelect.ts`). */
  readonly selected: boolean
  /** How often every diagram had been drawn again when this widget was made (`redrawDiagrams`). */
  readonly epoch: number

  constructor(item: MermaidItem, selected = false) {
    super()
    this.item = item
    this.selected = selected
    this.epoch = currentDrawEpoch()
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof MermaidWidget &&
      drawingOf(other.item, other.epoch) === drawingOf(this.item, this.epoch) &&
      other.selected === this.selected
    )
  }

  /** A change of selection alone is shown on the drawing that is there, which is not drawn again. */
  override updateDOM(dom: HTMLElement): boolean {
    const life = lives.get(dom)
    if (life?.drawing !== drawingOf(this.item, this.epoch)) return false
    life.select(this.selected)
    return true
  }

  /** The width the drawing came to in px, once it has been drawn in this session, or null. */
  get drawnWidth(): number | null {
    return sizes.get(sizeKey(this.item))?.width ?? null
  }

  override get estimatedHeight(): number {
    const known = sizes.get(sizeKey(this.item))
    const own = known === undefined ? DIAGRAM_HEIGHT : known.host + known.chrome
    return own + (this.item.listEnd ? LIST_GAP_EXTRA : 0)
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
    if (this.selected) shell.classList.add('cm-md-mermaid-selected')
    const frame = document.createElement('div')
    frame.className = 'cm-md-diagram-frame cm-md-diagram-pending'
    // The host is as wide as the block's room, so that Pele lays the diagram out for that width whatever
    // width the drawing is given; the outline, the handle and the controls sit in a box over the host
    // that is as wide as the drawing (`diagramDrawing.ts`).
    const figure = document.createElement('div')
    figure.className = 'cm-md-diagram-figure'
    const host = document.createElement('div')
    host.className = 'cm-md-diagram'
    // The height the drawing will have, so the block does not jump when it arrives.
    const known = sizes.get(sizeKey(item))
    // A fixed height, not a minimum: the drawing is put in the host while it is still this tall (the host
    // clips), and the height is let go in the view's own measure cycle, where the line at the top of the
    // view can be held still (see `arrive` below).
    host.style.height = `${known === undefined ? DIAGRAM_HEIGHT - FRAME_CHROME : known.host}px`
    const { chrome, box: chromeBox } = createChrome()
    figure.append(host, chrome)
    frame.append(figure)
    shell.append(frame)

    const fit = (): void => {
      fitChrome(host, chromeBox)
    }
    const life: Life = {
      gone: false,
      mounted: null,
      zoom: null,
      unwatch: null,
      drawing: drawingOf(item, this.epoch),
      selected: this.selected,
      select: (selected) => {
        life.selected = selected
        shell.classList.toggle('cm-md-mermaid-selected', selected)
        const handle = chromeBox.querySelector('.cm-md-image-handle')
        if (!selected) {
          cancelDrag(shell)
          handle?.remove()
        } else if (life.mounted !== null && handle === null) {
          chromeBox.append(createDiagramHandle(view, shell, frame, host, item, fit))
        }
      },
    }
    lives.set(shell, life)
    countDiagramOnPage(1)
    /**
     * What happens when the drawing is ready, which changes the height of the block. It runs in the view's
     * own measure cycle, with the line it would move held where it is: CodeMirror makes up for a height
     * change only above the block that holds a point just under the top of the view, so a diagram that
     * arrives in the zone below it would push the text down by all its growth (ISC-72, ISC-1009).
     */
    const arrive = (outcome: DiagramOutcome): void => {
      frame.classList.remove('cm-md-diagram-pending')
      host.style.height = ''
      if (outcome.state === 'drawn') {
        life.mounted = outcome.mounted
        // The width the fence asks for, put on the drawing now and again whenever Pele draws it anew.
        // A drawing that has a width of its own (a drag of the handle) keeps it.
        const size = (): void => {
          const svg = drawnSvg(host)
          if (svg !== null && item.width !== null && svg.style.width === '')
            svg.style.width = `${String(item.width)}px`
          fit()
        }
        size()
        if (drawnSvg(host) !== null) {
          const edit = (): void => {
            reveal(view, view.posAtDOM(shell) + item.inside)
            view.focus()
          }
          life.zoom = attachZoom(view, shell, chromeBox, host, item.code, edit)
          life.unwatch = watchDrawing(host, size, fit)
        }
        life.select(life.selected)
      } else {
        frame.classList.add('cm-md-diagram-failed')
        if (outcome.state === 'unsupported')
          showFailure(host, item.code, 'This diagram type is not supported.', true)
        else showFailure(host, item.code, outcome.message, false)
      }
    }
    drawDiagram(host, item.code).then(
      (outcome) => {
        if (life.gone) {
          if (outcome.state === 'drawn') outcome.mounted.destroy()
          return
        }
        view.requestMeasure({
          read: () => (shell.isConnected ? lineItWouldMove(view, shell) : undefined),
          write: (line: HTMLElement | undefined) => {
            if (life.gone) {
              if (outcome.state === 'drawn') outcome.mounted.destroy()
              return
            }
            if (line !== undefined) keepLine(view, line, () => arrive(outcome))
            else arrive(outcome)
            // The size it came to is read in the next pass, once the height has been let go.
            view.requestMeasure({
              read: () => ({
                host: host.getBoundingClientRect().height,
                shell: shell.getBoundingClientRect().height,
                width: drawingWidth(host),
              }),
              write: ({ host: own, shell: whole, width }) =>
                rememberSize(sizeKey(item), {
                  host: own,
                  width,
                  chrome: whole - own - (item.listEnd ? LIST_GAP_EXTRA : 0),
                }),
            })
          },
        })
      },
      () => {
        if (life.gone) return
        view.requestMeasure({
          read: () => (shell.isConnected ? lineItWouldMove(view, shell) : undefined),
          write: (line: HTMLElement | undefined) => {
            const failed = (): void => {
              frame.classList.remove('cm-md-diagram-pending')
              frame.classList.add('cm-md-diagram-failed')
              host.style.height = ''
              showFailure(host, item.code, 'The diagram renderer could not be loaded.', false)
            }
            if (line !== undefined) keepLine(view, line, failed)
            else failed()
          },
        })
      },
    )
    shell.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      // Where the widget is now: its element can outlive edits that moved it.
      const start = view.posAtDOM(shell)
      event.preventDefault()
      const act = (): void => {
        // The second press of a double click shows the source; the first has selected the diagram.
        if (event.detail >= 2) reveal(view, start + item.inside)
        else
          view.dispatch({
            effects: selectImage.of({ from: start, to: start + item.source.length }),
          })
        view.focus()
      }
      // A zoomed diagram is panned by a drag, so its press is decided on release (diagramZoom.ts).
      if (life.zoom?.press(event, act) !== true) act()
    })
    return shell
  }

  override destroy(dom: HTMLElement): void {
    const life = lives.get(dom)
    if (life === undefined) return
    life.gone = true
    countDiagramOnPage(-1)
    cancelDrag(dom)
    life.zoom?.destroy()
    life.unwatch?.()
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
