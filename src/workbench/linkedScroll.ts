import { paneOfTab } from './splitTree'
import { workbenchLayout } from './store'
import { watch } from 'vue'
import { partnerOf, openOtherView } from './tabLinks'
import type { PaneEditor } from './paneEditor'
import type { TabId } from './splitTree'

/**
 * Linked tabs scrolling together (P9.2-T32). The line on top of one tab's page is put on top of its
 * partner's, by document position and how far into that line's block the top edge is, because live,
 * source and reading draw the same text at different heights: a percentage would not match. A tab
 * that is shown registers how to read and set its place; a partner that is not shown is told on
 * the next show.
 */

/** The line on top of a page: its position, and how far down its block the top edge is, 0 to 1. */
export interface PageTop {
  readonly pos: number
  readonly fraction: number
}

/** What a shown tab can do for its link. */
export interface Scroller {
  /** The line on top now, or null while nothing is drawn. */
  read(): PageTop | null
  /** Puts that line on top and keeps it there while the page is measured; `moved` hears each offset set. */
  apply(line: PageTop, moved: (offset: number) => void): void
  /** The scroll offset now. */
  offset(): number
  /** True when the text has changed since this was last asked, as a scroll made by typing has. */
  edited(): boolean
}

/** How long a scroll made here for the partner is known by its place, and a shown tab is let be. */
const ECHO_MS = 250
const SHOWN_MS = 200
/** Rounding and late measuring move a page by a pixel or two after it was set. */
const SAME_PX = 3
/** A scroll that comes with an edit waits this long for typing to pause, so no key pays for it. */
const TYPING_PAUSE_MS = 150
const pauses = new Map<TabId, ReturnType<typeof setTimeout>>()

/** What the link did, for the perf scenario: scrolls heard, and moves made for a partner. */
export const linkStats = { heard: 0, moved: 0, skipped: 0 }

/** The line each tab last sent its partner, so a scroll that left the top line where it was is not sent again. */
const sent = new Map<TabId, PageTop>()
/** A top line this much of a line's block away is the same line. */
const SAME_FRACTION = 0.02

const scrollers = new Map<TabId, Scroller>()
/** Where each partner that was not shown is to go when it is, and the tab it follows there. */
const waiting = new Map<TabId, { line: PageTop; from: TabId }>()
/** A scroll this module made, so its event is not taken for a reader's. */
const echoes = new Map<TabId, { offset: number; until: number }>()
/** Tabs just shown, whose first scrolls are their own place coming back. */
const settling = new Map<TabId, number>()

/**
 * Registers the tab a pane has just shown. A line that was kept for it while it was away is put on
 * top. Returns what to call when the tab is no longer the one shown.
 */
export function registerScroller(tabId: TabId, scroller: Scroller): () => void {
  scrollers.set(tabId, scroller)
  settling.set(tabId, performance.now() + SHOWN_MS)
  const kept = waiting.get(tabId)
  waiting.delete(tabId)
  // A line kept for a partner is for that partner only: with the link gone it is nobody's.
  if (kept !== undefined && partnerOf(tabId) === kept.from) move(tabId, scroller, kept.line)
  return () => {
    if (scrollers.get(tabId) === scroller) scrollers.delete(tabId)
  }
}

function move(tabId: TabId, scroller: Scroller, line: PageTop): void {
  linkStats.moved++
  // This tab was put somewhere by its partner, so what it last sent is no longer where the pair is.
  sent.delete(tabId)
  scroller.apply(line, (offset) => {
    echoes.set(tabId, { offset, until: performance.now() + ECHO_MS })
  })
}

/** True for a scroll that is only the echo of a move made here, or a tab's own place coming back. */
function isEcho(tabId: TabId, scroller: Scroller): boolean {
  const now = performance.now()
  if (now < (settling.get(tabId) ?? 0)) return true
  const echo = echoes.get(tabId)
  return (
    echo !== undefined && now < echo.until && Math.abs(scroller.offset() - echo.offset) <= SAME_PX
  )
}

/** The tab was scrolled: its partner follows, or is told when it is next shown. */
export function scrolled(tabId: TabId): void {
  const partner = partnerOf(tabId)
  const scroller = scrollers.get(tabId)
  if (partner === undefined || scroller === undefined || isEcho(tabId, scroller)) return
  linkStats.heard++
  // Typing scrolls the page to keep the caret in sight; the partner catches up when it pauses.
  clearTimeout(pauses.get(tabId))
  if (scroller.edited()) waitForPause(tabId)
  else send(tabId)
}

/** Sends the line when the text has not changed for a pause; each change in the meantime waits again. */
function waitForPause(tabId: TabId): void {
  pauses.set(
    tabId,
    setTimeout(() => {
      pauses.delete(tabId)
      if (scrollers.get(tabId)?.edited() === true) waitForPause(tabId)
      else send(tabId)
    }, TYPING_PAUSE_MS),
  )
}

/** Puts the partner on the line on top of this tab now, or when the partner is next shown. */
function send(tabId: TabId): void {
  const partner = partnerOf(tabId)
  const scroller = scrollers.get(tabId)
  if (partner === undefined || scroller === undefined) return
  const line = scroller.read()
  if (line === null) return
  const before = sent.get(tabId)
  if (before?.pos === line.pos && Math.abs(before.fraction - line.fraction) < SAME_FRACTION) {
    linkStats.skipped++
    return
  }
  sent.set(tabId, line)
  const other = scrollers.get(partner)
  if (other === undefined) waiting.set(partner, { line, from: tabId })
  else move(partner, other, line)
}

/**
 * Makes the tab a pane has just shown part of the link: its scrolls go to its partner, and a line
 * kept for it is put on top. Returns what to call when another tab takes the pane.
 */
export function followLink(tabId: TabId, editor: PaneEditor): () => void {
  editor.watchScroll(() => {
    scrolled(tabId)
  })
  // A tab still being parsed shows nothing yet: it joins when it is put on screen, so the line kept
  // for it is not set on an empty page and its own place coming back is not taken for the reader's.
  if (editor.waiting) {
    let leave: (() => void) | undefined
    const cancel = editor.afterPut(() => {
      leave = registerScroller(tabId, editor.scroller())
    })
    return () => {
      cancel()
      leave?.()
    }
  }
  return registerScroller(tabId, editor.scroller())
}

/** Puts the partner of a tab on the tab's line now, or when the partner is next shown. */
export function alignPartnerOf(tabId: TabId): void {
  const partner = partnerOf(tabId)
  const line = scrollers.get(tabId)?.read()
  if (partner === undefined || line === undefined || line === null) return
  const other = scrollers.get(partner)
  if (other === undefined) waiting.set(partner, { line, from: tabId })
  else move(partner, other, line)
}

/**
 * The other action of the view button: a linked tab shows its partner, and a tab without one opens
 * its other view to the right at the line it is on.
 */
export function openLinkedView(tabId: TabId): void {
  const had = partnerOf(tabId) !== undefined
  openOtherView(tabId)
  if (!had) alignPartnerOf(tabId)
}

/** What is kept for a tab that has left the layout goes with it, and tab ids are used again. */
watch(
  workbenchLayout,
  (layout) => {
    for (const map of [scrollers, waiting, echoes, settling, sent, pauses]) {
      for (const tabId of [...map.keys()])
        if (paneOfTab(layout, tabId) === undefined) map.delete(tabId)
    }
  },
  { flush: 'sync' },
)

/** Forgets what is kept for a tab, and every tab, as a reset does. */
export function resetLinkedScroll(): void {
  scrollers.clear()
  waiting.clear()
  echoes.clear()
  settling.clear()
  sent.clear()
  for (const timer of pauses.values()) clearTimeout(timer)
  pauses.clear()
  Object.assign(linkStats, { heard: 0, moved: 0, skipped: 0 })
}
