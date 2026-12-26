import { shallowRef } from 'vue'
import { positionOf } from '@/editor/goToLine'
import { findAnchor } from '@/editor/headingSlug'
import { getHost } from '@/platform'
import type { TabId } from '@/workbench/splitTree'
import {
  describe,
  documentOfTab,
  errorKind,
  followerOfTab,
  invalidateDocumentLinks,
  openPath,
  setLinkFollower,
} from './store'
import { reportError, reportWarning } from '@/shell/toasts'

/**
 * Following links. What a target may do is decided by the link guard in Rust; this module only
 * acts on its answer: a heading jump, a file in a tab (at the line the link names), a question
 * before a file opens in its default app, or a question before creating a missing `.md` file
 * inside an open workspace folder.
 */

/** A link waiting for the user's yes: opening an external file or creating a missing `.md` file. */
export interface PendingLink {
  readonly kind: 'open' | 'create'
  readonly tabId: TabId
  readonly docId: number
  readonly href: string
  /** The file as Rust resolved it, for the question. */
  readonly path: string
}

/** The open question, shown as a banner in the pane of `tabId`. One at a time. */
export const pendingLink = shallowRef<PendingLink | null>(null)

/** Moves a tab's caret to the heading a fragment names. False when there is no such heading. */
export function jumpToFragment(tabId: TabId, fragment: string): boolean {
  const follower = followerOfTab(tabId)
  if (follower === undefined) return false
  const pos = findAnchor(follower.state.doc, fragment)
  if (pos === null) {
    reportWarning(`No heading #${fragment} in ${documentOfTab(tabId)?.name ?? 'this file'}`)
    return false
  }
  follower.reveal(pos)
  return true
}

/**
 * Moves to the place a link names in the file it opened. A heading the fragment names wins over a
 * line, so `#l5` still finds a heading called L5.
 */
function jumpToPlace(tabId: TabId, fragment: string, line: number | null, column: number): void {
  const follower = followerOfTab(tabId)
  if (follower === undefined) return
  const doc = follower.state.doc
  if (line !== null && (fragment === '' || findAnchor(doc, fragment) === null))
    follower.reveal(positionOf(doc, { line, column }))
  else if (fragment !== '') jumpToFragment(tabId, fragment)
}

/**
 * Follows `href`, written in the document of `tabId`. `confirmed` is the user's yes for a file
 * that opens in its default app; without it, such a file raises `pendingLink` instead.
 */
export async function followLinkFrom(tabId: TabId, href: string, confirmed = false): Promise<void> {
  const doc = documentOfTab(tabId)
  if (doc === undefined) return
  const host = await getHost()
  let followed
  try {
    followed = await host.followLink(doc.id, href, confirmed)
  } catch (error) {
    switch (errorKind(error)) {
      case 'needs-confirmation': {
        const info = await host.describeLink(doc.id, href).catch(() => null)
        const path = info !== null && 'path' in info ? info.path : href
        pendingLink.value = { kind: 'open', tabId, docId: doc.id, href, path }
        return
      }
      case 'link-refused':
        reportWarning(`This link cannot be followed: ${href}`)
        return
      case 'not-found': {
        const creatable = await host.canCreateMissingLink(doc.id, href).catch(() => null)
        if (creatable !== null) {
          pendingLink.value = { kind: 'create', tabId, docId: doc.id, href, path: creatable }
          return
        }
        reportWarning(`Link target not found: ${href}`)
        return
      }
      case undefined:
      default:
        reportError(`Could not follow the link: ${describe(error)}`)
        return
    }
  }
  switch (followed.kind) {
    case 'anchor':
      jumpToFragment(tabId, followed.fragment)
      return
    case 'opened':
      return
    case 'document': {
      const opened = await openPath(followed.path).catch((error: unknown) => {
        reportError(`Could not open ${followed.path}: ${describe(error)}`)
        return null
      })
      if (opened === null) return
      jumpToPlace(opened, followed.fragment ?? '', followed.line, followed.column ?? 1)
      return
    }
    default: {
      const unreachable: never = followed
      return unreachable
    }
  }
}

/** Answers the open question: open the file, create the missing `.md` file, or cancel. */
export async function resolvePendingLink(choice: 'open' | 'create' | 'cancel'): Promise<void> {
  const pending = pendingLink.value
  pendingLink.value = null
  if (pending === null || choice === 'cancel') return
  if (pending.kind === 'create') {
    if (choice !== 'create') return
    try {
      const host = await getHost()
      const created = await host.createMissingLink(pending.docId, pending.href)
      invalidateDocumentLinks(pending.docId, pending.href)
      await openPath(created)
    } catch (error) {
      reportError(`Could not create ${pending.href}: ${describe(error)}`)
    }
    return
  }
  await followLinkFrom(pending.tabId, pending.href, true)
}

setLinkFollower((tabId, href) => {
  followLinkFrom(tabId, href).catch((error: unknown) => {
    reportError(`Could not follow the link: ${describe(error)}`)
  })
})
