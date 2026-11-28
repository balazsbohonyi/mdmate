import type { EditorView } from '@codemirror/view'
import type { Follower } from '@/documents/follower'
import { blankState, createView } from '@/editor/create'
import { previewEffect } from '@/editor/previewMode'

/** Parse time a switch may take before the pane goes empty and parses in slices instead. */
const QUICK_MS = 40
/** One slice of that parsing: short, so another tab can be chosen meanwhile. */
const SLICE_MS = 30

/**
 * The editor of one pane. The view is made once and lives as long as the pane; each tab's state
 * is swapped in with `setState`, which keeps a tab switch cheap. Whether the pane shows live
 * preview or raw Markdown belongs to the pane, not to a tab, so it is applied again every time a
 * tab is shown: a tab that was last shown in another pane, or before the toggle, still comes up in
 * the pane's mode. A tab whose text is not parsed far enough to be drawn rendered leaves the pane
 * empty until it is.
 */
export class PaneEditor {
  readonly #parent: HTMLElement
  #view: EditorView | undefined
  #shown: Follower | undefined
  #raw = false
  /** Stops the parsing of a tab that is not on screen yet, or null when none is waited for. */
  #stopWaiting: (() => void) | null = null
  /** Whether that tab is to take the keyboard, and what had it when it was asked for. */
  #focusWanted: { from: Element | null } | null = null

  constructor(parent: HTMLElement) {
    this.#parent = parent
  }

  /** The view, once a tab has been shown. */
  get view(): EditorView | undefined {
    return this.#view
  }

  /** True while the pane shows raw Markdown. */
  get raw(): boolean {
    return this.#raw
  }

  /** Shows a tab's follower. Does nothing when it is already the one chosen. */
  show(follower: Follower, focus = false): void {
    if (follower === this.#shown) return
    const had = this.#view?.hasFocus === true
    this.#letGo()
    this.#shown = follower
    this.#focusWanted = focus || had ? { from: document.activeElement } : null
    this.#applyMode()
    if (follower.prepare(QUICK_MS)) {
      this.#put(follower)
      return
    }
    this.#view?.setState(blankState())
    this.#waitFor(follower)
  }

  /** Switches the pane between raw Markdown and live preview. */
  setRaw(raw: boolean): void {
    this.#raw = raw
    this.#applyMode()
  }

  focus(): void {
    if (this.#stopWaiting === null) this.#view?.focus()
    else this.#focusWanted = { from: document.activeElement }
  }

  /** Gives the state back to its follower and removes the view. */
  destroy(): void {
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
    const wanted = this.#focusWanted
    this.#focusWanted = null
    if (wanted === null) return
    // After a wait the owner may have gone somewhere else, and the keyboard stays there.
    const now = document.activeElement
    if (now === wanted.from || now === document.body || this.#parent.contains(now)) {
      this.#view.focus()
    }
  }

  #waitFor(follower: Follower): void {
    let timer: ReturnType<typeof setTimeout> | undefined
    const step = (): void => {
      if (!follower.prepare(SLICE_MS)) {
        timer = setTimeout(step)
        return
      }
      this.#stopWaiting = null
      this.#put(follower)
    }
    // A frame first, so the marked tab and the empty area are painted before the parsing starts.
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(step)
    })
    this.#stopWaiting = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      this.#stopWaiting = null
    }
  }

  #applyMode(): void {
    if (this.#shown === undefined) return
    // Through the follower, so the document knows it is a setting and not an edit.
    const effect = previewEffect(this.#shown.state, !this.#raw)
    if (effect !== null) this.#shown.reconfigure(effect)
  }
}
