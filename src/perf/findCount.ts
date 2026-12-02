import { search } from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import { EMPTY_FIND, findEffect, type FindSpec } from '@/editor/find'
import { followScan } from '@/editor/findScan'
import type { ScenarioContext, ScenarioOutput } from './params'
import { decodeUtf8 } from './support'

/** What ISC-898 allows a slice. */
const SLICE_LIMIT_MS = 20

const QUERIES: readonly (readonly [string, Partial<FindSpec>])[] = [
  ['a common letter', { search: 'e' }],
  ['a word that is absent', { search: 'zzqqxx' }],
  ['a pattern', { search: 'th.', regexp: true }],
  ['a pattern over lines', { search: '\\n## ', regexp: true }],
]

/**
 * ISC-898 in the release build: counts four queries in the 10 MB fixture and in three copies of it
 * (just under the 32 MiB opening cap), with the page's own timers between the slices, and records
 * the longest slice of each count, the time to the total, and the longest wait of another timer. It
 * fails if any slice took more than 20 ms.
 */
export async function findCount(ctx: ScenarioContext): Promise<ScenarioOutput> {
  const text = decodeUtf8(await ctx.host.readFile(ctx.fixture('realistic-10mb.md')))
  const values: Record<string, number> = {}
  let worst = 0
  for (const [size, doc] of [
    ['10 MB', text],
    ['30 MB', text.repeat(3)],
  ] as const) {
    const base = EditorState.create({ doc, extensions: [search()] })
    for (const [name, spec] of QUERIES) {
      const state = base.update({ effects: findEffect({ ...EMPTY_FIND, ...spec }) }).state
      let longestGap = 0
      let last = performance.now()
      const other = setInterval(() => {
        const now = performance.now()
        longestGap = Math.max(longestGap, now - last)
        last = now
      }, 0)
      const started = performance.now()
      const scan = await new Promise<ReturnType<typeof followScan>>((resolve) => {
        const followed = followScan(state, () => {
          if (followed.scan.done) resolve(followed)
        })
      })
      const totalMs = performance.now() - started
      clearInterval(other)
      const { count, slices, longestSliceMs } = scan.scan
      scan.release()
      worst = Math.max(worst, longestSliceMs)
      const key = `${size}, ${name}`
      values[`${key}: matches`] = count
      values[`${key}: ms to the total`] = Math.round(totalMs)
      values[`${key}: slices`] = slices
      values[`${key}: longest slice, ms`] = Math.round(longestSliceMs * 10) / 10
      values[`${key}: longest wait of another timer, ms`] = Math.round(longestGap * 10) / 10
    }
  }
  values.checkFailed = worst > SLICE_LIMIT_MS ? 1 : 0
  return { samples: {}, values }
}
