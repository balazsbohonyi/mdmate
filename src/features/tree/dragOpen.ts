import { openPath, reportOpenFailures } from '@/documents/store'
import { focusActiveEditor } from '@/workbench/focus'
import { findPane, type TabId } from '@/workbench/splitTree'
import { isPinned, moveTabTo, selectTab, splitPaneAtEdge, workbenchLayout } from '@/workbench/store'
import type { DropTarget } from '@/workbench/tabDropTarget'
import { afterOpens } from './store'

/**
 * Opens files dragged from the tree where they were released (P9.2-T41): a pane, a place in its tab
 * strip, or a new pane on one of its edges. `paths` come in tree order and are opened in it; the tab
 * of `grabbed`, the row the drag was taken by, ends up shown. A file the pane already shows keeps
 * its tab, which a strip drop moves along with the others. A file that cannot be opened is reported
 * and the others still open. It runs after any open still in progress.
 */
export function openDraggedFiles(
  paths: readonly string[],
  grabbed: string,
  target: DropTarget,
): Promise<void> {
  const run = async (): Promise<void> => {
    const at = findPane(workbenchLayout.value, target.paneId)
    if (at === undefined) return
    const made = target.kind === 'edge' ? splitPaneAtEdge(target.paneId, target.edge) : null
    const paneId = made?.paneId ?? target.paneId
    // The tabs at and after the drop spot, read before opening adds any.
    const after = target.kind === 'strip' ? at.tabs.slice(target.index) : []
    const opened: { path: string; tab: TabId }[] = []
    const failed: [string, unknown][] = []
    for (const path of paths) {
      try {
        opened.push({ path, tab: await openPath(path, paneId) })
      } catch (error) {
        failed.push([path, error])
      }
    }
    if (opened.length === 0) made?.undo()
    if (target.kind === 'strip') {
      // A pinned tab stays where it was pinned. The others each go in front of the first tab after
      // the spot that is not one of them.
      const moved = new Set(opened.map((file) => file.tab).filter((tab) => !isPinned(tab)))
      const next = after.find((tab) => !moved.has(tab))
      for (const tab of moved) {
        const others = findPane(workbenchLayout.value, paneId)?.tabs.filter((id) => id !== tab)
        moveTabTo(tab, paneId, next === undefined ? undefined : others?.indexOf(next))
      }
    }
    const shown = opened.find((file) => file.path === grabbed) ?? opened[0]
    if (shown !== undefined) {
      selectTab(shown.tab)
      focusActiveEditor()
    }
    await reportOpenFailures(failed)
  }
  return afterOpens(run)
}
