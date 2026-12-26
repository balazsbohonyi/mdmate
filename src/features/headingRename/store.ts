import { shallowRef } from 'vue'
import {
  applyOpenDocumentChanges,
  describe,
  documentOfTab,
  followerOfTab,
  invalidateDocumentLinks,
  openDocumentBuffers,
} from '@/documents/store'
import { headingAtCaret, previewHeadingSlug, type HeadingAtCaret } from '@/editor/headingRename'
import { getHost, type HeadingRenamePlan, type Utf16Edit } from '@/platform'
import { reportError, reportWarning } from '@/shell/toasts'
import { focusActiveEditor } from '@/workbench/focus'
import { activeTabId } from '@/workbench/tabMenu'
import { tabRecord } from '@/workbench/store'

export interface RenameHeadingPrompt {
  readonly tabId: string
  readonly docId: number
  readonly heading: HeadingAtCaret
  readonly plan: HeadingRenamePlan | null
  readonly loading: boolean
}

export const renameHeadingPrompt = shallowRef<RenameHeadingPrompt | null>(null)

let planSeq = 0

/** True when the active tab is an editable Markdown document with the caret on a heading line. */
export function canRenameHeading(): boolean {
  const tab = activeTabId()
  if (tab === null || tabRecord(tab)?.kind !== 'markdown') return false
  const follower = followerOfTab(tab)
  if (follower === undefined) return false
  return headingAtCaret(follower.state) !== null
}

/** True when focus currently sits inside a CodeMirror editor (not the sidebar or another control). */
export function isEditorFocused(): boolean {
  if (typeof document === 'undefined' || typeof Element === 'undefined') return false
  const active = document.activeElement
  return active instanceof Element && active.closest('.cm-editor') !== null
}

/** Opens the Rename Heading prompt for the heading under the active caret. */
export async function openRenameHeading(): Promise<boolean> {
  const tab = activeTabId()
  if (tab === null || tabRecord(tab)?.kind !== 'markdown') return false
  const doc = documentOfTab(tab)
  const follower = followerOfTab(tab)
  if (doc === undefined || follower === undefined) return false
  const heading = headingAtCaret(follower.state)
  if (heading === null) return false

  const mine = ++planSeq
  renameHeadingPrompt.value = {
    tabId: tab,
    docId: doc.id,
    heading,
    plan: null,
    loading: true,
  }
  try {
    const host = await getHost()
    const plan = await host.planHeadingRename(doc.id, heading.line, openDocumentBuffers())
    if (mine === planSeq && renameHeadingPrompt.value !== null) {
      renameHeadingPrompt.value = {
        ...renameHeadingPrompt.value,
        plan,
        loading: false,
      }
    }
  } catch (error) {
    if (mine === planSeq && renameHeadingPrompt.value !== null) {
      renameHeadingPrompt.value = { ...renameHeadingPrompt.value, loading: false }
    }
    reportError(`Could not inspect heading links: ${describe(error)}`)
  }
  return true
}

/** Closes the Rename Heading prompt without changing anything. */
export function cancelRenameHeading(): void {
  planSeq += 1
  renameHeadingPrompt.value = null
  focusActiveEditor()
}

/** Computes the preview slug for the user's input inside the modal. */
export function slugPreviewFor(rawText: string): string {
  return previewHeadingSlug(rawText)
}

function overlaps(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom < bTo && bFrom < aTo
}

/**
 * Applies the heading rename: updates the heading text and (when `updateLinks` is true) atomically
 * rewrites matching `#slug` links in the same file, other open tabs, and closed workspace files.
 */
export async function confirmRenameHeading(
  nextRawText: string,
  updateLinks: boolean,
): Promise<boolean> {
  const current = renameHeadingPrompt.value
  if (current === null) return false
  const trimmed = nextRawText.trim()
  if (trimmed === '') return false

  renameHeadingPrompt.value = null
  planSeq += 1

  const follower = followerOfTab(current.tabId)
  const doc = documentOfTab(current.tabId)
  if (follower === undefined || doc === undefined) return false

  const { heading } = current
  if (trimmed === heading.rawText) {
    focusActiveEditor()
    return true
  }

  const beforeText = follower.state.doc.toString()
  const afterActiveText =
    beforeText.slice(0, heading.textFrom) + trimmed + beforeText.slice(heading.textTo)

  const headingChange = {
    from: heading.textFrom,
    to: heading.textTo,
    insert: trimmed,
  }

  if (!updateLinks) {
    follower.dispatch({
      changes: headingChange,
      selection: { anchor: heading.textFrom + trimmed.length },
      userEvent: 'input.renameHeading',
    })
    invalidateDocumentLinks()
    focusActiveEditor()
    return true
  }

  try {
    const host = await getHost()
    const report = await host.applyHeadingRename(
      doc.id,
      heading.line,
      afterActiveText,
      openDocumentBuffers(),
    )
    const activeAnchorEdits: readonly Utf16Edit[] =
      report.openEdits.find((entry) => entry.id === doc.id)?.edits ?? []

    // Combine heading text replacement + non-overlapping same-file anchor edits into ONE undoable step.
    const combined = [
      headingChange,
      ...activeAnchorEdits.filter(
        (edit) => !overlaps(edit.from, edit.to, headingChange.from, headingChange.to),
      ),
    ].sort((a, b) => a.from - b.from)

    follower.dispatch({
      changes: combined,
      userEvent: 'input.renameHeading',
    })

    for (const openEdit of report.openEdits) {
      if (openEdit.id === doc.id) continue
      applyOpenDocumentChanges(openEdit.id, openEdit.edits)
    }

    if (report.failed.length > 0) {
      reportWarning(
        `Updated heading, but ${String(report.failed.length)} file(s) could not be rewritten.`,
      )
    }
    invalidateDocumentLinks()
  } catch (error) {
    reportError(`Could not rename heading: ${describe(error)}`)
    return false
  } finally {
    focusActiveEditor()
  }
  return true
}

/** Resets prompt state. For tests. */
export function resetHeadingRename(): void {
  planSeq += 1
  renameHeadingPrompt.value = null
}
