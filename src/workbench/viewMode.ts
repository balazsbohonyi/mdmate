import { setTabView, tabView } from './store'
import type { TabView } from './tabs'

/**
 * The view of a Markdown tab: live preview, raw source, or (from T29) reading. A view belongs to
 * the tab, not to its pane: another tab in the same pane, or one that shows the same document in
 * another pane, keeps its own, and a tab keeps its view when it moves. It lives on the tab's
 * record, so the session can write it (P9.2-T33).
 */
export type { TabView }

/** True while the tab shows its raw Markdown. Reads reactive state. */
export function isRawTab(tabId: string): boolean {
  return tabView(tabId) === 'source'
}

/**
 * The view Toggle Raw Markdown gives a tab: source from live and from reading, live from source.
 * Reading is reached only by its own button, never by this toggle.
 */
export function afterSourceToggle(view: TabView): TabView {
  return view === 'source' ? 'live' : 'source'
}

/** Switches one tab between raw Markdown and live preview. Returns the new view. */
export function toggleRaw(tabId: string): TabView {
  const next = afterSourceToggle(tabView(tabId))
  setTabView(tabId, next)
  return next
}
