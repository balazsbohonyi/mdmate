import type { EditorView } from '@codemirror/view'
import type { Follower } from '@/documents/follower'
import { blankState, createView } from '@/editor/create'
import { previewEffect } from '@/editor/previewMode'
import { readingEffect } from '@/editor/readingView'
import type { TabView } from './tabs'

/** Parse time a switch may take before the pane goes empty and parses in slices instead. */
const QUICK_MS = 40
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
  #onRoom: ((right: number) => void) | undefined

  /** Takes the percentage the progress bar is to show, or null to take the bar away. */
  readonly #report: (percent: number | null) => void

  constructor(parent: HTMLElement, report: (percent: number | null) => void = () => undefined) {
    this.#parent = parent
    this.#report = report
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

  focus(): void {
    if (this.#stopWaiting === null) this.#view?.focus()
    else this.#focusWanted = { from: document.activeElement }
  }

  /**
   * Calls `report` with the room the scrollbar and the minimap take at the right of the view, now
   * and whenever it changes, so a button laid over the editor can stay left of both. The room is
   * made by padding on the scroller, so its content box is what changes.
   */
  watchRoom(report: (right: number) => void): void {
    this.#onRoom = report
    this.#measureRoom()
  }

  #measureRoom(): void {
    const view = this.#view
    if (view === undefined || this.#onRoom === undefined) return
    const scroller = view.scrollDOM
    // The minimap as it is drawn, not as it is planned: it is placed after its size is measured.
    const drawn = view.dom.querySelector<HTMLElement>('.cm-md-minimap')?.offsetWidth ?? 0
    this.#onRoom(scroller.offsetWidth - scroller.clientWidth + drawn)
    if (this.#watchRoom !== undefined || typeof ResizeObserver === 'undefined') return
    this.#watchRoom = new ResizeObserver(() => {
      this.#measureRoom()
    })
    this.#watchRoom.observe(scroller)
  }

  /** Gives the state back to its follower and removes the view. */
  destroy(): void {
    this.#watchRoom?.disconnect()
    this.#watchRoom = undefined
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
    this.#view ??= createView(this.#parent, follower.state)
    follower.show(this.#view)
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
