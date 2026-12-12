/**
 * The workbench layout: a tree of panes and splits, with no framework and no document logic.
 * Every function takes a layout and returns a new one, so a Vue store, a test and a saved session
 * all share the same rules. A tab is only an id here; the documents arrive in Phase 2.
 *
 * Invariants, checked by `validateLayout` and held by every function below:
 * - a split has two or more children, and a child split never has its parent's direction;
 * - sizes are percentages: one per child, each above zero, summing to 100;
 * - every tab is in exactly one pane, and a pane's active tab is one of its tabs (null when empty);
 * - the pinned tabs of a pane are its first tabs, and `pinned` counts them (it never exceeds the
 *   number of tabs, and a pane with none pinned leaves it out);
 * - ids are unique, and the active pane exists;
 * - a maximized pane (`maximized`) exists, and what is saved for it names splits that exist, with
 *   one valid size per child. A layout that is not maximized leaves the field out.
 */

export type TabId = string
export type PaneId = string
export type SplitId = string
/** `row` lays children out side by side (split right), `column` stacks them (split down). */
export type Direction = 'row' | 'column'
export type Edge = 'left' | 'right' | 'top' | 'bottom'
export type Placement = 'before' | 'after'

export interface PaneNode {
  readonly kind: 'pane'
  readonly id: PaneId
  readonly tabs: readonly TabId[]
  readonly activeTab: TabId | null
  /**
   * How many of the first `tabs` are pinned, in the order they were pinned. Left out while none is,
   * so a layout with no pinned tab reads the same as one written before pinning existed.
   */
  readonly pinned?: number
}

export interface SplitBranch {
  readonly kind: 'split'
  /** Split nodes carry an id so a view can key them and a resize can name the split it changes. */
  readonly id: SplitId
  readonly direction: Direction
  readonly children: readonly SplitNode[]
  readonly sizes: readonly number[]
}

export type SplitNode = PaneNode | SplitBranch

/**
 * A pane that was given all the room it can have. The sizes in the tree are the ones on screen;
 * `saved` holds the sizes the splits on the way to the pane had before, to put back on restore.
 */
export interface MaximizedState {
  readonly paneId: PaneId
  readonly saved: Readonly<Record<SplitId, readonly number[]>>
}

export interface Layout {
  readonly root: SplitNode
  readonly activePane: PaneId
  /** The next number to use in a pane or split id, so new ids are deterministic. */
  readonly nextId: number
  /** Left out while no pane is maximized, so a layout written before maximizing reads the same. */
  readonly maximized?: MaximizedState
}

const SIZE_TOLERANCE = 1e-6

/** The most of a split that the panes next to a maximized pane may take together, in percent. */
export const MAX_MINIMIZED_SHARE = 50
/** The least a minimized pane is given, in percent, whatever the floor says. */
const MIN_MINIMIZED_SHARE = 0.5

// ---- reading -----------------------------------------------------------------------------

function leaves(node: SplitNode): PaneNode[] {
  return node.kind === 'pane' ? [node] : node.children.flatMap(leaves)
}

/** Every pane, left to right and top to bottom. */
export function panesOf(layout: Layout): readonly PaneNode[] {
  return leaves(layout.root)
}

export function findPane(layout: Layout, id: PaneId): PaneNode | undefined {
  return leaves(layout.root).find((pane) => pane.id === id)
}

export function paneOfTab(layout: Layout, tabId: TabId): PaneNode | undefined {
  return leaves(layout.root).find((pane) => pane.tabs.includes(tabId))
}

export function allTabs(layout: Layout): readonly TabId[] {
  return leaves(layout.root).flatMap((pane) => pane.tabs)
}

/** How many of a pane's first tabs are pinned. */
export function pinnedCount(pane: PaneNode): number {
  return pane.pinned ?? 0
}

/** True when the tab is one of the pinned tabs of its pane. */
export function isTabPinned(layout: Layout, tabId: TabId): boolean {
  const pane = paneOfTab(layout, tabId)
  return pane !== undefined && pane.tabs.indexOf(tabId) < pinnedCount(pane)
}

/** How many levels the tree has: a lone pane is 1, a split of panes is 2. */
export function depthOf(node: SplitNode): number {
  return node.kind === 'pane' ? 1 : 1 + Math.max(...node.children.map(depthOf))
}

// ---- building ----------------------------------------------------------------------------

/** One empty pane. */
export function createLayout(): Layout {
  return { root: emptyPane('p1'), activePane: 'p1', nextId: 2 }
}

function emptyPane(id: PaneId, tabs: readonly TabId[] = []): PaneNode {
  return { kind: 'pane', id, tabs, activeTab: tabs[0] ?? null }
}

/** A pane with new tabs and a new pinned count. The count is left out at zero. */
function withTabs(
  pane: PaneNode,
  tabs: readonly TabId[],
  activeTab: TabId | null,
  pinned: number,
): PaneNode {
  const next: PaneNode = { kind: 'pane', id: pane.id, tabs, activeTab }
  return pinned > 0 ? { ...next, pinned } : next
}

function updatePane(node: SplitNode, id: PaneId, update: (pane: PaneNode) => PaneNode): SplitNode {
  if (node.kind === 'pane') return node.id === id ? update(node) : node
  let changed = false
  const children = node.children.map((child) => {
    const next = updatePane(child, id, update)
    if (next !== child) changed = true
    return next
  })
  return changed ? { ...node, children } : node
}

/**
 * Takes a pane out of the tree. Its space is shared by the panes left in its split, each keeping
 * its share relative to the others (three equal panes become two equal halves, and a 20 / 30 / 50
 * split that loses its middle becomes 28.6 / 71.4).
 */
function removePane(node: SplitNode, id: PaneId): SplitNode | null {
  if (node.kind === 'pane') return node.id === id ? null : node
  const children: SplitNode[] = []
  const sizes: number[] = []
  let changed = false
  node.children.forEach((child, index) => {
    const next = removePane(child, id)
    if (next === null) {
      changed = true
    } else {
      if (next !== child) changed = true
      children.push(next)
      sizes.push(node.sizes[index] ?? 0)
    }
  })
  if (!changed) return node
  if (children.length === 0) return null
  const only = children[0]
  if (children.length === 1 && only) return only
  const total = sizes.reduce((sum, size) => sum + size, 0)
  return { ...node, children, sizes: sizes.map((size) => (size / total) * 100) }
}

/** Merges a split into its parent when both run the same way, so the tree never nests a row in a row. */
function normalize(node: SplitNode): SplitNode {
  if (node.kind === 'pane') return node
  const children: SplitNode[] = []
  const sizes: number[] = []
  node.children.forEach((raw, index) => {
    const child = normalize(raw)
    const size = node.sizes[index] ?? 0
    if (child.kind === 'split' && child.direction === node.direction) {
      child.children.forEach((grandchild, at) => {
        children.push(grandchild)
        sizes.push((size * (child.sizes[at] ?? 0)) / 100)
      })
    } else {
      children.push(child)
      sizes.push(size)
    }
  })
  return { ...node, children, sizes }
}

/**
 * Puts `added` next to the pane `targetId`, joining its row or column when the direction matches.
 * Joining a row or column of N panes gives the new pane 1/(N+1) of it and shrinks the others
 * together, keeping their shares relative to each other (equal halves become equal thirds, and a
 * 20 / 80 split becomes 13.3 / 53.3 / 33.3). A pane that is alone in its direction splits 50 / 50.
 */
function insertBeside(
  node: SplitNode,
  targetId: PaneId,
  added: PaneNode,
  direction: Direction,
  placement: Placement,
  splitId: SplitId,
): SplitNode {
  if (node.kind === 'pane') {
    if (node.id !== targetId) return node
    const pair = placement === 'before' ? [added, node] : [node, added]
    return { kind: 'split', id: splitId, direction, children: pair, sizes: [50, 50] }
  }
  const index = node.children.findIndex((child) => child.kind === 'pane' && child.id === targetId)
  const target = node.children[index]
  if (index >= 0 && target && node.direction === direction) {
    const count = node.children.length
    const share = 100 / (count + 1)
    const kept = node.sizes.map((size) => (size * count) / (count + 1))
    const at = placement === 'before' ? index : index + 1
    return {
      ...node,
      children: [...node.children.slice(0, at), added, ...node.children.slice(at)],
      sizes: [...kept.slice(0, at), share, ...kept.slice(at)],
    }
  }
  return {
    ...node,
    children: node.children.map((child) =>
      insertBeside(child, targetId, added, direction, placement, splitId),
    ),
  }
}

function neighbourTab(tabs: readonly TabId[], closed: TabId): TabId | null {
  const index = tabs.indexOf(closed)
  return tabs[index + 1] ?? tabs[index - 1] ?? null
}

/**
 * Closes a pane. A maximized layout is put back to its saved sizes first, so the pane's space is
 * shared by the panes left in proportion to what they had before the maximize, and the result is
 * not maximized (the store maximizes again when it should).
 */
function withoutPane(layout: Layout, paneId: PaneId): Layout {
  const base = restoreMaximized(layout)
  const order = leaves(base.root)
  const index = order.findIndex((pane) => pane.id === paneId)
  const fallback = order[index - 1] ?? order[index + 1]
  const root = removePane(base.root, paneId)
  if (!fallback || root === null) return layout
  return {
    ...base,
    root: normalize(root),
    activePane: base.activePane === paneId ? fallback.id : base.activePane,
  }
}

// ---- tabs --------------------------------------------------------------------------------

/** Adds a tab to a pane (the active one by default) and activates it. A tab already open is just activated. */
export function openTab(layout: Layout, tabId: TabId, paneId: PaneId = layout.activePane): Layout {
  if (paneOfTab(layout, tabId)) return activateTab(layout, tabId)
  const target = findPane(layout, paneId)
  if (!target) return layout
  return {
    ...layout,
    root: updatePane(layout.root, target.id, (pane) => ({
      ...pane,
      tabs: [...pane.tabs, tabId],
      activeTab: tabId,
    })),
    activePane: target.id,
  }
}

export function activateTab(layout: Layout, tabId: TabId): Layout {
  const pane = paneOfTab(layout, tabId)
  if (!pane) return layout
  return {
    ...layout,
    root: updatePane(layout.root, pane.id, (current) => ({ ...current, activeTab: tabId })),
    activePane: pane.id,
  }
}

export function activatePane(layout: Layout, paneId: PaneId): Layout {
  if (layout.activePane === paneId) return layout
  return findPane(layout, paneId) ? { ...layout, activePane: paneId } : layout
}

/** Closes a tab. A pane left with no tabs closes too, unless it is the last pane. */
export function closeTab(layout: Layout, tabId: TabId): Layout {
  const pane = paneOfTab(layout, tabId)
  if (!pane) return layout
  const tabs = pane.tabs.filter((tab) => tab !== tabId)
  if (tabs.length === 0 && leaves(layout.root).length > 1) return withoutPane(layout, pane.id)
  const activeTab = pane.activeTab === tabId ? neighbourTab(pane.tabs, tabId) : pane.activeTab
  const pinned = pinnedCount(pane) - (pane.tabs.indexOf(tabId) < pinnedCount(pane) ? 1 : 0)
  return {
    ...layout,
    root: updatePane(layout.root, pane.id, (current) => withTabs(current, tabs, activeTab, pinned)),
  }
}

/**
 * Pins a tab: it moves to the end of the pinned tabs of its pane, which are always the first tabs,
 * so the pinned tabs stay in the order they were pinned. A tab that is pinned already changes nothing.
 */
export function pinTab(layout: Layout, tabId: TabId): Layout {
  const pane = paneOfTab(layout, tabId)
  if (!pane || pane.tabs.indexOf(tabId) < pinnedCount(pane)) return layout
  const rest = pane.tabs.filter((tab) => tab !== tabId)
  const at = pinnedCount(pane)
  const tabs = [...rest.slice(0, at), tabId, ...rest.slice(at)]
  return {
    ...layout,
    root: updatePane(layout.root, pane.id, (current) =>
      withTabs(current, tabs, current.activeTab, at + 1),
    ),
  }
}

/**
 * Unpins a tab: it becomes the first of the tabs that are not pinned, right after the ones that
 * still are. A tab that is not pinned changes nothing.
 */
export function unpinTab(layout: Layout, tabId: TabId): Layout {
  const pane = paneOfTab(layout, tabId)
  if (!pane || pane.tabs.indexOf(tabId) >= pinnedCount(pane)) return layout
  const rest = pane.tabs.filter((tab) => tab !== tabId)
  const pinned = pinnedCount(pane) - 1
  const tabs = [...rest.slice(0, pinned), tabId, ...rest.slice(pinned)]
  return {
    ...layout,
    root: updatePane(layout.root, pane.id, (current) =>
      withTabs(current, tabs, current.activeTab, pinned),
    ),
  }
}

/** Closes a pane and its tabs. The last pane stays, emptied. */
export function closePane(layout: Layout, paneId: PaneId): Layout {
  const pane = findPane(layout, paneId)
  if (!pane) return layout
  if (leaves(layout.root).length > 1) return withoutPane(layout, paneId)
  return {
    ...layout,
    root: updatePane(layout.root, paneId, (current) => withTabs(current, [], null, 0)),
  }
}

/**
 * Moves a tab to a place in a pane's strip, in this pane or another. `index` is the position in
 * the strip after the move; the default is the end of the tab's own group. The moved tab becomes
 * the active one. A pane emptied by the move closes. A pinned tab keeps its pin, in any pane, and
 * stays among the pinned tabs: `index` is held inside the group the tab belongs to (the pinned
 * tabs are the first ones, so an unpinned tab never lands among them).
 */
export function moveTab(layout: Layout, tabId: TabId, toPaneId: PaneId, index?: number): Layout {
  const from = paneOfTab(layout, tabId)
  const to = findPane(layout, toPaneId)
  if (!from || !to) return layout
  const wasPinned = from.tabs.indexOf(tabId) < pinnedCount(from)

  /** `tabs` has the moved tab left out; `fixed` is how many of its first tabs are pinned. */
  const place = (tabs: readonly TabId[], fixed: number): TabId[] => {
    const low = wasPinned ? 0 : fixed
    const high = wasPinned ? fixed : tabs.length
    const at = Math.min(Math.max(index ?? high, low), high)
    return [...tabs.slice(0, at), tabId, ...tabs.slice(at)]
  }

  if (from.id === to.id) {
    const others = from.tabs.filter((tab) => tab !== tabId)
    const fixed = pinnedCount(from) - (wasPinned ? 1 : 0)
    const tabs = place(others, fixed)
    return {
      ...layout,
      root: updatePane(layout.root, from.id, (pane) =>
        withTabs(pane, tabs, tabId, fixed + (wasPinned ? 1 : 0)),
      ),
      activePane: from.id,
    }
  }

  const remaining = from.tabs.filter((tab) => tab !== tabId)
  const moved: Layout = {
    ...layout,
    root: updatePane(
      updatePane(layout.root, from.id, (pane) =>
        withTabs(
          pane,
          remaining,
          pane.activeTab === tabId ? neighbourTab(pane.tabs, tabId) : pane.activeTab,
          pinnedCount(pane) - (wasPinned ? 1 : 0),
        ),
      ),
      to.id,
      (pane) =>
        withTabs(
          pane,
          place(pane.tabs, pinnedCount(pane)),
          tabId,
          pinnedCount(pane) + (wasPinned ? 1 : 0),
        ),
    ),
    activePane: to.id,
  }
  return remaining.length === 0 ? withoutPane(moved, from.id) : moved
}

/**
 * Moves a tab into a new pane on one edge of a pane, which splits that pane. Dragging the only
 * tab of a pane to its own edge changes nothing, since it would leave an empty pane behind.
 */
export function moveTabToEdge(
  layout: Layout,
  tabId: TabId,
  targetPaneId: PaneId,
  edge: Edge,
): Layout {
  const from = paneOfTab(layout, tabId)
  const target = findPane(layout, targetPaneId)
  if (!from || !target) return layout
  if (from.id === target.id && from.tabs.length === 1) return layout

  // A new split starts from the sizes the panes had before a maximize, and is not maximized.
  const base = restoreMaximized(layout)
  const remaining = from.tabs.filter((tab) => tab !== tabId)
  const direction: Direction = edge === 'left' || edge === 'right' ? 'row' : 'column'
  const placement: Placement = edge === 'left' || edge === 'top' ? 'before' : 'after'
  const paneId = `p${layout.nextId}`
  const splitId = `s${layout.nextId + 1}`

  const wasPinned = from.tabs.indexOf(tabId) < pinnedCount(from)
  const emptied = updatePane(base.root, from.id, (pane) =>
    withTabs(
      pane,
      remaining,
      pane.activeTab === tabId ? neighbourTab(pane.tabs, tabId) : pane.activeTab,
      pinnedCount(pane) - (wasPinned ? 1 : 0),
    ),
  )
  // The tab keeps its pin in the pane it opens.
  const alone = wasPinned
    ? { ...emptyPane(paneId, [tabId]), pinned: 1 }
    : emptyPane(paneId, [tabId])
  const split: Layout = {
    root: insertBeside(emptied, target.id, alone, direction, placement, splitId),
    activePane: paneId,
    nextId: layout.nextId + 2,
  }
  return remaining.length === 0 ? withoutPane(split, from.id) : split
}

// ---- splits ------------------------------------------------------------------------------

/**
 * Splits a pane. The new pane goes after (right or below) or before the target. A pane alone in
 * its direction shares its space 50 / 50, and a new pane joining a row or column takes an equal
 * share of it, with the old panes shrinking in proportion (see `insertBeside`). The new pane holds
 * `tabs` when given, and is empty otherwise. It becomes the active pane.
 */
export function splitPane(
  layout: Layout,
  paneId: PaneId,
  direction: Direction,
  placement: Placement = 'after',
  tabs: readonly TabId[] = [],
): Layout {
  const target = findPane(layout, paneId)
  if (!target) return layout
  if (tabs.some((tab) => paneOfTab(layout, tab))) return layout
  const id = `p${layout.nextId}`
  return {
    root: insertBeside(
      restoreMaximized(layout).root,
      paneId,
      emptyPane(id, tabs),
      direction,
      placement,
      `s${layout.nextId + 1}`,
    ),
    activePane: id,
    nextId: layout.nextId + 2,
  }
}

/**
 * Sets the sizes of a split's children from percentages. They are scaled to sum to 100. Sizes of
 * the wrong count, or any that are not above zero, change nothing, and neither do sizes the split
 * has already. A resize by hand ends a maximize: the sizes stay as they are on screen, with the
 * new ones for this split, and the saved ones are forgotten.
 */
export function setSizes(layout: Layout, splitId: SplitId, sizes: readonly number[]): Layout {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  if (!sizes.every((size) => Number.isFinite(size) && size > 0) || total <= 0) return layout
  const scaled = sizes.map((size) => (size / total) * 100)
  const apply = (node: SplitNode): SplitNode => {
    if (node.kind === 'pane') return node
    if (node.id === splitId) {
      if (node.children.length !== scaled.length) return node
      const same = scaled.every(
        (size, at) => Math.abs(size - (node.sizes[at] ?? 0)) < SIZE_TOLERANCE,
      )
      return same ? node : { ...node, sizes: scaled }
    }
    let changed = false
    const children = node.children.map((child) => {
      const next = apply(child)
      if (next !== child) changed = true
      return next
    })
    return changed ? { ...node, children } : node
  }
  const root = apply(layout.root)
  if (root === layout.root) return layout
  return { root, activePane: layout.activePane, nextId: layout.nextId }
}

// ---- maximizing --------------------------------------------------------------------------

/** True when this pane is the maximized one. */
export function isMaximized(layout: Layout, paneId: PaneId): boolean {
  return layout.maximized?.paneId === paneId
}

function holds(node: SplitNode, paneId: PaneId): boolean {
  return node.kind === 'pane' ? node.id === paneId : node.children.some((c) => holds(c, paneId))
}

/**
 * Gives a pane all the room it can have: in every split on the way to it, the child that holds the
 * pane takes what the others leave, and each of the others shrinks to `floorOf(split)` percent (or
 * less, when together they would pass `MAX_MINIMIZED_SHARE`). Splits that are inside a shrunk
 * sibling keep their sizes, so restoring puts everything back. A layout that is already maximized
 * goes back to its saved sizes first, so moving the maximize to another pane keeps the sizes from
 * before the first one. A single pane, or one that does not exist, changes nothing.
 */
export function maximizePane(
  layout: Layout,
  paneId: PaneId,
  floorOf: (split: SplitBranch) => number,
): Layout {
  const base = restoreMaximized(layout)
  if (!holds(base.root, paneId) || base.root.kind === 'pane') return layout
  const saved: Record<SplitId, readonly number[]> = {}
  const grow = (node: SplitNode): SplitNode => {
    if (node.kind === 'pane') return node
    const at = node.children.findIndex((child) => holds(child, paneId))
    if (at < 0) return node
    const others = node.children.length - 1
    const asked = floorOf(node)
    const floor = Math.min(
      Math.max(Number.isFinite(asked) ? asked : MIN_MINIMIZED_SHARE, MIN_MINIMIZED_SHARE),
      MAX_MINIMIZED_SHARE / others,
    )
    saved[node.id] = node.sizes
    return {
      ...node,
      children: node.children.map((child, index) => (index === at ? grow(child) : child)),
      sizes: node.sizes.map((_, index) => (index === at ? 100 - floor * others : floor)),
    }
  }
  return { ...base, root: grow(base.root), maximized: { paneId, saved } }
}

/**
 * Puts back the sizes a maximize saved and leaves maximized mode. A layout that is not maximized
 * is returned as it is. A saved entry for a split that is gone, or with the wrong count, is skipped.
 */
export function restoreMaximized(layout: Layout): Layout {
  const { maximized } = layout
  if (!maximized) return layout
  const put = (node: SplitNode): SplitNode => {
    if (node.kind === 'pane') return node
    const sizes = maximized.saved[node.id]
    return {
      ...node,
      children: node.children.map(put),
      sizes: sizes?.length === node.children.length ? sizes : node.sizes,
    }
  }
  return { root: put(layout.root), activePane: layout.activePane, nextId: layout.nextId }
}

/** True when two trees of the same shape hold sizes that differ by less than a hundredth. */
function sameShares(a: SplitNode, b: SplitNode): boolean {
  if (a.kind === 'pane' || b.kind === 'pane') return a.kind === b.kind
  if (a.children.length !== b.children.length) return false
  if (a.sizes.some((size, at) => Math.abs(size - (b.sizes[at] ?? Number.NaN)) >= 0.01)) return false
  return a.children.every((child, at) => {
    const other = b.children[at]
    return other !== undefined && sameShares(child, other)
  })
}

/**
 * Maximizes the same pane again with the floors as `floorOf` gives them now, for when the room has
 * changed since (a window resize, a sidebar toggled, a restart in a window of another size). The
 * sizes to restore are kept as they are. Returns the layout itself when it is not maximized, or when
 * no size would move.
 */
export function refloorMaximized(layout: Layout, floorOf: (split: SplitBranch) => number): Layout {
  const { maximized } = layout
  if (!maximized) return layout
  const next = maximizePane(layout, maximized.paneId, floorOf)
  return next === layout || sameShares(next.root, layout.root) ? layout : next
}

/** Maximizes a pane, or puts everything back when it is the one that is maximized. */
export function toggleMaximizePane(
  layout: Layout,
  paneId: PaneId,
  floorOf: (split: SplitBranch) => number,
): Layout {
  return isMaximized(layout, paneId)
    ? restoreMaximized(layout)
    : maximizePane(layout, paneId, floorOf)
}

// ---- checking and saving -----------------------------------------------------------------

/** Every way the layout breaks its invariants, as plain sentences. Empty means valid. */
export function validateLayout(layout: Layout): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  const tabs = new Set<string>()

  const visit = (node: SplitNode, parentDirection: Direction | null): void => {
    if (ids.has(node.id)) problems.push(`id ${node.id} is used twice`)
    ids.add(node.id)
    if (node.kind === 'pane') {
      for (const tab of node.tabs) {
        if (tabs.has(tab)) problems.push(`tab ${tab} is in more than one place`)
        tabs.add(tab)
      }
      if (
        node.pinned !== undefined &&
        (!Number.isInteger(node.pinned) || node.pinned < 0 || node.pinned > node.tabs.length)
      ) {
        problems.push(`pane ${node.id} pins ${String(node.pinned)} of ${node.tabs.length} tabs`)
      }
      if (node.tabs.length === 0 && node.activeTab !== null) {
        problems.push(`pane ${node.id} has an active tab but no tabs`)
      }
      if (
        node.tabs.length > 0 &&
        (node.activeTab === null || !node.tabs.includes(node.activeTab))
      ) {
        problems.push(`pane ${node.id} has no valid active tab`)
      }
      return
    }
    if (node.children.length < 2) problems.push(`split ${node.id} has fewer than two children`)
    if (node.direction === parentDirection) {
      problems.push(`split ${node.id} runs the same way as its parent`)
    }
    if (node.sizes.length !== node.children.length) {
      problems.push(
        `split ${node.id} has ${node.sizes.length} sizes for ${node.children.length} children`,
      )
    }
    if (!node.sizes.every((size) => Number.isFinite(size) && size > 0)) {
      problems.push(`split ${node.id} has a size that is not above zero`)
    }
    const total = node.sizes.reduce((sum, size) => sum + size, 0)
    if (Math.abs(total - 100) > SIZE_TOLERANCE) {
      problems.push(`split ${node.id} sizes add up to ${total}, not 100`)
    }
    for (const child of node.children) visit(child, node.direction)
  }
  visit(layout.root, null)

  if (!leaves(layout.root).some((pane) => pane.id === layout.activePane)) {
    problems.push(`active pane ${layout.activePane} does not exist`)
  }
  if (!Number.isInteger(layout.nextId) || layout.nextId < 1) {
    problems.push('nextId is not a positive integer')
  }
  const { maximized } = layout
  if (maximized) {
    if (!leaves(layout.root).some((pane) => pane.id === maximized.paneId)) {
      problems.push(`maximized pane ${maximized.paneId} does not exist`)
    }
    const splits = splitsById(layout.root)
    for (const [id, sizes] of Object.entries(maximized.saved)) {
      const split = splits.get(id)
      if (!split) problems.push(`maximize saved sizes for ${id}, which is not a split`)
      else if (!validSizes(sizes, split.children.length)) {
        problems.push(`maximize saved sizes for split ${id} are not one valid size per child`)
      }
    }
  }
  return problems
}

function splitsById(
  node: SplitNode,
  into = new Map<SplitId, SplitBranch>(),
): Map<SplitId, SplitBranch> {
  if (node.kind === 'split') {
    into.set(node.id, node)
    node.children.forEach((child) => splitsById(child, into))
  }
  return into
}

/** True for `count` sizes that are each above zero and add up to 100. */
function validSizes(sizes: readonly number[], count: number): boolean {
  return (
    sizes.length === count &&
    sizes.every((size) => Number.isFinite(size) && size > 0) &&
    Math.abs(sizes.reduce((sum, size) => sum + size, 0) - 100) <= SIZE_TOLERANCE
  )
}

export function serialize(layout: Layout): string {
  return JSON.stringify(layout)
}

export type ParseResult = { ok: true; layout: Layout } | { ok: false; error: string }

class ParseFailure extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isNumberList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'number')
}

function readString(record: Record<string, unknown>, key: string, where: string): string {
  const value = record[key]
  if (typeof value !== 'string' || value === '') {
    throw new ParseFailure(`${where}: "${key}" must be a non-empty string`)
  }
  return value
}

function readNode(value: unknown, where: string): SplitNode {
  if (!isRecord(value)) throw new ParseFailure(`${where}: expected an object`)
  const id = readString(value, 'id', where)
  if (value.kind === 'pane') {
    const { tabs, activeTab } = value
    if (!isStringList(tabs)) throw new ParseFailure(`${where}: "tabs" must be a list of strings`)
    if (activeTab !== null && typeof activeTab !== 'string') {
      throw new ParseFailure(`${where}: "activeTab" must be a string or null`)
    }
    // A layout from before pinning has no count. A count that is not a number is read as none, and
    // one that is too big or not whole is cut to what the pane can hold, so a damaged count never
    // costs the layout.
    const raw = value.pinned
    const pinned =
      typeof raw === 'number' && Number.isFinite(raw)
        ? Math.min(Math.max(Math.trunc(raw), 0), tabs.length)
        : 0
    return pinned > 0
      ? { kind: 'pane', id, tabs, activeTab, pinned }
      : { kind: 'pane', id, tabs, activeTab }
  }
  if (value.kind === 'split') {
    const direction = value.direction
    if (direction !== 'row' && direction !== 'column') {
      throw new ParseFailure(`${where}: "direction" must be "row" or "column"`)
    }
    const { children, sizes } = value
    if (!Array.isArray(children)) throw new ParseFailure(`${where}: "children" must be a list`)
    if (!isNumberList(sizes)) throw new ParseFailure(`${where}: "sizes" must be a list of numbers`)
    return {
      kind: 'split',
      id,
      direction,
      children: children.map((child: unknown, at) => readNode(child, `${where}.children[${at}]`)),
      sizes,
    }
  }
  throw new ParseFailure(`${where}: "kind" must be "pane" or "split"`)
}

/** The saved maximize if it names a pane and splits of this layout with valid sizes, else undefined. */
function readMaximized(value: unknown, layout: Layout): MaximizedState | undefined {
  if (!isRecord(value) || typeof value.paneId !== 'string' || !isRecord(value.saved)) return
  if (!leaves(layout.root).some((pane) => pane.id === value.paneId)) return
  const splits = splitsById(layout.root)
  const saved: Record<SplitId, readonly number[]> = {}
  for (const [id, sizes] of Object.entries(value.saved)) {
    const split = splits.get(id)
    if (!split || !isNumberList(sizes) || !validSizes(sizes, split.children.length)) return
    saved[id] = sizes
  }
  return Object.keys(saved).length === 0 ? undefined : { paneId: value.paneId, saved }
}

/** Reads saved text back into a layout, or says why it cannot. Saved data is untrusted until it passes. */
export function deserialize(text: string): ParseResult {
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value)) throw new ParseFailure('layout: expected an object')
    const { nextId } = value
    if (typeof nextId !== 'number') throw new ParseFailure('layout: "nextId" must be a number')
    const layout: Layout = {
      root: readNode(value.root, 'layout.root'),
      activePane: readString(value, 'activePane', 'layout'),
      nextId,
    }
    const [problem] = validateLayout(layout)
    if (problem) throw new ParseFailure(`layout: ${problem}`)
    // Like the pinned count, a maximize that cannot be read costs the layout nothing: the sizes in
    // the tree are valid on their own, so the panes just open as they were left, not maximized.
    const maximized = readMaximized(value.maximized, layout)
    return { ok: true, layout: maximized ? { ...layout, maximized } : layout }
  } catch (error) {
    if (error instanceof ParseFailure) return { ok: false, error: error.message }
    if (error instanceof SyntaxError) return { ok: false, error: `layout: ${error.message}` }
    throw error
  }
}
