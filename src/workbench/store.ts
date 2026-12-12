import { computed, ref, shallowReactive, shallowRef } from 'vue'
import { docMeta } from '@/documents/meta'
import { baseName } from '@/features/tree/model'
import { DEFAULT_SETTINGS_CATEGORY, type SettingsCategory } from '@/lib/settingsCategories'
import {
  activatePane,
  activateTab,
  allTabs,
  closePane,
  closeTab,
  createLayout,
  findPane,
  moveTab,
  moveTabToEdge,
  openTab,
  paneOfTab,
  panesOf,
  pinTab,
  isTabPinned,
  maximizePane,
  refloorMaximized,
  setSizes,
  splitPane,
  toggleMaximizePane,
  unpinTab,
  type Direction,
  type Edge,
  type Layout,
  type PaneId,
  type SplitId,
  type TabId,
} from './splitTree'
import { splitFloor } from './splitMeasure'
import {
  docIdOf,
  isPanelTab,
  type ImageTab,
  type SettingsTab,
  type TabInfo,
  type TabRecord,
  type TabView,
  type ThemePreviewTab,
} from './tabs'

/**
 * The live workbench: the current layout and what each tab shows. A module-level store, shared by
 * the panes, the commands and the shell. The layout is replaced whole on each change, so it is
 * held in a shallow ref and the pure functions in `splitTree.ts` do the work.
 */
const layout = shallowRef<Layout>(createLayout())
const records = shallowReactive(new Map<TabId, TabRecord>())
let tabCounter = 0

export const workbenchLayout = computed(() => layout.value)

export function tabRecord(id: TabId): TabRecord | undefined {
  return records.get(id)
}

/** The name on the Settings tab. */
export const SETTINGS_TAB_TITLE = 'Settings'

/** The name on the Theme preview tab. */
export const THEME_PREVIEW_TAB_TITLE = 'Theme preview'

/** The name on a tab: its file's name. */
export function tabTitle(id: TabId): string {
  const record = records.get(id)
  if (record === undefined) return id
  if (record.kind === 'settings') return SETTINGS_TAB_TITLE
  if (record.kind === 'themePreview') return THEME_PREVIEW_TAB_TITLE
  if (record.kind === 'image') return baseName(record.path)
  return docMeta(record.docId)?.name ?? id
}

export function tabInfo(id: TabId): TabInfo {
  const record = records.get(id)
  const docId = docIdOf(record)
  const meta = docId === undefined ? undefined : docMeta(docId)
  return {
    id,
    kind: record?.kind ?? 'markdown',
    title: tabTitle(id),
    dirty: meta?.dirty ?? false,
  }
}

/** Every tab that shows this document. */
export function tabsOfDocument(docId: number): TabId[] {
  return [...records].filter(([, record]) => docIdOf(record) === docId).map(([id]) => id)
}

/** Every image tab, with its record. */
export function imageTabs(): [TabId, ImageTab][] {
  return [...records].filter((entry): entry is [TabId, ImageTab] => entry[1].kind === 'image')
}

/**
 * Points an image tab at its file's new path after a rename or move in the tree. The layout does
 * not change, so this counts the change for the session journal (see `tabRecordsVersion`).
 */
export function setImagePath(id: TabId, path: string): void {
  const record = records.get(id)
  if (record?.kind !== 'image') return
  records.set(id, { ...record, path })
  tabRecordsVersion.value++
}

/** True while a tab of a file above the size limit is asked to be drawn rendered. */
export function isTabRendered(id: TabId): boolean {
  const record = records.get(id)
  return record?.kind === 'markdown' && record.rendered === true
}

/** Asks for such a tab to be drawn rendered, or as source again. A split of the tab copies it. */
export function setTabRendered(id: TabId, rendered: boolean): void {
  const record = records.get(id)
  if (record?.kind !== 'markdown') return
  records.set(id, { ...record, rendered, parsing: false })
  tabRecordsVersion.value++
}

/** The view of a tab: live unless it was switched. A tab that is not Markdown is always live. */
export function tabView(id: TabId): TabView {
  const record = records.get(id)
  return record?.kind === 'markdown' ? (record.view ?? 'live') : 'live'
}

/** Switches a Markdown tab's view. A split of the tab copies it. */
export function setTabView(id: TabId, view: TabView): void {
  const record = records.get(id)
  if (record?.kind !== 'markdown' || tabView(id) === view) return
  records.set(id, { ...record, view: view === 'live' ? undefined : view })
  tabRecordsVersion.value++
}

/** What a tab showed before it went to reading, for the view button to take it back to. */
export interface BeforeReading {
  readonly view: Exclude<TabView, 'reading'>
  /** True when the tab is of a file above the size limit and was plain source until then. */
  readonly plain: boolean
}

const beforeReading = new Map<TabId, BeforeReading>()

export function rememberBeforeReading(id: TabId, before: BeforeReading): void {
  beforeReading.set(id, before)
}

/** What the tab showed before reading; live and rendered when it never went there from here. */
export function beforeReadingOf(id: TabId): BeforeReading {
  return beforeReading.get(id) ?? { view: 'live', plain: false }
}

/** Notes that the text of a rendered tab is being parsed, or that the parse reached its end. */
export function setTabParsing(id: TabId, parsing: boolean): void {
  const record = records.get(id)
  if (record?.kind !== 'markdown' || (record.parsing ?? false) === parsing) return
  records.set(id, { ...record, parsing })
  tabRecordsVersion.value++
}

/**
 * Counts the changes to a tab's record that the layout does not show, so the session knows to write
 * them: the category the Settings tab is on, whether a large tab is rendered, and the view of a tab.
 */
export const tabRecordsVersion = ref(0)

/** The Settings tab, wherever it is, or undefined while none is open. */
export function settingsTabId(): TabId | undefined {
  return [...records].find(([, record]) => record.kind === 'settings')?.[0]
}

/** The group of settings a Settings tab is showing. */
export function settingsCategoryOf(id: TabId): SettingsCategory {
  const record = records.get(id)
  return record?.kind === 'settings' ? record.category : DEFAULT_SETTINGS_CATEGORY
}

/** Shows another group of settings in a Settings tab. */
export function setSettingsCategory(id: TabId, category: SettingsCategory): void {
  const record = records.get(id)
  if (record?.kind !== 'settings' || record.category === category) return
  records.set(id, { ...record, category })
  tabRecordsVersion.value++
}

/**
 * Shows the Settings tab: the one that is open, in whichever pane it is, or a new one in the active
 * pane. There is never a second (ISC-343). A category, when given, is the one shown.
 */
export function openSettingsTab(category?: SettingsCategory): TabId {
  const open = settingsTabId()
  if (open === undefined) {
    const record: SettingsTab = {
      kind: 'settings',
      category: category ?? DEFAULT_SETTINGS_CATEGORY,
    }
    return openTabFor(record)
  }
  if (category !== undefined) setSettingsCategory(open, category)
  selectTab(open)
  return open
}

/** The Theme preview tab, wherever it is, or undefined while none is open. */
export function themePreviewTabId(): TabId | undefined {
  return [...records].find(([, record]) => record.kind === 'themePreview')?.[0]
}

/**
 * Shows the Theme preview: the tab that is open, in whichever pane it is, or a new one beside the
 * Settings screen it belongs to. There is never a second. It goes in the pane next to the Settings
 * pane (the one after it, or the one before when it is the last), and when Settings is the only
 * pane, in a new pane to its right. Which pane is focused does not matter (ISC-511, ISC-512).
 */
export function openThemePreviewTab(): TabId {
  const open = themePreviewTabId()
  if (open !== undefined) {
    selectTab(open)
    return open
  }
  const record: ThemePreviewTab = { kind: 'themePreview' }
  const current = layout.value
  const settings = settingsTabId()
  const home =
    (settings === undefined ? undefined : paneOfTab(current, settings)) ??
    findPane(current, current.activePane)
  const panes = panesOf(current)
  const at = home === undefined ? -1 : panes.findIndex((pane) => pane.id === home.id)
  const neighbour = at < 0 ? undefined : (panes[at + 1] ?? panes[at - 1])
  if (neighbour !== undefined) return openTabFor(record, neighbour.id)
  const id = newTabId(record)
  change((state) => splitPane(state, home?.id ?? state.activePane, 'row', 'after', [id]))
  return id
}

type ClosedListener = (tabId: TabId, record: TabRecord) => void
const closedListeners = new Set<ClosedListener>()

/** Calls `listener` for each tab that leaves the layout, however it left. Returns the stop function. */
export function onTabClosed(listener: ClosedListener): () => void {
  closedListeners.add(listener)
  return () => {
    closedListeners.delete(listener)
  }
}

function change(update: (current: Layout) => Layout): void {
  layout.value = update(layout.value)
  // Records of closed tabs go with them, and the listeners hear about each.
  const open = new Set(allTabs(layout.value))
  for (const [id, record] of [...records]) {
    if (open.has(id)) continue
    records.delete(id)
    beforeReading.delete(id)
    for (const listener of closedListeners) listener(id, record)
  }
}

function newTabId(record: TabRecord): TabId {
  const id = `tab-${++tabCounter}`
  records.set(id, record)
  return id
}

/**
 * When the maximize last moved to another pane, in `performance.now()` time. A double-click that
 * began on a minimized pane moves the maximize with its first click, and the layout shifts under
 * the pointer before the second, so a toggle this soon after is that second click, not a request.
 */
let lastSwitchAt = Number.NEGATIVE_INFINITY

/** How long after a switch a toggle is taken for the end of a double-click, in milliseconds. */
export const SWITCH_BOUNCE_MS = 600

/**
 * How long a press on a pane's tab strip waits before the maximize follows it, in milliseconds. The
 * press is the start of a drag out of the tab, or the first half of a double-click on blank space
 * or on the tab, and the layout must not shift under the pointer before either has played out.
 */
export const FOLLOW_GRACE_MS = 250

let followTimer: ReturnType<typeof setTimeout> | undefined

/** Drops a switch that was waiting for its grace, as another one is now due or none is. */
export function holdFollow(): void {
  clearTimeout(followTimer)
  followTimer = undefined
}

/** Moves the maximize to the focused pane after `FOLLOW_GRACE_MS`, unless it is held or done sooner. */
export function followFocusSoon(): void {
  holdFollow()
  if (layout.value.maximized === undefined) return
  followTimer = setTimeout(() => {
    followTimer = undefined
    followFocus()
  }, FOLLOW_GRACE_MS)
}

/** When the maximize moves to the focused pane: now, after the grace, or not at all. */
export type Follow = 'now' | 'soon' | 'never'

/** While a pane is maximized, the pane that is focused is the maximized one: the others stay small. */
function followFocus(): void {
  holdFollow()
  const current = layout.value
  const { maximized } = current
  if (!maximized || maximized.paneId === current.activePane) return
  const next = maximizePane(current, current.activePane, splitFloor)
  if (next === current) return
  layout.value = next
  lastSwitchAt = performance.now()
}

/**
 * Runs a change that may close a pane and, when the layout was maximized and still has two or more
 * panes, maximizes again: the same pane if it is still there, else the pane that took the focus.
 * The sizes come from the ones before the maximize, shared in proportion by the closed pane's space.
 */
function changeKeepingMaximize(update: (current: Layout) => Layout): void {
  const before = layout.value.maximized?.paneId
  change(update)
  if (before === undefined) return
  const after = layout.value
  if (after.maximized !== undefined || panesOf(after).length < 2) return
  layout.value = maximizePane(
    after,
    findPane(after, before) === undefined ? after.activePane : before,
    splitFloor,
  )
}

/**
 * Maximizes a pane across every split around it, or puts the sizes back when it is the maximized
 * one (a double-click on a tab). A lone pane changes nothing.
 */
export function toggleMaximize(paneId: PaneId): void {
  if (performance.now() - lastSwitchAt < SWITCH_BOUNCE_MS) return
  change((current) => toggleMaximizePane(activatePane(current, paneId), paneId, splitFloor))
}

/** Opens a new tab showing `record` in a pane (the active one by default). */
export function openTabFor(record: TabRecord, paneId?: PaneId): TabId {
  const id = newTabId(record)
  change((current) => openTab(current, id, paneId))
  followFocus()
  return id
}

export function selectTab(tabId: TabId, follow: Exclude<Follow, 'never'> = 'now'): void {
  change((current) => activateTab(current, tabId))
  if (follow === 'soon') followFocusSoon()
  else followFocus()
}

/**
 * Gives a pane the focus. `follow` says when a maximize moves here: `'now'`, `'soon'` (after the
 * grace, for a press on a tab strip) or `'never'`: a press on a button of a pane that is not
 * maximized must not move the layout before the click on the button is done.
 */
export function focusPane(paneId: PaneId, follow: Follow = 'now'): void {
  change((current) => activatePane(current, paneId))
  if (follow === 'now') followFocus()
  else if (follow === 'soon') followFocusSoon()
  // A press that must not move the layout also drops a switch an earlier click had waiting: the
  // close button or the right-click menu the press began would otherwise shift under the pointer.
  else holdFollow()
}

export function closeTabById(tabId: TabId): void {
  changeKeepingMaximize((current) => closeTab(current, tabId))
}

export function closePaneById(paneId: PaneId): void {
  changeKeepingMaximize((current) => closePane(current, paneId))
}

/** True while the tab is pinned in its pane. */
export function isPinned(tabId: TabId): boolean {
  return isTabPinned(layout.value, tabId)
}

/** Pins a tab: it goes after the tabs pinned before it, at the start of its pane. */
export function pinTabById(tabId: TabId): void {
  change((current) => pinTab(current, tabId))
}

/** Unpins a tab: it becomes the first tab that is not pinned. */
export function unpinTabById(tabId: TabId): void {
  change((current) => unpinTab(current, tabId))
}

export function moveTabTo(tabId: TabId, paneId: PaneId, index?: number): void {
  changeKeepingMaximize((current) => moveTab(current, tabId, paneId, index))
  followFocus()
}

export function dropTabOnEdge(tabId: TabId, paneId: PaneId, edge: Edge): void {
  change((current) => moveTabToEdge(current, tabId, paneId, edge))
}

/**
 * Splits a pane on one of its edges into an empty pane, which becomes the active one, for files
 * dropped there to open in. `undo` takes the pane away again when nothing could be opened, leaving
 * the layout exactly as it was. Null when there is no such pane.
 */
export function splitPaneAtEdge(
  paneId: PaneId,
  edge: Edge,
): { readonly paneId: PaneId; undo(): void } | null {
  const before = layout.value
  if (findPane(before, paneId) === undefined) return null
  const direction = edge === 'left' || edge === 'right' ? 'row' : 'column'
  const placement = edge === 'left' || edge === 'top' ? 'before' : 'after'
  change((state) => splitPane(state, paneId, direction, placement, []))
  const split = layout.value
  const made = split.activePane
  return {
    paneId: made,
    undo(): void {
      // Something else changed the layout meanwhile: only the empty pane goes.
      if (layout.value === split) change(() => before)
      else closePaneById(made)
    },
  }
}

export function resizeSplit(splitId: SplitId, sizes: readonly number[]): void {
  change((current) => setSizes(current, splitId, sizes))
}

/**
 * Measures the floors of a maximized layout again, for when the window or a split changed size: the
 * panes beside the maximized one keep 150 px, or a tab strip, and not what that was in percent when
 * the maximize happened. Does nothing when no pane is maximized or no size would move.
 */
export function refloorMaximize(): void {
  const current = layout.value
  const next = refloorMaximized(current, splitFloor)
  if (next !== current) layout.value = next
}

/**
 * Splits the active pane. The new pane opens a tab on `shown`, or by default on the same document
 * as the active tab, so an edit in either pane shows in both. With neither, the new pane is empty.
 * The Settings tab and the Theme preview are never copied: there is one of each, so splitting
 * their pane leaves the new one empty (ISC-345, ISC-513).
 */
export function splitActivePane(direction: Direction, shown?: TabRecord): void {
  const current = layout.value
  const active = findPane(current, current.activePane)
  const record = shown ?? (active?.activeTab ? records.get(active.activeTab) : undefined)
  const tabs = record === undefined || isPanelTab(record) ? [] : [newTabId(record)]
  change((state) => splitPane(state, state.activePane, direction, 'after', tabs))
}

/**
 * Opens a tab on `record` in a new pane to the right of the pane that holds `sourceId`. The new
 * pane becomes the active one; the source tab is not touched. Always a new pane, never one that is
 * already there.
 */
export function openTabToTheRight(sourceId: TabId, record: TabRecord): TabId {
  const home = paneOfTab(layout.value, sourceId)
  const id = newTabId(record)
  change((state) => splitPane(state, home?.id ?? state.activePane, 'row', 'after', [id]))
  return id
}

/**
 * Replaces the whole workbench with a layout read from a saved session and the tabs it names.
 * Every tab in the layout must have a record. New tabs get ids after the highest one restored.
 */
export function restoreWorkbench(restored: Layout, tabs: ReadonlyMap<TabId, TabRecord>): void {
  const open = new Set(allTabs(restored))
  for (const id of open) {
    if (!tabs.has(id)) throw new Error(`restoring a layout: tab ${id} has no record`)
  }
  records.clear()
  for (const id of open) {
    const record = tabs.get(id)
    if (record !== undefined) records.set(id, record)
  }
  tabCounter = Math.max(0, ...[...open].map((id) => Number(/^tab-(\d+)$/.exec(id)?.[1] ?? 0)))
  layout.value = restored
}

/** Starts over with one empty pane. Tests use it. */
export function resetWorkbench(): void {
  layout.value = createLayout()
  holdFollow()
  lastSwitchAt = Number.NEGATIVE_INFINITY
  records.clear()
  beforeReading.clear()
  tabCounter = 0
  tabRecordsVersion.value = 0
}
