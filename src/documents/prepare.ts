/**
 * After a start, the restored tabs are parsed to the end in idle time, so a later switch to one is
 * drawn rendered at once (P9.1-T57). The tabs on screen come first, and nothing runs while the
 * owner types. A tab clicked before its turn is parsed by the pane that shows it. A file above
 * the size limit is left alone: only the pane that shows a render of it parses it.
 */
import type { TabId } from '@/workbench/splitTree'
import { allTabs, panesOf } from '@/workbench/splitTree'
import { workbenchLayout } from '@/workbench/store'
import { documentOfTab, followerOfTab } from './store'

/** One piece of parsing: short, so that frames keep coming and a key is not felt. */
const SLICE_MS = 10
/** How long after the last key preparing waits. */
export const QUIET_MS = 1000

let stop: (() => void) | null = null

/** Stops preparing. For a new run, and for the tests. */
export function stopPreparing(): void {
  stop?.()
}

/** Runs `step` when the page has nothing else to do. Returns what takes that back. */
function whenIdle(step: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const request = window.requestIdleCallback(step, { timeout: 2000 })
    return () => {
      window.cancelIdleCallback(request)
    }
  }
  const timer = setTimeout(step, 50)
  return () => {
    clearTimeout(timer)
  }
}

/** The first of `waiting` that a pane shows, or else the first of all. */
function next(waiting: ReadonlySet<TabId>): TabId | undefined {
  const shown = panesOf(workbenchLayout.value)
    .map((pane) => pane.activeTab)
    .find((tab) => tab !== null && waiting.has(tab))
  return shown ?? waiting.values().next().value
}

/** Parses every tab the last session brought back. For once the window is up. */
export function prepareRestoredTabs(): void {
  prepareTabs(allTabs(workbenchLayout.value))
}

/** Parses these tabs to the end, one slice at a time. */
export function prepareTabs(tabs: readonly TabId[]): void {
  stopPreparing()
  const waiting = new Set(tabs)
  let typedAt = Number.NEGATIVE_INFINITY
  let cancel: () => void = () => undefined
  const typed = (): void => {
    typedAt = Date.now()
  }
  const finish = (): void => {
    cancel()
    window.removeEventListener('keydown', typed, true)
    stop = null
  }
  const step = (): void => {
    const quiet = typedAt + QUIET_MS - Date.now()
    if (quiet > 0) {
      const timer = setTimeout(schedule, quiet)
      cancel = () => {
        clearTimeout(timer)
      }
      return
    }
    const tab = next(waiting)
    if (tab === undefined) {
      finish()
      return
    }
    // A closed tab, an image or the Settings tab has nothing to parse and is done at once, and so
    // is a file above the size limit.
    const skipped = documentOfTab(tab)?.renderable === true
    if (skipped || (followerOfTab(tab)?.prepare(SLICE_MS, 'all') ?? true)) waiting.delete(tab)
    schedule()
  }
  const schedule = (): void => {
    cancel = whenIdle(step)
  }
  window.addEventListener('keydown', typed, true)
  stop = finish
  schedule()
}
