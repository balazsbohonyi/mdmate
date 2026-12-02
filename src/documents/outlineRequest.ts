import type { OutlineAnswer, OutlineRequest } from '@/platform'
import { isRefusal } from './refusal'

/** What a request is made from: the parts of a document that say where its text is. */
interface Scannable {
  readonly path: string
  readonly dirty: boolean
  readonly untitled: boolean
  snapshot(): { readonly text: string }
}

/** A heading scan of a document: its text when the disk does not have it, its path when it does. */
function outlineRequest(doc: Scannable, id: number): OutlineRequest {
  return doc.dirty || doc.untitled ? { id, text: doc.snapshot().text } : { id, path: doc.path }
}

/**
 * The headings of a document. A tab with nothing unsaved can still hold text over a file that is
 * no longer loaded; the scan of that file is refused, and the tab's own text is scanned instead.
 */
export function scanHeadings(
  doc: Scannable,
  scan: (request: OutlineRequest) => Promise<OutlineAnswer>,
  nextId: () => number,
): Promise<OutlineAnswer> {
  return scan(outlineRequest(doc, nextId())).catch((error: unknown) => {
    if (!isRefusal(error)) throw error
    return scan({ id: nextId(), text: doc.snapshot().text })
  })
}
