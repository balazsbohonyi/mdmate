import { WidgetType, type EditorView } from '@codemirror/view'
import {
  freshImageSrc,
  imageSizeOf,
  rememberImageSize,
  rememberLoadedPicture,
  type ImageSize,
} from './image'
import { cancelDrag, createHandle } from './imageHandle'
import { selectImage } from './imageSelect'
import { createMath } from '../mathWidget'
import { createSwatch, hexColor } from '../swatch'
import type {
  BlockItem,
  ImageItem,
  Inline,
  ItemMarker,
  MathBlockItem,
  TableItem,
  TableModel,
} from './scan'

/**
 * Fills `gap`, the invisible stand-in for the blanks typed before a block in a list item. Where the
 * item's marker is known, the stand-in is the marker itself (in the weight the page draws it in, and
 * a bullet as the en dash it is drawn as) and the spaces after it, so the block starts where the
 * item's text does in any font: blanks are narrower than a marker in a proportional one.
 */
export function fillIndent(
  gap: HTMLElement,
  shift: string,
  typed: string,
  marker: ItemMarker | null,
): void {
  if (marker === null) {
    gap.textContent = shift + typed
    return
  }
  const stand = document.createElement('span')
  stand.className = 'cm-md-indent-marker'
  stand.textContent = /^[-*+]$/.test(marker.text) ? '\u2013' : marker.text
  const reach = marker.column + marker.text.length + marker.after
  gap.replaceChildren(
    document.createTextNode(shift + typed.slice(0, marker.column)),
    stand,
    document.createTextNode(' '.repeat(marker.after) + typed.slice(reach)),
  )
}

/** Common ground of the block widgets: what kind of block this is, for the field and the tests. */
export abstract class BlockWidget extends WidgetType {
  abstract readonly kind: BlockItem['kind']
}

/**
 * Height of one body row of a table in px, at the default fonts (16 px text, line height 1.5): the
 * table's text is 0.95em, a body cell has 0.5em of padding above and below, and its bottom border
 * is 1px. Measured 38.98 px in Chrome. It does not follow the font settings; CodeMirror measures
 * the real height after the first draw (ISC-804, tests/editor/tableStyle.test.ts).
 */
export const ROW_HEIGHT = 39
/**
 * A table with more body rows than this is drawn in two steps: these rows at once, so the first
 * screen is cheap, and the rest after the frame. Laying out a table of 2,900 cells took about 35 ms
 * of every tab switch to the document that opens on it (ISC-6, decisions.md in phase 4).
 */
export const FIRST_ROWS = 50
/** The deferred fill of a table drawn in two steps, by its DOM, so `destroy` can stop it. */
const filling = new WeakMap<HTMLElement, () => void>()
/** The table wrapper inside an indented table's outer element, which is what CodeMirror holds. */
const wrapOf = new WeakMap<HTMLElement, HTMLElement>()
/** The padding above and below a table, in px. */
const TABLE_PADDING = 16
/**
 * What the header row is taller than a body row, in px, at the default fonts: its cells have 0.55em
 * of padding above and below where a body cell has 0.5em, which is 0.1em of the table's 15.2 px
 * text, and it has a top border of 1px that a body row lacks (the theme in `theme.ts`). The header
 * is 41.52 px against 38.98 px, measured in Chrome.
 */
export const HEADER_EXTRA = 2.5
/**
 * What the gap below a list adds to a table that ends one, in px: a body line (24 px at the default
 * text) in place of the 0.45em the table has below it.
 */
export const LIST_GAP_EXTRA = 17

/** Builds `runs` into `parent` as DOM nodes: text nodes and elements only, never markup strings. */
function appendRuns(parent: HTMLElement, runs: readonly Inline[], view: EditorView): void {
  for (const run of runs) {
    if (run.type === 'text') {
      parent.append(document.createTextNode(run.text))
    } else if (run.type === 'math') {
      // The table takes the press: a cell is one place to put the caret.
      parent.append(
        createMath(
          view,
          { tex: run.tex, display: false, source: '$' + run.tex + '$', inside: null },
          () => parent,
        ),
      )
    } else if (run.type === 'code') {
      // A hex colour gets the same square as in body text, before the code (swatch.ts).
      const color = hexColor(run.text)
      if (color !== null) parent.append(createSwatch(color))
      const code = document.createElement('code')
      code.textContent = run.text
      parent.append(code)
    } else {
      const element = document.createElement(
        run.type === 'strong'
          ? 'strong'
          : run.type === 'em'
            ? 'em'
            : run.type === 'del'
              ? 'del'
              : 'span',
      )
      if (run.type === 'link') element.className = 'cm-md-link'
      appendRuns(element, run.children, view)
      parent.append(element)
    }
  }
}

/**
 * A GFM table drawn as a read-only HTML table. Pressing a cell puts the caret in that cell's
 * source, which is what makes the table give way to its Markdown.
 */
export class TableWidget extends BlockWidget {
  readonly kind = 'table'
  readonly model: TableModel
  /** The table's own text, which is what makes two widgets for it the same widget. */
  readonly source: string
  /**
   * The whitespace a table in a list item starts after, kept so it lines up under the item's text:
   * the second copy of the item's indentation (listLayout.ts), then what is typed before the table.
   */
  readonly indent: string
  /** What the gap is drawn from (`fillIndent`): the second copy of the indentation, what is typed, the marker. */
  readonly #gap: { shift: string; typed: string; marker: ItemMarker | null }
  /** True when a list ends with this table and other content follows directly. */
  readonly listEnd: boolean

  constructor(item: TableItem) {
    super()
    this.model = item.model
    this.source = item.source
    this.indent = item.shift + item.indent
    this.#gap = { shift: item.shift, typed: item.indent, marker: item.marker }
    this.listEnd = item.listEnd
  }

  /** The same source in the same place draws the same table, so CodeMirror keeps its DOM. */
  override eq(other: WidgetType): boolean {
    return (
      other instanceof TableWidget &&
      other.source === this.source &&
      other.indent === this.indent &&
      JSON.stringify(other.#gap.marker) === JSON.stringify(this.#gap.marker) &&
      other.listEnd === this.listEnd
    )
  }

  override get estimatedHeight(): number {
    const gap = this.listEnd ? LIST_GAP_EXTRA : 0
    return (this.model.rows.length + 1) * ROW_HEIGHT + HEADER_EXTRA + TABLE_PADDING + gap
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-md-table-wrap'
    const table = document.createElement('table')
    table.className = 'cm-md-table'

    const row = (cells: TableModel['head'], tag: 'th' | 'td'): HTMLElement => {
      const tr = document.createElement('tr')
      cells.forEach((cell, column) => {
        const element = document.createElement(tag)
        const align = this.model.align[column]
        if (align) element.style.textAlign = align
        element.dataset.offset = String(cell.offset)
        appendRuns(element, cell.runs, view)
        tr.append(element)
      })
      return tr
    }
    const head = document.createElement('thead')
    head.append(row(this.model.head, 'th'))
    const body = document.createElement('tbody')
    const rows = this.model.rows
    for (const cells of rows.slice(0, FIRST_ROWS)) body.append(row(cells, 'td'))
    table.append(head, body)
    wrap.append(table)
    // `shell` is what the editor holds and what CodeMirror asks about; it is `wrap` itself unless the
    // table is indented, when it is a row of an invisible stand-in for the typed whitespace (so the
    // gap is as wide as the text it replaces, in the editor's own font) and the scrolling table.
    let shell: HTMLElement = wrap
    if (this.indent !== '') {
      shell = document.createElement('div')
      shell.className = 'cm-md-table-indented'
      const gap = document.createElement('span')
      gap.className = 'cm-md-table-indent'
      fillIndent(gap, this.#gap.shift, this.#gap.typed, this.#gap.marker)
      shell.append(gap, wrap)
    }
    // On what the editor holds: the table's own room below gives way to one line of body text.
    if (this.listEnd) shell.classList.add('cm-md-list-end')

    // The rest of a big table: one spacer row as tall as the rows it stands for, replaced by the
    // real rows in a single step after the frame, so the table is laid out once more, not often.
    const remaining = rows.length - FIRST_ROWS
    let spacer: HTMLElement | undefined
    if (remaining > 0) {
      spacer = document.createElement('tr')
      spacer.className = 'cm-md-table-rest'
      const cell = document.createElement('td')
      cell.colSpan = Math.max(1, this.model.head.length)
      cell.style.cssText = `height: ${String(remaining * ROW_HEIGHT)}px; padding: 0; border: 0`
      spacer.append(cell)
      body.append(spacer)
      const fill = (): void => {
        filling.delete(wrap)
        // The swap happens in CodeMirror's own write phase, so the new heights are measured in the
        // same pass as the DOM change and the scroll position is corrected for them.
        view.requestMeasure({
          // CodeMirror keeps one pending request per key, so each table needs a key of its own.
          key: wrap,
          read: () => undefined,
          write: () => {
            const fragment = document.createDocumentFragment()
            for (const cells of rows.slice(FIRST_ROWS)) fragment.append(row(cells, 'td'))
            spacer?.replaceWith(fragment)
            spacer = undefined
          },
        })
      }
      const idle = (window as { requestIdleCallback?: typeof requestIdleCallback })
        .requestIdleCallback
      if (idle === undefined) {
        const handle = setTimeout(fill, 0)
        filling.set(wrap, () => {
          clearTimeout(handle)
        })
      } else {
        const handle = idle.call(window, fill, { timeout: 300 })
        filling.set(wrap, () => {
          cancelIdleCallback(handle)
        })
      }
    }

    wrap.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      const target = event.target instanceof Element ? event.target : null
      let offset: number
      if (spacer !== undefined && target?.closest('.cm-md-table-rest')) {
        // Rows not drawn yet: the row under the pointer, by how far down the spacer it landed.
        const down = (event.clientY - spacer.getBoundingClientRect().top) / ROW_HEIGHT
        const index = Math.min(remaining - 1, Math.max(0, Math.floor(down)))
        offset = rows[FIRST_ROWS + index]?.[0]?.offset ?? 0
      } else {
        const cell = target?.closest<HTMLElement>('th, td')
        offset = Number(cell?.dataset.offset ?? 0)
      }
      // Where the widget is now: its DOM can outlive edits that moved the table.
      const start = view.posAtDOM(shell)
      event.preventDefault()
      view.dispatch({ selection: { anchor: start + offset }, scrollIntoView: true })
      view.focus()
    })
    // CodeMirror hands `destroy` the element returned here, which is the shell, not the wrapper.
    if (shell !== wrap) wrapOf.set(shell, wrap)
    return shell
  }

  override destroy(dom: HTMLElement): void {
    const wrap = wrapOf.get(dom) ?? dom
    wrapOf.delete(dom)
    filling.get(wrap)?.()
    filling.delete(wrap)
  }
}

/** The height of a display formula with the room around it, in px, before it is drawn. */
const MATH_HEIGHT = 56
/** The height a further line of TeX adds to that guess, in px. */
const MATH_LINE = 28

/**
 * A display formula: a centred block that gives way to its source when a selection touches it. In
 * a list item it is drawn after the item's own indentation, as a table is, and in a block quote
 * with the quote's bar and colour, since the lines that held them are replaced.
 */
export class MathBlockWidget extends BlockWidget {
  readonly kind = 'math'
  readonly item: MathBlockItem

  constructor(item: MathBlockItem) {
    super()
    this.item = item
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof MathBlockWidget &&
      other.item.source === this.item.source &&
      other.item.indent === this.item.indent &&
      other.item.shift === this.item.shift &&
      JSON.stringify(other.item.marker) === JSON.stringify(this.item.marker) &&
      other.item.quotes === this.item.quotes &&
      other.item.listEnd === this.item.listEnd
    )
  }

  override get estimatedHeight(): number {
    const lines = this.item.tex.split('\n').length
    return MATH_HEIGHT + (lines - 1) * MATH_LINE + (this.item.listEnd ? LIST_GAP_EXTRA : 0)
  }

  override toDOM(view: EditorView): HTMLElement {
    const shell = document.createElement('div')
    shell.className = 'cm-md-math-block'
    if (this.item.quotes > 0) shell.classList.add('cm-md-math-quoted')
    if (this.item.listEnd) shell.classList.add('cm-md-list-end')
    const indent = this.item.shift + this.item.indent
    if (indent !== '') {
      // The invisible stand-in for the typed whitespace, so the formula lines up under the item's text.
      const gap = document.createElement('span')
      gap.className = 'cm-md-table-indent'
      fillIndent(gap, this.item.shift, this.item.indent, this.item.marker)
      shell.append(gap)
    }
    shell.append(
      createMath(
        view,
        {
          tex: this.item.tex,
          display: true,
          source: this.item.source,
          inside: this.item.inside,
        },
        () => shell,
      ),
    )
    return shell
  }
}

/** The height of the frontmatter pill with its padding, in px. */
const PILL_HEIGHT = 44

/**
 * The frontmatter block drawn as a pill that says only "Frontmatter". Pressing it puts
 * the caret at the start of the block, which is what makes the pill give way to the YAML.
 */
export class FrontmatterWidget extends BlockWidget {
  readonly kind = 'frontmatter'
  /** The block's own text, which is what makes two widgets for it the same widget. */
  readonly source: string

  constructor(source: string) {
    super()
    this.source = source
  }

  override eq(other: WidgetType): boolean {
    return other instanceof FrontmatterWidget && other.source === this.source
  }

  override get estimatedHeight(): number {
    return PILL_HEIGHT
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-md-frontmatter'
    const pill = document.createElement('span')
    pill.className = 'cm-md-frontmatter-pill'
    pill.dataset.hint = 'Show the frontmatter'
    const label = document.createElement('span')
    label.className = 'cm-md-frontmatter-label'
    label.textContent = 'Frontmatter'
    pill.append(label)
    wrap.append(pill)
    wrap.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      // Where the widget is now: its DOM can outlive edits that moved it.
      const start = view.posAtDOM(wrap)
      event.preventDefault()
      view.dispatch({ selection: { anchor: start }, scrollIntoView: true })
      view.focus()
    })
    return wrap
  }
}

/** The height a block image holds while it loads, and when it fails. A fixed size, so nothing moves. */
const BLOCK_PLACEHOLDER = 160
/** Same, for an image inside a line of text. A badge is about this tall. */
const INLINE_PLACEHOLDER = 20
/** The padding above and below a block image, in px. */
const IMAGE_PADDING = 14

/**
 * The size an image is shown at: an `<img>` tag's `width` and `height` where it has them, with the
 * other side following the picture's own proportions when only one is given. Both given means
 * exactly that box, as a browser draws it.
 */
export function shownSize(
  natural: ImageSize,
  width: number | null,
  height: number | null,
): ImageSize {
  if (width !== null && height !== null) return { width, height }
  if (width !== null) return { width, height: (width * natural.height) / natural.width }
  if (height !== null) return { width: (height * natural.width) / natural.height, height }
  return natural
}

/** Fits `frame` to an image of this size, so it takes the space the image will fill. */
function reserve(frame: HTMLElement, size: ImageSize, block: boolean): void {
  frame.classList.add('cm-md-image-sized')
  frame.style.minHeight = ''
  frame.style.aspectRatio = `${String(size.width)} / ${String(size.height)}`
  if (block) {
    frame.style.width = '100%'
    frame.style.maxWidth = `${String(size.width)}px`
  } else {
    frame.style.width = `${String(size.width)}px`
    frame.style.maxWidth = '100%'
  }
}

/** CodeMirror anchors the scroll position on the block that holds the point this far below the top. */
const ANCHOR_PROBE_PX = 12

/** The first text line that is fully in view, and where it is on the screen. */
function firstVisibleLine(view: EditorView): { line: HTMLElement; top: number } | undefined {
  const edge = view.scrollDOM.getBoundingClientRect().top
  for (const line of view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')) {
    const top = line.getBoundingClientRect().top
    if (top >= edge) return { line, top }
  }
  return undefined
}

/**
 * The line a height change of this block would move, when CodeMirror would not make up for it, or
 * undefined. It makes up for a height change only above the block that holds a point just under
 * the top of the view. A block wholly above that point is covered, and one below the first visible
 * line moves only the text after it. A block in between (the one holding the point itself, or one
 * between it and the first line) is not covered, and the first line moves down by all of the
 * growth (ISC-72).
 *
 * Several images can load in one frame, and the first one to grow can push lines into view that
 * were hidden, so the line is picked here, before any of them has changed.
 */
export function lineItWouldMove(view: EditorView, element: HTMLElement): HTMLElement | undefined {
  const box = element.getBoundingClientRect()
  if (box.bottom <= view.scrollDOM.getBoundingClientRect().top + ANCHOR_PROBE_PX) return undefined
  const first = firstVisibleLine(view)
  return first !== undefined && box.bottom <= first.top + 1 ? first.line : undefined
}

/**
 * Runs `change`, then scrolls so `line` is exactly where it was just before. The position is read
 * now, not earlier, so it leaves out whatever other images already did in this same cycle.
 */
export function keepLine(view: EditorView, line: HTMLElement, change: () => void): void {
  const top = line.getBoundingClientRect().top
  change()
  if (!line.isConnected) return
  const moved = line.getBoundingClientRect().top - top
  if (Math.abs(moved) >= 0.5) view.scrollDOM.scrollTop += moved
}

/** What each picture's element was drawn from, so a widget that differs only in height keeps it. */
const drawnFrom = new WeakMap<HTMLElement, string>()

/**
 * An image drawn in place of its Markdown, alone on its line (a block) or inside the text. It
 * holds a fixed-size box from the first draw: the remembered size of the image when it has loaded
 * before, otherwise a placeholder. A failed or refused image keeps that box and shows its alt text,
 * so a late load or a failure never moves the text around it (ISC-72, ISC-182).
 */
export class ImageWidget extends BlockWidget {
  readonly kind = 'image'
  readonly src: string | null
  readonly alt: string
  readonly title: string | null
  readonly block: boolean
  readonly width: number | null
  readonly height: number | null
  readonly html: boolean
  readonly address: string
  /** True for a file on disk, false for a web picture or a refused address. */
  readonly local: boolean
  /** The image's own text, which a resize is written against. */
  readonly source: string
  /** True while this is the selected image: outlined, with a resize handle once it has loaded. */
  readonly selected: boolean
  readonly #item: ImageItem
  /** The width of the text column the height is guessed for, or 0 for one not told. */
  readonly #column: number
  /** The height guessed when the widget was made. A new guess makes a new widget. */
  readonly #guess: number

  constructor(item: ImageItem, selected = false, column = 0) {
    super()
    this.src = item.src
    this.alt = item.alt
    this.title = item.title
    this.block = item.block
    this.width = item.width
    this.height = item.height
    this.html = item.html
    this.address = item.address
    this.local = item.image.kind === 'local'
    this.source = item.source
    this.selected = selected
    this.#item = item
    this.#column = column
    this.#guess = this.estimatedHeight
  }

  /** This picture with its height guessed anew, for a text column `column` pixels wide. */
  inColumn(column: number): ImageWidget {
    return new ImageWidget(this.#item, this.selected, column)
  }

  /** All that its element is drawn from. */
  #drawing(): string {
    const { src, alt, title, block, width, height, source, selected } = this
    return JSON.stringify([src, alt, title, block, width, height, source, selected])
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof ImageWidget &&
      other.#guess === this.#guess &&
      other.#drawing() === this.#drawing()
    )
  }

  override updateDOM(dom: HTMLElement): boolean {
    return drawnFrom.get(dom) === this.#drawing()
  }

  /**
   * The height of a picture on a line of its own as the page will draw it, no wider than the
   * column, or the placeholder's while its size is not known. A picture inside a line says
   * nothing: CodeMirror keeps a line's old height when a widget in it changes.
   */
  override get estimatedHeight(): number {
    if (!this.block) return -1
    const known = this.src === null ? undefined : imageSizeOf(this.src)
    if (known === undefined) return BLOCK_PLACEHOLDER + IMAGE_PADDING * 2
    const { width, height } = shownSize(known, this.width, this.height)
    const room = this.#column
    const tall = room > 0 && width > room ? (height * room) / width : height
    return tall + IMAGE_PADDING * 2
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap: HTMLElement = document.createElement(this.block ? 'div' : 'span')
    wrap.className = this.block ? 'cm-md-image cm-md-image-block' : 'cm-md-image'
    if (this.selected) wrap.classList.add('cm-md-image-selected')
    const frame: HTMLElement = document.createElement(this.block ? 'div' : 'span')
    frame.className = 'cm-md-image-frame'
    wrap.append(frame)

    const known = this.src === null ? undefined : imageSizeOf(this.src)
    if (known === undefined) {
      frame.style.minHeight = `${String(this.block ? BLOCK_PLACEHOLDER : INLINE_PLACEHOLDER)}px`
    } else {
      reserve(frame, shownSize(known, this.width, this.height), this.block)
    }

    const fail = (reason: string): void => {
      frame.classList.add('cm-md-image-failed')
      frame.replaceChildren()
      const label = document.createElement('span')
      label.className = 'cm-md-image-label'
      label.textContent = this.alt === '' ? 'image' : this.alt
      frame.append(label)
      // The reason is the more useful hint on a picture that did not load; the title waits.
      delete frame.dataset.hint
      wrap.dataset.hint = reason
      view.requestMeasure()
    }

    if (this.src === null) {
      fail(
        'Not loaded: only a path inside the document folder or its workspace folder, or an https address, can load.',
      )
    } else {
      const src = this.src
      const img = document.createElement('img')
      img.alt = this.alt
      // The picture's own title is a hint drawn by the editor like the shadcn tooltip, never a
      // native `title` attribute (ISC-226). It sits on the frame, which is as wide as the picture.
      if (this.title !== null) frame.dataset.hint = this.title
      img.decoding = 'async'
      img.draggable = false
      // A tag with both sizes is that box exactly, as a browser draws it; the frame's own rule
      // would letterbox it.
      if (this.width !== null && this.height !== null) img.style.objectFit = 'fill'
      // The address of the document is nobody else's business.
      img.referrerPolicy = 'no-referrer'
      img.addEventListener('load', () => {
        if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
          fail('This image has no size the editor can use.')
          return
        }
        const size = { width: img.naturalWidth, height: img.naturalHeight }
        rememberImageSize(src, size.width, size.height)
        rememberLoadedPicture(img.getAttribute('src') ?? src, img)
        // The size goes in during the view's own measure cycle, where it is known what the
        // scroll position is and where the first line is. Applied here it could land after a
        // scroll that moved the image into the one place nothing makes up for.
        const apply = (): void => {
          reserve(frame, shownSize(size, this.width, this.height), this.block)
          frame.classList.add('cm-md-image-loaded')
          // Only a picture that has loaded can be resized.
          if (this.selected && frame.querySelector('.cm-md-image-handle') === null) {
            frame.append(createHandle(view, wrap, frame, this))
          }
        }
        view.requestMeasure({
          read: () => (wrap.isConnected ? lineItWouldMove(view, wrap) : undefined),
          write: (line: HTMLElement | undefined) => {
            if (line !== undefined) keepLine(view, line, apply)
            else apply()
            // Have the new height measured in this same cycle. A plain request is ignored while a
            // cycle runs; one with a read of its own makes the loop take another pass.
            view.requestMeasure({ read: () => null })
          },
        })
      })
      img.addEventListener('error', () => {
        fail('This image could not be loaded.')
      })
      frame.append(img)
      // A local file is asked for under its current number, not served from the webview's memory.
      img.src = freshImageSrc(src)
    }

    wrap.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      // The caret stays where it was; the click selects the image (outline, handle, keys).
      const start = view.posAtDOM(wrap)
      view.dispatch({ effects: selectImage.of({ from: start, to: start + this.source.length }) })
      view.focus()
    })
    drawnFrom.set(wrap, this.#drawing())
    return wrap
  }

  override destroy(dom: HTMLElement): void {
    cancelDrag(dom)
  }
}
