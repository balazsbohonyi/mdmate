import type { StateEffect } from '@codemirror/state'
import { documentOfTab, followerOfTab } from '@/documents/store'
import type { Follower } from '@/documents/follower'
import { heldSearchHits, setSearchHits, type SearchHitRange } from '@/editor/matchTicks'
import { revealedRange, revealMarkEffect } from '@/editor/revealMark'
import { searchMarksOf, setSearchMarks } from '@/editor/searchMarks'
import { dismissSearchMarks, hitsOfFile, searchMarksDismissed, searchMarksShown } from './store'
import type { SearchHit } from '@/platform'

/** The list each tab's places were made from. */
const madeFrom = new WeakMap<Follower, readonly SearchHit[]>()

/**
 * Puts the folder search's hits in a tab's file on its editor, marked in the text and as ticks along
 * the scrollbar, and says whether they show. A hit knows its line and column from when the search
 * read the file, and a document with unsaved edits was searched from its unsaved text. The editor
 * moves the places with every edit after that, so they are set again only when the list for the
 * file changed. Called when a tab is shown, and whenever the list or the showing changes.
 */
export function syncSearchTicks(tabId: string): void {
  const follower = followerOfTab(tabId)
  const doc = documentOfTab(tabId)
  if (follower === undefined || doc === undefined || doc.untitled) return
  const effects: StateEffect<unknown>[] = []
  const shown = searchMarksShown.value
  if (searchMarksOf(follower.state)?.shown !== shown) {
    effects.push(setSearchMarks.of({ shown, dismiss: dismissSearchMarks }))
  }
  const found = hitsOfFile(doc.path)
  const held = heldSearchHits(follower.state)
  // The list of a file grows while its search runs, and a new search makes a new one.
  if (held.length !== found.length || (found.length > 0 && madeFrom.get(follower) !== found)) {
    const text = follower.state.doc
    const places = found.map((hit): SearchHitRange => {
      const line = text.line(Math.min(Math.max(hit.line, 1), text.lines))
      const from = line.from + Math.min(hit.column, line.length)
      return { from, to: Math.min(from + hit.length, line.to) }
    })
    effects.push(setSearchHits.of(places))
    madeFrom.set(follower, found)
  }
  // The mark of an opened result goes for good with its search, or when dismissed.
  const gone = found.length === 0 || searchMarksDismissed.value
  if (gone && revealedRange(follower.state)?.search === true) {
    effects.push(revealMarkEffect.of(null))
  }
  if (effects.length > 0) follower.dispatch({ effects })
}
