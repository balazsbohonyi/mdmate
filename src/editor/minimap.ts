import { syntaxTree } from '@codemirror/language'
import { StateEffect, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { highlightTree, tagHighlighter } from '@lezer/highlight'
import { settings } from '@/lib/settings'
import { CONTENT_PADDING_X } from './documentWidth'
import { reaching, type Stretch } from './findScan'
import { tokenHighlight } from './highlight'
import { MatchFollow } from './matchFollow'
import { searchHitsOf } from './matchTicks'
import {
  layoutMinimap,
  markRuns,
  MINIMAP_PAD,
  minimapSize,
  positionForShade,
  rowRuns,
  type MinimapRow,
  type MinimapSize,
  type Span,
} from './minimapModel'
import { pictureColumn, picturesNeedColumn } from './livePreview/blocks/field'
import { draggedPlace, pressedPlace, shadeOf } from './minimapPage'
import { handOverSizes, onThumbnail } from './minimapPictures'
import { linePosition, watchPointer, type Drawn } from './minimapPointer'
import { drawsPreview, paintPage, readPage, type PageRead } from './minimapPreview'

/**
 * The minimap, as in VS Code (`editor.minimap`, on by default): the file's text as small blocks at
 * the right of the editor, left of the scrollbar, colored by syntax where the file is parsed.
 * Unlike VS Code, a text that would fit its pane without scrolling has none, and has its room.
 *
 * It also marks the selection behind the text, and over it the Find bar's matches and the folder
 * search's hits; a row with a mark is tinted from side to side, so a short one is seen.
 *
 * In a live preview tab it is a picture of the page instead (`minimapPreview.ts`): the same marks,
 * shade and pointer over what the page shows, tables and pictures included.
 *
 * It is a canvas painted from the document's text, since only the lines near the view are in the
 * page. It lies beside the scroller, over room the scroller keeps free at its end, so wrapped text
 * never goes under it and a long unwrapped line can be scrolled clear of it. `minimapModel.ts` says
 * what to draw. The colors are theme tokens, read from the page and read again when the theme on
 * the root changes. One drawing per frame at most: every cause asks for the same measure.
 */

const views = new Set<EditorView>()

/** The minimap that holds the room in each view's scroller. */
const owners = new WeakMap<EditorView, object>()

/** The most letters between two rows that one pass over the syntax tree still covers. */
const GAP_MAX = 500

/** How strongly a row with a mark is tinted across its width. */
const BAND = 0.35

/**
 * How strongly the page itself is drawn: its text, headings, code, rules, pictures and logos. The
 * minimap is there to show where you are and what is where, so it stays a soft shape beside the
 * text; the marks that say where something is (a match, the selection) are not part of it.
 */
const MARK_ALPHA = 0.6

/** The shapes the minimap has made from an SVG path, so a path is parsed once and not on every paint. */
const shapes = new Map<string, Path2D>()

function shapeOf(path: string): Path2D {
  let shape = shapes.get(path)
  if (shape === undefined) {
    shape = new Path2D(path)
    shapes.set(path, shape)
  }
  return shape
}

/** The theme tokens of the marks: the editor's own for a selection and for a match. */
const SELECTION = 'selection'
const FOUND = 'find-match-active'

/** Is this token the page's own, so it is drawn quietly, and not a mark that has to stand out. */
const isPage = (token: string): boolean => token !== SELECTION && token !== FOUND

const selects = (state: EditorState): boolean => state.selection.ranges.some((r) => !r.empty)

/** What finds the stretches of a list, given in any order, that reach into a part of the text. */
function finder(list: readonly Stretch[]): (from: number, to: number) => Stretch[] {
  const sorted = [...list].sort((a, b) => a.from - b.from)
  const starts = sorted.map((s) => s.from)
  const ends = sorted.map((s) => s.to)
  return (from, to) => reaching(starts, ends, from, to)
}

/** Says the setting changed. */
const refresh = StateEffect.define<null>()

/** The theme tokens syntax is colored with, as `highlight.ts` names them. */
const tokenOf = (color: unknown): string | null =>
  typeof color === 'string' ? (/^var\(--([\w-]+)\)$/.exec(color)?.[1] ?? null) : null

const highlighter = tagHighlighter(
  tokenHighlight.specs.flatMap((spec) => {
    const token = tokenOf(spec.color)
    return token === null ? [] : [{ tag: spec.tag, class: token }]
  }),
)

interface Measured {
  /** Null when there is no minimap: it is off, or the pane is too narrow. */
  readonly size: MinimapSize | null
  readonly right: number
  readonly bottom: number
  readonly height: number
  /** The height of all of the text at the full width of the pane. */
  readonly content: number
  readonly ratio: number
  readonly top: number
  readonly end: number
  /** What the canvas shows of a live preview page, or null where it draws the text. */
  readonly page: PageRead | null
}

/**
 * The height of all of the text as it would be with no minimap, which says whether it is to have
 * one. A height that does not hang on whether the minimap is there cannot take it away and bring it
 * back in turns, as a picture shrinking with a narrower column would. Where the minimap's room is
 * held, the page is laid out once without it and put back before anything is painted; a text over
 * two panes tall scrolls either way and is spared that.
 */
function heightAtFullWidth(scroller: HTMLElement): number {
  const { paddingInlineEnd, scrollbarGutter } = scroller.style
  const beside = scroller.scrollHeight
  if (paddingInlineEnd === '' || beside > 2 * scroller.clientHeight) return beside
  const { scrollTop, scrollLeft } = scroller
  scroller.style.paddingInlineEnd = ''
  scroller.style.scrollbarGutter = ''
  const full = scroller.scrollHeight
  scroller.style.paddingInlineEnd = paddingInlineEnd
  scroller.style.scrollbarGutter = scrollbarGutter
  // With less to scroll, the page pulls the scroll place back, down or across.
  if (scroller.scrollTop !== scrollTop) scroller.scrollTop = scrollTop
  if (scroller.scrollLeft !== scrollLeft) scroller.scrollLeft = scrollLeft
  return full
}

/** The size the minimap has in this view as it is now, or null for none. */
function sizeIn(view: EditorView): MinimapSize | null {
  if (!settings.editor.minimap) return null
  return minimapSize(view.dom.clientWidth, view.defaultCharacterWidth, pixelRatio())
}

/** How long picture sizes are gathered before the editor is told of them, in ms. */
const SIZES_MS = 50
/** How long the page has to have been still before they are told, in ms (ISC-72). */
export const SIZES_STILL_MS = 200

const pixelRatio = (): number => window.devicePixelRatio || 1

/** Gives the room the minimap took back to the text. */
function giveRoomBack(view: EditorView): void {
  view.scrollDOM.style.paddingInlineEnd = ''
  view.scrollDOM.style.scrollbarGutter = ''
}

/**
 * The colored stretches under the rows, as positions in the document, in order. Rows that lie close
 * share one pass over the tree; a long line cut short is not walked through to its end.
 */
function spansUnder(tree: ReturnType<typeof syntaxTree>, rows: readonly MinimapRow[]): Span[] {
  const spans: Span[] = []
  let from = 0
  let to = -1
  const pass = (): void => {
    if (to <= from || tree.length <= from) return
    highlightTree(
      tree,
      highlighter,
      (start, end, classes) => {
        const token = classes.slice(classes.lastIndexOf(' ') + 1)
        spans.push({ from: start, to: end, token })
      },
      from,
      to,
    )
  }
  for (const row of rows) {
    if (to < 0 || row.from - to > GAP_MAX) {
      pass()
      from = row.from
    }
    to = row.to
  }
  pass()
  return spans
}

class Minimap {
  private readonly view: EditorView
  private box: HTMLElement | null = null
  private canvas: HTMLCanvasElement | null = null
  /** The part of the file on screen, seen while the pointer is on the minimap. */
  private shade: HTMLElement | null = null
  /** An element no one sees, which turns a token into the color the page gives it. */
  private probe: HTMLElement | null = null
  private readonly colors = new Map<string, string>()
  private wrapped = settings.editor.wordWrap
  private themes: MutationObserver | null = null
  /** The Find bar's matches, followed while there is a minimap to mark them on. */
  private matches: MatchFollow | null = null
  private gone = false
  /** Stops watching the editor for the shade. */
  private unwatch: (() => void) | null = null
  /** Stops waiting for thumbnails. */
  private unhear: (() => void) | null = null
  /** The wait before the editor is told of picture sizes, so that those arriving go together. */
  private telling: number | undefined
  /** When the page last scrolled, by `performance.now`. */
  private scrolled = Number.NEGATIVE_INFINITY
  /** The column of the page sizes were last told for from here, null before a page is drawn. */
  private told: number | null = null
  /** What the last drawing showed, for what points at the minimap. */
  drawn: Drawn | null = null
  /** The room the minimap takes at the right of the scroller, in CSS pixels; 0 for none. */
  width = 0
  /** True while there is none because the text fits its pane. */
  fitted = false
  private readonly onScroll = (): void => {
    this.scrolled = performance.now()
    this.measure()
  }

  constructor(view: EditorView) {
    this.view = view
    view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true })
    // A theme is put on the root element: its name, its class and the colors a theme file sets.
    this.themes = new MutationObserver(() => {
      this.colors.clear()
      this.measure()
    })
    this.themes.observe(view.dom.ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    })
    views.add(view)
    owners.set(view, this)
    this.measure()
  }

  update(update: ViewUpdate): void {
    const wrapped = settings.editor.wordWrap
    const queried = this.matches?.update(update) ?? false
    const preview = drawsPreview(update.state)
    const changed =
      queried ||
      preview !== drawsPreview(update.startState) ||
      // A caret that only moves leaves no mark, so only a selection asks for a drawing; but on a
      // preview page it hides and shows syntax.
      (update.selectionSet && (preview || selects(update.state) || selects(update.startState))) ||
      searchHitsOf(update.state) !== searchHitsOf(update.startState) ||
      update.docChanged ||
      update.geometryChanged ||
      update.viewportChanged ||
      update.heightChanged ||
      wrapped !== this.wrapped ||
      syntaxTree(update.state) !== syntaxTree(update.startState) ||
      update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refresh)))
    this.wrapped = wrapped
    if (changed) this.measure()
  }

  destroy(): void {
    this.gone = true
    this.view.scrollDOM.removeEventListener('scroll', this.onScroll)
    this.themes?.disconnect()
    this.take()
    views.delete(this.view)
    if (owners.get(this.view) !== this) return
    owners.delete(this.view)
    // A tab switch makes the next minimap at once. The room stays for it, so no line wraps twice.
    queueMicrotask(() => {
      if (!owners.has(this.view)) giveRoomBack(this.view)
    })
  }

  private measure(): void {
    this.view.requestMeasure<Measured>({
      key: this,
      read: (view) => {
        const scroller = view.scrollDOM
        const above = scroller.scrollTop - view.documentPadding.top
        const size = sizeIn(view)
        const ratio = pixelRatio()
        const height = scroller.clientHeight
        const page =
          size !== null && height > 0 && drawsPreview(view.state)
            ? readPage(view, (size.columns * size.unit) / ratio, height)
            : null
        return {
          size,
          right: scroller.offsetWidth - scroller.clientWidth,
          bottom: scroller.offsetHeight - height,
          height,
          content: heightAtFullWidth(scroller),
          ratio,
          // A page is placed by its heights; the text is placed by its lines.
          top: page === null ? linePosition(view, above) : 0,
          end: page === null ? linePosition(view, above + height) : 0,
          page,
        }
      },
      write: (measured) => {
        // A measure asked for before the pane's state was swapped still runs after it.
        if (!this.gone) this.draw(measured)
      },
    })
  }

  /** Takes the minimap off the page. */
  private take(): void {
    this.matches?.destroy()
    this.matches = null
    this.unwatch?.()
    this.unwatch = null
    this.unhear?.()
    this.unhear = null
    window.clearTimeout(this.telling)
    this.telling = undefined
    this.box?.remove()
    this.box = null
    this.canvas = null
    this.probe = null
    this.shade = null
    this.drawn = null
    this.width = 0
  }

  private add(): { box: HTMLElement; canvas: HTMLCanvasElement } {
    if (this.box !== null && this.canvas !== null) return { box: this.box, canvas: this.canvas }
    const box = document.createElement('div')
    box.className = 'cm-md-minimap'
    box.dataset.minimap = ''
    box.setAttribute('aria-hidden', 'true')
    const canvas = document.createElement('canvas')
    const shade = document.createElement('div')
    shade.className = 'cm-md-minimap-shade'
    shade.dataset.minimapShade = ''
    const probe = document.createElement('span')
    box.append(canvas, shade, probe)
    this.unwatch = watchPointer(box, this.view, () => this.drawn)
    this.view.dom.append(box)
    this.box = box
    this.canvas = canvas
    this.probe = probe
    this.shade = shade
    this.colors.clear()
    this.matches = new MatchFollow(this.view, () => {
      this.measure()
    })
    this.unhear = onThumbnail((learned) => {
      this.measure()
      if (learned) this.tellSizes()
    })
    return { box, canvas }
  }

  private draw(measured: Measured): void {
    const { size, ratio } = measured
    if (size === null || measured.height <= 0) {
      this.fitted = false
      this.take()
      giveRoomBack(this.view)
      return
    }
    // A pixel over is what rounding leaves.
    this.fitted = measured.content <= measured.height + 1
    if (this.fitted) {
      this.take()
      giveRoomBack(this.view)
      return
    }
    const { box, canvas } = this.add()
    const roomMade = this.width !== size.width
    this.width = size.width
    box.style.width = `${String(size.width)}px`
    box.style.right = `${String(measured.right)}px`
    box.style.bottom = `${String(measured.bottom)}px`
    const scroller = this.view.scrollDOM.style
    scroller.paddingInlineEnd = `calc(${CONTENT_PADDING_X} + ${String(size.width)}px)`
    // The scrollbar's room stays when a file is too short to scroll, so nothing shifts and the
    // marks along the scrollbar are not under the minimap.
    scroller.scrollbarGutter = 'stable'
    // A page was read before the room was there, and with word wrap off its width hangs on it.
    if (roomMade && measured.page !== null) this.measure()

    const across = size.columns * size.unit
    const down = Math.max(0, Math.round(measured.height * ratio))
    // Setting a size clears the canvas, so it is only done when the size changes.
    if (canvas.width !== across) canvas.width = across
    if (canvas.height !== down) canvas.height = down
    canvas.style.width = `${String(across / ratio)}px`
    canvas.style.height = `${String(down / ratio)}px`
    canvas.style.marginLeft = `${String(MINIMAP_PAD)}px`

    const state = this.view.state
    box.dataset.minimapKind = measured.page === null ? 'text' : 'page'
    if (measured.page !== null) {
      this.drawPage(measured.page, canvas, ratio)
      // At the first drawing of a page, and when the column changes with word wrap on: with it
      // off the column follows the longest line, which typing changes.
      const { column } = measured.page
      if (this.told === null || (this.view.lineWrapping && this.told !== column)) {
        this.told = column
        this.tellSizes()
      }
      return
    }
    this.told = null
    const rowHeight = size.unit * 2
    const asked = {
      top: measured.top,
      bottom: measured.end,
      columns: size.columns,
      wrap: settings.editor.wordWrap,
      capacity: Math.floor(down / rowHeight),
    }
    const layout = layoutMinimap(state.doc, asked)
    const row = rowHeight / ratio
    const shade = { top: layout.shownFrom * row, height: layout.shownRows * row }
    this.show({
      shade,
      press: (at) => {
        const under = layout.rows[Math.min(layout.rows.length - 1, Math.floor(at / row))]
        return under === undefined ? null : { show: under.from }
      },
      drag: (top) => positionForShade(this.view.state.doc, asked, layout, top / row),
    })
    const context = canvas.getContext('2d')
    if (context === null) return
    context.clearRect(0, 0, across, down)
    const tree = syntaxTree(state)
    // A block is a little shorter than its row, so lines stay apart.
    const block = Math.max(1, rowHeight - Math.max(1, Math.round(size.unit / 2)))
    let color = ''
    const paint = (token: string, x: number, y: number, width: number, height: number): void => {
      const wanted = this.inkOf(token)
      if (wanted !== color) {
        context.fillStyle = wanted
        color = wanted
      }
      // A tint sets its own strength before it paints, and its token is never the page's.
      if (isPage(token)) context.globalAlpha = MARK_ALPHA
      context.fillRect(x, y, width, height)
      if (isPage(token)) context.globalAlpha = 1
    }
    const spans = spansUnder(tree, layout.rows)
    let next = 0
    const selected = finder(state.selection.ranges.filter((range) => !range.empty))
    const hits = finder(searchHitsOf(state))
    /** The matched columns, painted when the text is, to lie over it. */
    const found: { x: number; y: number; width: number }[] = []
    layout.rows.forEach((row, at) => {
      const y = at * rowHeight
      const line = state.doc.line(row.line)
      const text = state.doc.sliceString(row.from, row.to)
      // The row that stands for the end of its line has its break, and, cut short, the rest of it.
      const past = asked.wrap && row.to < line.to ? row.to : line.to + 1
      /** The marks that reach into the row, as offsets into its text; the row is tinted for them. */
      const tinted = (token: string, marks: readonly Stretch[]): Stretch[] => {
        const here = marks.filter((m) => m.to > row.from && m.from < past)
        if (here.length === 0) return []
        context.globalAlpha = BAND
        paint(token, 0, y, across, rowHeight)
        context.globalAlpha = 1
        return here.map((m) => ({ from: m.from - row.from, to: Math.min(m.to, past) - row.from }))
      }
      const selection = tinted(SELECTION, selected(row.from, past))
      for (const run of markRuns(text, selection, size.columns)) {
        paint(SELECTION, run.column * size.unit, y, run.length * size.unit, rowHeight)
      }
      const matched = tinted(FOUND, [
        ...(this.matches?.within(row.from, past) ?? []),
        ...hits(row.from, past),
      ])
      for (const run of markRuns(text, matched, size.columns)) {
        found.push({ x: run.column * size.unit, y, width: run.length * size.unit })
      }
      if (row.to <= row.from) return
      while ((spans[next]?.to ?? Infinity) <= row.from) next++
      const within: Span[] = []
      for (let i = next; (spans[i]?.from ?? Infinity) < row.to; i++) {
        const span = spans[i]
        if (span === undefined) break
        within.push({ from: span.from - row.from, to: span.to - row.from, token: span.token })
      }
      for (const run of rowRuns(text, within, size.columns)) {
        paint(run.token ?? 'foreground', run.column * size.unit, y, run.length * size.unit, block)
      }
    })
    for (const mark of found) paint(FOUND, mark.x, mark.y, mark.width, rowHeight)
  }

  /**
   * Has the editor guess the heights of the pictures it has not drawn from the sizes known now
   * and the column as it is. In a task of its own, as a drawing may not change the state, and only
   * once the page is still: heights changed in the middle of a scroll moved the text. The scroll
   * position is held through the change.
   */
  private tellSizes(wait: number = SIZES_MS): void {
    if (this.telling !== undefined) return
    this.telling = window.setTimeout(() => {
      this.telling = undefined
      if (this.gone || !drawsPreview(this.view.state)) return
      const still = performance.now() - this.scrolled
      if (still < SIZES_STILL_MS) {
        this.tellSizes(SIZES_STILL_MS - still)
        return
      }
      handOverSizes()
      const { contentDOM, viewport } = this.view
      const told = { column: contentDOM.clientWidth, drawn: viewport }
      if (!picturesNeedColumn(this.view.state, told)) return
      this.view.dispatch({ effects: [pictureColumn.of(told), this.view.scrollSnapshot()] })
    }, wait)
  }

  /** Puts the shade where the drawing has the screen, and keeps the drawing for the pointer. */
  private show(drawn: Drawn): void {
    this.drawn = drawn
    if (this.shade === null) return
    this.shade.style.top = `${String(drawn.shade.top)}px`
    this.shade.style.height = `${String(drawn.shade.height)}px`
  }

  private drawPage(page: PageRead, canvas: HTMLCanvasElement, ratio: number): void {
    const { screen, scale, top } = page
    const down = canvas.height / ratio
    const place = (height: number): number => linePosition(this.view, height)
    this.show({
      shade: shadeOf(screen, scale, top),
      press: (at) => ({ place: place(pressedPlace(screen, scale, top, at)) }),
      drag: (to) => {
        const above = draggedPlace(screen, scale, down, to)
        return above === 'end' ? 'end' : place(above)
      },
    })
    const context = canvas.getContext('2d')
    if (context === null) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    const state = this.view.state
    let color = ''
    const fill = (token: string, x: number, y: number, width: number, height: number): void => {
      const wanted = this.inkOf(token)
      if (wanted !== color) {
        context.fillStyle = wanted
        color = wanted
      }
      if (isPage(token)) context.globalAlpha = MARK_ALPHA
      context.fillRect(x, y, width, height)
      if (isPage(token)) context.globalAlpha = 1
    }
    const selected = finder(state.selection.ranges.filter((range) => !range.empty))
    const hits = finder(searchHitsOf(state))
    paintPage(
      state,
      page,
      {
        across: canvas.width,
        down: canvas.height,
        ratio,
        wrap: this.view.lineWrapping,
        highlighter,
        under: { token: SELECTION, within: selected },
        over: {
          token: FOUND,
          within: (from, to) => [...(this.matches?.within(from, to) ?? []), ...hits(from, to)],
        },
      },
      {
        fill,
        tint: (token, y, width, height) => {
          context.globalAlpha = BAND
          fill(token, 0, y, width, height)
          context.globalAlpha = 1
        },
        picture: (image, x, y, width, height) => {
          context.globalAlpha = MARK_ALPHA
          context.drawImage(image, x, y, width, height)
          context.globalAlpha = 1
        },
        shape: (token, path, view, x, y, size) => {
          const wanted = this.inkOf(token)
          if (wanted === '') return
          context.save()
          context.fillStyle = wanted
          context.globalAlpha = MARK_ALPHA
          context.translate(x, y)
          context.scale(size / view, size / view)
          context.fill(shapeOf(path))
          context.restore()
          // `save` and `restore` took the color the next `fill` has set along with them.
          color = ''
        },
      },
    )
  }

  private inkOf(token: string): string {
    let held = this.colors.get(token)
    if (held === undefined) {
      const probe = this.probe
      if (probe === null) return ''
      probe.style.color = `var(--${token})`
      held = getComputedStyle(probe).color
      this.colors.set(token, held)
    }
    return held
  }
}

const plugin = ViewPlugin.fromClass(Minimap)

/** The room the minimap takes at the right of a view, in CSS pixels, as the view is now. */
export function minimapWidth(view: EditorView): number {
  const held = view.plugin(plugin)
  return held === null || held.fitted ? 0 : (sizeIn(view)?.width ?? 0)
}

/** A caret brought into view lands left of the minimap. */
const margins = EditorView.scrollMargins.of((view) => {
  const width = view.plugin(plugin)?.width ?? 0
  return width === 0 ? null : { right: width }
})

const theme = EditorView.baseTheme({
  '.cm-md-minimap': {
    position: 'absolute',
    top: '0',
    // Over the text scrolled sideways beneath it, which it hides.
    zIndex: '1',
    overflow: 'hidden',
    backgroundColor: 'var(--background)',
    userSelect: 'none',
    cursor: 'default',
    touchAction: 'none',
  },
  '.cm-md-minimap canvas': { display: 'block' },
  '.cm-md-minimap-shade': {
    position: 'absolute',
    left: '0',
    right: '0',
    backgroundColor: 'var(--minimap-shade)',
    borderRadius: 'calc(var(--radius) * 1.5)',
    opacity: '0',
    pointerEvents: 'none',
  },
  '.cm-md-minimap:is([data-over], [data-dragging], [data-scrolling]) .cm-md-minimap-shade': {
    opacity: '1',
  },
  '.cm-md-minimap span': { display: 'none' },
})

/** The minimap of a document tab. The theme preview does not take it. */
export function minimap(): Extension {
  return [plugin, margins, theme]
}

/** Gives every view that is showing one update, so it asks the setting again. */
export function refreshMinimap(): void {
  for (const view of views) view.dispatch({ effects: refresh.of(null) })
}
