import { reactive, ref, watch } from 'vue'
import { openTabToTheRight, selectTab, tabRecord, tabView, workbenchLayout } from './store'
import { focusActiveEditor } from './focus'
import { paneOfTab, type TabId } from './splitTree'
import { showTabView } from './viewMode'

/**
 * Two tabs of one document linked, to scroll together (P9.2-T31, T32). A link is only a pair of tab
 * ids: it never reads or writes a view, so the two may show the same view and stay linked, and the
 * view button and Toggle Raw Markdown act on one tab and never on its partner. A tab has at most
 * one partner. The pair is not saved by the layout; the session writes it (P9.2-T33).
 */
const partners = reactive(new Map<TabId, TabId>())

/** Counts every link made and ended, for the session journal. */
export const linksVersion = ref(0)

/** The tab linked to this one, if any. Reads reactive state. */
export function partnerOf(tabId: TabId): TabId | undefined {
  return partners.get(tabId)
}

/** True while the tab is linked to another. */
export function isLinked(tabId: TabId): boolean {
  return partners.has(tabId)
}

/** Every link, each pair once. */
export function linkedPairs(): [TabId, TabId][] {
  return [...partners].filter(([a, b]) => a < b)
}

/** The two lines of the link icon's hint, as the tab strip shows them. */
export const LINK_HINT = ['Linked: scrolls together with its partner', 'Click to unlink'].join('\n')

/** Unlinks a tab and its partner. Both stay open and keep their views. */
export function unlinkTab(tabId: TabId): void {
  const partner = partners.get(tabId)
  if (partner === undefined) return
  partners.delete(tabId)
  partners.delete(partner)
  linksVersion.value++
}

/** Ends every link, as a restored workbench starts over. */
export function clearLinks(): void {
  if (partners.size === 0) return
  partners.clear()
  linksVersion.value++
}

/** Links two tabs, each leaving the partner it had. */
export function linkTabs(a: TabId, b: TabId): void {
  if (a === b) return
  unlinkTab(a)
  unlinkTab(b)
  partners.set(a, b)
  partners.set(b, a)
  linksVersion.value++
}

/**
 * A link ends with either tab, and with the two sharing a pane, which shows one of them. Moving a
 * tab anywhere else keeps it. Runs on every change of the layout, so a closed tab, a move, a drop
 * on an edge and a reset all reach the same rule.
 */
watch(
  workbenchLayout,
  (layout) => {
    for (const [a, b] of linkedPairs()) {
      const first = paneOfTab(layout, a)
      const second = paneOfTab(layout, b)
      if (first === undefined || second === undefined || first.id === second.id) unlinkTab(a)
    }
  },
  { flush: 'sync' },
)

/**
 * The view a Ctrl+click on the button opens: reading for a tab that was in an editing view, live
 * for one in reading view.
 */
export function otherView(view: ReturnType<typeof tabView>): 'live' | 'reading' {
  return view === 'reading' ? 'live' : 'reading'
}

/**
 * The other action of the view button. A tab with a partner shows the partner; one without opens
 * its document in a new pane to the right, in the other view, and links the two. The first tab
 * stays as it was. Returns the tab that is shown.
 */
export function openOtherView(tabId: TabId): TabId | undefined {
  const partner = partners.get(tabId)
  if (partner !== undefined) {
    selectTab(partner)
    focusActiveEditor()
    return partner
  }
  const record = tabRecord(tabId)
  if (record?.kind !== 'markdown') return undefined
  const view = otherView(tabView(tabId))
  // Opened in live, then put in its view the way the button does, so a file above the size limit
  // is rendered first and not left as read-only plain source.
  const opened = openTabToTheRight(tabId, { ...record, view: undefined })
  showTabView(opened, view)
  linkTabs(tabId, opened)
  focusActiveEditor()
  return opened
}
