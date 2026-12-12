import type { Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Follower } from '@/documents/follower'
import { blankState, createView } from '@/editor/create'
import { previewEffect } from '@/editor/previewMode'
import { readingEffect } from '@/editor/readingView'
import type { PageTop, Scroller } from './linkedScroll'
import type { TabView } from './tabs'

/** Parse time a switch may take before the pane goes empty and parses in slices instead. */
const QUICK_MS = 40
/** A line put on top is held until it has been there this many frames in a row, */
const STILL_FRAMES = 2
/** and for at most this many frames. */
const MOVE_FRAMES = 30
/** One slice of that parsing: short, so another tab can be chosen meanwhile. */
const SLICE_MS = 30
/** A wait this long shows how far the parse is, */
const BAR_AFTER_MS = 200
/** but only while at least this much of it is still expected, so a short wait does not flash. */
const BAR_LEFT_MS = 300

/** The line on top of a view: where it starts, and how far above the top edge its own top is. */
interface TopLine {
  readonly pos: number
  readonly offset: number
}

function topLine(view: EditorView): TopLine {
  const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 1)
  return { pos: block.from, offset: block.top - view.scrollDOM.scrollTop }
}

/** Scrolls so that the line is where it was. */
function holdLine(view: EditorView, line: TopLine): void {
  const wanted = view.lineBlockAt(line.pos).top - line.offset
  if (Math.abs(view.scrollDOM.scrollTop - wanted) >= 1) view.scrollDOM.scrollTop = wanted
}

/** Frames after a change of room in which the line on top is held and the view measured again. */
const SETTLE_FRAMES = 10

/** Every editor on screen, so a change in the room of the panes can be told to all of them. */
const editors = new Set<PaneEditor>()

/**
 * Notes where each editor stands, just before the panes are given other sizes (a maximize, a
 * restore, a split). Call `putPlacesBack` once the panes have them.
 */
export function holdPlaces(): void {
  for (const editor of editors) editor.holdPlace()
}

/** Settles every editor whose room changed since `holdPlaces`. */
export function putPlacesBack(): void {
  for (const editor of editors) editor.putPlaceBack()
}

/**
 * Has a view work out the height of every line again for the width it has now. A wrapping view
 * keeps the heights it had for the lines that are off screen when its width changes, so one made
 * narrow and wide again held a document two or three times too tall: the scroll bar and the minimap
 * were out of scale until scrolling had drawn, and so measured, every line. The view works every
 * height out afresh when its text stops wrapping and starts again, which it reads from the
 * `white-space` of its content. A measure request made while another one writes is run in the same
 * pass of the view's measure loop, so the flip, the read of it and the flip back all happen before
 * the next paint, and nothing shows in between.
 *
 * Two of these asked in one frame (a maximize settles the panes twice: the layout, then the sizes the
 * splitter reports) run their first writes in the same pass. The second would read the first's `pre`
 * as the style to go back to, and put it back for good: the pane stopped wrapping while the setting
 * said it did, since an inline style beats the class. So a flip that is open is joined, not repeated.
 */
const flipped = new WeakSet<EditorView>()

function refreshHeights(view: EditorView): void {
  const content = view.contentDOM
  const nothing = (): null => null
  view.requestMeasure({
    read: nothing,
    write: () => {
      if (flipped.has(view)) return
      flipped.add(view)
      const before = content.style.whiteSpace
      content.style.whiteSpace = 'pre'
      view.requestMeasure({
        read: nothing,
        write: () => {
          content.style.whiteSpace = before
          flipped.delete(view)
          // The pass after this one reads the wrapping text again and works the heights out.
          view.requestMeasure({ read: nothing, write: () => undefined })
        },
      })
    },
  })
}

/**
 * The editor of one pane. The view is made once and lives as long as the pane; each tab's state
 * is swapped in with `setState`, which keeps a tab switch cheap. Whether a tab shows live preview
 * or raw Markdown belongs to the tab, not to its pane, so the view is told with every tab shown: a
 * tab that was last shown in another pane still comes up in its own. A tab whose text is not parsed far enough to be drawn rendered leaves the pane
 * empty until it is, and a long wait reports how far the parse has got. A tab of a file above the
 * size limit is plain source unless it was asked to be rendered; then it waits for its whole text,
 * and is in live preview whatever its view.
 */
export class PaneEditor {
  readonly #parent: HTMLElement
  #view: EditorView | undefined
  #shown: Follower | undefined
  #tabView: TabView = 'live'
  /** Stops the parsing of a tab that is not on screen yet, or null when none is waited for. */
  #stopWaiting: (() => void) | null = null
  /** Whether that tab is to take the keyboard, and what had it when it was asked for. */
  #focusWanted: { from: Element | null } | null = null

  /** Tells the host how far from the right edge the minimap and the scrollbar end, when it changes. */
  #watchRoom: ResizeObserver | undefined
  #watchMinimap: MutationObserver | undefined
  #onRoom: ((right: number, minimap: number) => void) | undefined

  /** Called once when a tab is next put on screen. */
  readonly #afterPut = new Set<() => void>()

  /** Told when the page is scrolled, by the reader or by anything else. */
  #onScroll: (() => void) | undefined

  /** Takes the percentage the progress bar is to show, or null to take the bar away. */
  readonly #report: (percent: number | null) => void

  /** The line on top and the size of the view, as `holdPlace` found them. */
  #place: { top: TopLine; width: number; height: number } | undefined
  /** Which settling is the current one; an older one stops when a newer one starts. */
  #placing = 0

  constructor(parent: HTMLElement, report: (percent: number | null) => void = () => undefined) {
    this.#parent = parent
    this.#report = report
    editors.add(this)
  }

  /** Notes the line on top and the size of the view, before its pane gets other room. */
  holdPlace(): void {
    const view = this.#view
    if (view === undefined) {
      this.#place = undefined
      return
    }
    const scroller = view.scrollDOM
    this.#place = { top: topLine(view), width: scroller.clientWidth, height: scroller.clientHeight }
  }

  /**
   * When the pane has other room than `holdPlace` saw, measures the view again and puts the line
   * back on top for a few frames. Left alone, a view whose pane was made much narrower and then
   * wide again kept a viewport worked out for the old width: it drew lines above the screen, no
   * minimap, and the reader saw an empty page until the next scroll.
   */
  putPlaceBack(): void {
    const view = this.#view
    const place = this.#place
    if (view === undefined || place === undefined) return
    const scroller = view.scrollDOM
    if (scroller.clientWidth === place.width && scroller.clientHeight === place.height) return
    const run = ++this.#placing
    // A change of width leaves the heights of the lines off screen as they were at the old width.
    if (scroller.clientWidth !== place.width) refreshHeights(view)
    let frames = SETTLE_FRAMES
    const settle = (): void => {
      if (this.#view !== view || run !== this.#placing) return
      view.requestMeasure()
      holdLine(view, place.top)
      if (--frames > 0) requestAnimationFrame(settle)
    }
    settle()
  }

  /** The view, once a tab has been shown. */
  get view(): EditorView | undefined {
    return this.#view
  }

  /** The view of the tab on show. */
  get tabView(): TabView {
    return this.#tabView
  }

  /**
   * Shows a tab's follower, rendered on request or not, in the tab's view: live preview, raw
   * Markdown or reading. Does nothing when it is already the one chosen, drawn the same way.
   */
  show(follower: Follower, focus = false, rendered = false, view: TabView = 'live'): void {
    const again = follower === this.#shown
    if (again && rendered === follower.rendered && view === this.#tabView) return
    this.#tabView = view
    const had = this.#view?.hasFocus === true || (again && this.#focusWanted !== null)
    this.#letGo()
    this.#shown = follower
    this.#focusWanted = focus || had ? { from: document.activeElement } : null
    follower.render(rendered)
    this.#applyMode()
    const began = performance.now()
    const from = follower.parseShare()
    if (follower.prepare(QUICK_MS)) {
      this.#put(follower)
      return
    }
    this.#view?.setState(blankState())
    this.#waitFor(follower, began, from)
  }

  /** Switches the tab on show to another view. The line on top of the page stays on top. */
  setView(view: TabView): void {
    // A tab that was just shown has its view already, and its own scroll to restore.
    if (view === this.#tabView) return
    this.#tabView = view
    const editor = this.#view
    const top = editor === undefined ? null : topLine(editor)
    this.#applyMode()
    if (editor === undefined || top === null) return
    // A view draws blocks, gutters and marks of other heights, and the measuring that settles them
    // takes a frame or two: the line goes back to where it was after each.
    let frames = 3
    const hold = (): void => {
      if (this.#view !== editor) return
      holdLine(editor, top)
      if (--frames > 0) requestAnimationFrame(hold)
    }
    holdLine(editor, top)
    requestAnimationFrame(hold)
  }

  /**
   * What a linked tab shown here can do for its partner: say which line is on top and put one
   * there. The line is a position and how far into its block the top edge is, which holds across
   * views that draw the text at other heights.
   */
  scroller(): Scroller {
    // The text as it is now is the one scrolls are compared with, so the first scroll is not an edit.
    this.#docAtLastScroll = this.#view?.state.doc
    return {
      read: () => {
        const view = this.#view
        if (view === undefined) return null
        const top = view.scrollDOM.scrollTop
        const block = view.lineBlockAtHeight(top + 1)
        const fraction = block.height > 0 ? (top - block.top) / block.height : 0
        return { pos: block.from, fraction: Math.min(1, Math.max(0, fraction)) }
      },
      apply: (line, moved) => {
        this.#putOnTop(line, moved)
      },
      offset: () => this.#view?.scrollDOM.scrollTop ?? 0,
      edited: () => {
        const doc = this.#view?.state.doc
        const changed = doc !== undefined && doc !== this.#docAtLastScroll
        this.#docAtLastScroll = doc
        return changed
      },
    }
  }

  /** The text as it was at the last scroll asked about, to tell a scroll that comes with an edit. */
  #docAtLastScroll: Text | undefined

  /** Counts the moves of the page for a link and the reader's own, so a newer stops an older. */
  #moves = 0

  /**
   * Puts a line on top and keeps it there until the page stops moving: lines that were never drawn
   * have only estimated heights, and heights keep changing as they are measured and parsed. It is
   * done when the line has been where it should be for two frames in a row, after a long while, or
   * when the text changes: someone is typing, and pinning the page to a line then costs every key.
   * `moved` hears each offset set, so the scroll events they cause are known for what they are.
   */
  #putOnTop(line: PageTop, moved: (offset: number) => void): void {
    const view = this.#view
    if (view === undefined) return
    const move = ++this.#moves
    /** True when the offset had to be set. */
    const set = (): boolean => {
      const block = view.lineBlockAt(Math.min(line.pos, view.state.doc.length))
      const wanted = Math.max(0, block.top + line.fraction * block.height)
      if (Math.abs(view.scrollDOM.scrollTop - wanted) < 1) return false
      view.scrollDOM.scrollTop = wanted
      moved(view.scrollDOM.scrollTop)
      return true
    }
    set()
    const text = view.state.doc
    let still = 0
    let frames = 0
    const again = (): void => {
      if (this.#view !== view || this.#moves !== move || view.state.doc !== text) return
      still = set() ? 0 : still + 1
      if (still < STILL_FRAMES && ++frames < MOVE_FRAMES) requestAnimationFrame(again)
    }
    requestAnimationFrame(again)
  }

  /** True while the tab chosen is still being parsed and the pane shows nothing of it. */
  get waiting(): boolean {
    return this.#stopWaiting !== null
  }

  /** Calls `then` when a tab is next put on screen, once. Returns the way to take the call back. */
  afterPut(then: () => void): () => void {
    this.#afterPut.add(then)
    return () => {
      this.#afterPut.delete(then)
    }
  }

  /** Calls `listener` on every scroll of the page; a new call replaces the one before. */
  watchScroll(listener: () => void): void {
    this.#onScroll = listener
  }

  focus(): void {
    if (this.#stopWaiting === null) this.#view?.focus()
    else this.#focusWanted = { from: document.activeElement }
  }

  /**
   * Calls `report` with the room the scrollbar and the minimap take at the right of the view, and
   * the minimap's share of it (0 with no minimap), now and whenever it changes, so a button laid
   * over the editor can sit by them. The room is made by padding on the scroller, so its content
   * box is what changes.
   */
  watchRoom(report: (right: number, minimap: number) => void): void {
    this.#onRoom = report
    this.#measureRoom()
  }

  #measureRoom(): void {
    const view = this.#view
    if (view === undefined || this.#onRoom === undefined) return
    const scroller = view.scrollDOM
    // The minimap as it is drawn, not as it is planned: it is placed after its size is measured.
    const drawn = view.dom.querySelector<HTMLElement>('.cm-md-minimap')?.offsetWidth ?? 0
    this.#onRoom(scroller.offsetWidth - scroller.clientWidth + drawn, drawn)
    if (this.#watchRoom !== undefined || this.#watchMinimap !== undefined) return
    if (typeof ResizeObserver !== 'undefined') {
      this.#watchRoom = new ResizeObserver(() => {
        this.#measureRoom()
      })
      this.#watchRoom.observe(scroller)
    }
    // A tab put in this view makes a new minimap after the room was measured, and when the room it
    // takes is the same as before, the scroller does not resize and nothing else says it is there.
    if (typeof MutationObserver !== 'undefined') {
      this.#watchMinimap = new MutationObserver(() => {
        this.#measureRoom()
      })
      this.#watchMinimap.observe(view.dom, { childList: true })
    }
  }

  /** Gives the state back to its follower and removes the view. */
  destroy(): void {
    editors.delete(this)
    this.#watchRoom?.disconnect()
    this.#watchRoom = undefined
    this.#watchMinimap?.disconnect()
    this.#watchMinimap = undefined
    this.#letGo()
    this.#shown = undefined
    this.#view?.destroy()
    this.#view = undefined
  }

  /**
   * Gives the chosen tab back. One still waited for was never in this view, and by now another
   * pane may show it, so it is left alone.
   */
  #letGo(): void {
    if (this.#stopWaiting === null) this.#shown?.park()
    else this.#stopWaiting()
  }

  #put(follower: Follower): void {
    if (this.#view === undefined) {
      this.#view = createView(this.#parent, follower.state)
      this.#view.scrollDOM.addEventListener('scroll', () => this.#onScroll?.(), { passive: true })
      // A reader who takes over the page ends the settling of a move made for a link.
      for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
        this.#view.dom.addEventListener(
          type,
          () => {
            this.#moves++
          },
          { passive: true, capture: true },
        )
      }
    }
    follower.show(this.#view)
    for (const then of [...this.#afterPut]) {
      this.#afterPut.delete(then)
      then()
    }
    // The one place a view is made; once the observer is attached this does nothing more.
    this.#measureRoom()
    const wanted = this.#focusWanted
    this.#focusWanted = null
    if (wanted === null) return
    // After a wait the owner may have gone somewhere else, and the keyboard stays there.
    const now = document.activeElement
    if (now === wanted.from || now === document.body || this.#parent.contains(now)) {
      this.#view.focus()
    }
  }

  /** Parses `follower` in slices, from a wait that began at `began` with `from` of it done. */
  #waitFor(follower: Follower, began: number, from: number): void {
    let timer: ReturnType<typeof setTimeout> | undefined
    /** The percentage on screen, or null while there is no bar. */
    let told: number | null = null
    const tell = (): void => {
      const share = follower.parseShare()
      if (told === null) {
        const waited = performance.now() - began
        if (waited < BAR_AFTER_MS) return
        // At the rate so far. With nothing done the wait has no end in sight.
        const left = share > from ? ((1 - share) * waited) / (share - from) : Infinity
        if (left < BAR_LEFT_MS) return
      }
      // 100 is the tab on screen. An edit made elsewhere can set the parse back, never the figure.
      const percent: number = Math.max(told ?? 0, Math.min(99, Math.floor(share * 100)))
      if (percent === told) return
      told = percent
      this.#report(percent)
    }
    const end = (): void => {
      this.#stopWaiting = null
      if (told !== null) this.#report(null)
    }
    const step = (): void => {
      if (!follower.prepare(SLICE_MS)) {
        tell()
        timer = setTimeout(step)
        return
      }
      end()
      this.#put(follower)
    }
    // A frame first, so the marked tab and the empty area are painted before the parsing starts.
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(step)
    })
    this.#stopWaiting = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      end()
    }
  }

  #applyMode(): void {
    if (this.#shown === undefined) return
    // Through the follower, so the document knows it is a setting and not an edit.
    const { state, rendered } = this.#shown
    const view = this.#tabView
    // Reading is a live preview that cannot be edited, so it needs the preview first.
    const effects = [
      previewEffect(state, view !== 'source' || rendered),
      readingEffect(state, view === 'reading'),
    ]
    for (const effect of effects) if (effect !== null) this.#shown.reconfigure(effect)
  }
}
