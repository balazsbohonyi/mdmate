import type { StateEffect } from '@codemirror/state'
import { documentOfTab, followerOfTab } from '@/documents/store'
import { heldSearchHits, setSearchHits, type SearchHitRange } from '@/editor/matchTicks'
import { revealedRange, revealMarkEffect } from '@/editor/revealMark'
import { searchMarksOf, setSearchMarks } from '@/editor/searchMarks'
import { dismissSearchMarks, hitsOfFile, searchMarksDismissed, searchMarksShown } from './store'

const samePlaces = (a: readonly SearchHitRange[], b: readonly SearchHitRange[]): boolean =>
  a.length === b.length && a.every((p, i) => p.from === b[i]?.from && p.to === b[i]?.to)

/**
 * Puts the folder search's hits in a tab's file on its editor, marked in the text and as ticks along
 * the scrollbar, and says whether they show. The document says where they are. Called when a tab is
 * shown, and whenever the list or the showing changes; it dispatches only what differs.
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
  const places = found.length === 0 ? [] : doc.searchPlaces(found)
  if (!samePlaces(heldSearchHits(follower.state), places)) effects.push(setSearchHits.of(places))
  // The mark of an opened result goes for good with its search, or when dismissed.
  const gone = found.length === 0 || searchMarksDismissed.value
  if (gone && revealedRange(follower.state)?.search === true) {
    effects.push(revealMarkEffect.of(null))
  }
  if (effects.length > 0) follower.dispatch({ effects })
}
