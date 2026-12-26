import { documentOfTab, openPath, reportOpenFailures } from '@/documents/store'
import { dropPosition, imageSink, insertDropped, linkTarget } from '@/editor/imagePaste'
import { editorUnder, paneUnder } from '@/features/drop'
import { relativeLinkPath } from '@/lib/relPath'
import type { Point } from '@/platform'
import { focusActiveEditor } from '@/workbench/focus'
import { findPane, type TabId } from '@/workbench/splitTree'
import { isPinned, moveTabTo, selectTab, splitPaneAtEdge, workbenchLayout } from '@/workbench/store'
import type { FileDrop, TextDrop } from '@/workbench/tabDrag'
import type { DropTarget } from '@/workbench/tabDropTarget'
import { baseName, isImageName } from './model'
import { afterOpens } from './store'

/**
 * Where pictures released at `point` would be linked (P9.2-T42): on the text of a document that can
 * be edited, as an Explorer drop has it. Null anywhere else, a reading view included, where the
 * files open instead.
 */
export function textDropAt(point: Point): TextDrop | null {
  const view = editorUnder(point)
  const paneId = paneUnder(point)
  if (view === null || paneId === undefined) return null
  if (view.state.readOnly || view.state.facet(imageSink)?.link === undefined) return null
  const at = dropPosition(view, point)
  if (at === null) return null
  const caret = view.coordsAtPos(at)
  const { left, top, bottom } = caret ?? { left: point.x, top: point.y - 8, bottom: point.y + 8 }
  return {
    kind: 'text',
    paneId,
    view,
    at,
    preview: { left: left - 1, right: left + 1, top, bottom },
  }
}

/**
 * Opens files dragged from the tree where they were released (P9.2-T41): a pane, a place in its tab
 * strip, or a new pane on one of its edges. `paths` come in tree order and are opened in it; the tab
 * of `grabbed`, the row the drag was taken by, ends up shown. A file the pane already shows keeps
 * its tab, which a strip drop moves along with the others. A file that cannot be opened is reported
 * and the others still open. On a document's text the pictures become links there and only the
 * other files open, in that pane. It runs after any open still in progress.
 */
/** Display label for a workspace file inserted as a Markdown link via Shift+drag. */
function linkLabelFor(path: string): string {
  const name = baseName(path)
  const stripped = name.replace(/\.(?:md|markdown|mdown|mkd|mkdn|mdx)$/i, '')
  const label = stripped === '' ? name : stripped
  return label.replaceAll('[', '\\[').replaceAll(']', '\\]')
}

/** Inserts relative Markdown links `[name](rel/path)` at `at` in `view` in one undoable step. */
function insertFileLinks(
  view: TextDrop['view'],
  paneId: TextDrop['paneId'],
  paths: readonly string[],
  at: number,
): boolean {
  const tab = findPane(workbenchLayout.value, paneId)?.activeTab ?? null
  const doc = tab === null ? undefined : documentOfTab(tab)
  if (doc === undefined || doc.untitled || doc.kind !== 'markdown' || view.state.readOnly) {
    return false
  }
  const parts: string[] = []
  for (const path of paths) {
    const rel = relativeLinkPath(doc.path, path)
    if (rel === null) continue
    parts.push(`[${linkLabelFor(path)}](${linkTarget(rel)})`)
  }
  if (parts.length === 0) return false
  const insert = parts.join(' ')
  const pos = Math.min(Math.max(at, 0), view.state.doc.length)
  view.dispatch({
    changes: { from: pos, to: pos, insert },
    selection: { anchor: pos + insert.length },
    scrollIntoView: true,
    userEvent: 'input.drop',
  })
  return true
}

export function openDraggedFiles(
  paths: readonly string[],
  grabbed: string,
  target: FileDrop,
  options: { readonly linkNonImages?: boolean } = {},
): Promise<void> {
  if (target.kind !== 'text') return afterOpens(() => openAt(paths, grabbed, target))
  return afterOpens(async () => {
    const { view, at, paneId, preview } = target
    const images = paths.filter(isImageName)
    const others = paths.filter((path) => !isImageName(path))
    let insertAt = at
    if (images.length > 0) {
      const beforeLen = view.state.doc.length
      const linkedImages = await insertDropped(view, images, insertAt, 'sidebar')
      if (linkedImages) insertAt += view.state.doc.length - beforeLen
      else {
        await openAt(paths, grabbed, { kind: 'pane', paneId, preview })
        return
      }
    }
    if (others.length > 0) {
      if (options.linkNonImages === true && insertFileLinks(view, paneId, others, insertAt)) {
        view.focus()
        return
      }
      await openAt(others, grabbed, { kind: 'pane', paneId, preview })
      return
    }
    view.focus()
  })
}

async function openAt(
  paths: readonly string[],
  grabbed: string,
  target: DropTarget,
): Promise<void> {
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
