import { EditorView } from '@codemirror/view'
import { EMPTY_FIND, FIND_COUNT_EVENT, findEffect, type FindCount } from '@/editor/find'
import type { ScenarioContext, ScenarioOutput } from './params'
import { framePresented, waitUntil } from './support'
import { typing, type TypingMode } from './typing'

/** One letter: the query with the most matches, and so the longest list behind the marks. */
const QUERY = 'e'

/**
 * ISC-908: typing on the largest file the speed gates are measured with (`realistic-limit.md`, the
 * 3 MiB fixture cut to 3 MiB at a line end) with the query "e" set. It is the `typing-1mb`
 * scenario otherwise (same caret, keys and measure), with sticky headings off. The minimap is off,
 * which is how ISC-908's limit is judged; `--set minimap=1` types with it on, as the app ships, and
 * the verdict printed against that limit then says nothing about the claim.
 * The keys start only when the count has finished and the marks along the scrollbar are drawn, so
 * every key moves and draws marks for the whole list of matches, and the minimap's marks, as it
 * does when someone types with the bar open.
 *
 * It fails if the finished count is 10,000 or less (a cap would be back), if the marks were never
 * drawn again during the keys, or if the minimap was not as asked for. What it does not include:
 * the count that starts again 250 ms after an edit, which the keys, 50 ms apart, never let start; `find-count` times its slices. The find
 * bar itself is not mounted, as in `typing-find-open`. Its wording was written into
 * `ai-docs/phases/phase-09.1/decisions.md` before its first run.
 */
export async function typingFindLarge(
  ctx: ScenarioContext,
  mode: TypingMode,
): Promise<ScenarioOutput> {
  const mapped = ctx.params.minimap !== 0
  let matches = 0
  let drawings = 0
  let observer: MutationObserver | undefined
  let out: ScenarioOutput
  try {
    const setUp = async (view: EditorView): Promise<void> => {
      view.dom.addEventListener(FIND_COUNT_EVENT, (event) => {
        const count = (event as CustomEvent<FindCount>).detail
        if (!count.counting) matches = count.total
      })
      view.dispatch({ effects: findEffect({ ...EMPTY_FIND, search: QUERY }) })
      await waitUntil(
        () => matches > 0 && view.dom.querySelector('.cm-md-tick') !== null,
        30_000,
        'the finished count and the marks along the scrollbar',
      )
      await framePresented()
      observer = new MutationObserver((records) => {
        for (const record of records) {
          if ((record.target as Element).classList.contains('cm-md-ticks')) drawings += 1
        }
      })
      observer.observe(view.dom, { childList: true, subtree: true })
    }
    out = await typing(ctx, mode, 'realistic-limit.md', setUp, { minimap: mapped })
  } finally {
    observer?.disconnect()
  }
  if (matches <= 10_000) throw new Error(`only ${String(matches)} matches; the count is capped`)
  if (drawings === 0) throw new Error('the marks were never drawn during the keys')
  if (out.values?.minimaps !== (mapped ? 1 : 0)) {
    throw new Error(`${String(out.values?.minimaps)} minimaps, not as asked for`)
  }
  return {
    samples: out.samples,
    values: { ...out.values, matches, tickDrawings: drawings },
  }
}
