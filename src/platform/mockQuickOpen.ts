import { fuzzyMatch } from '@/lib/fuzzy'
import type { QuickOpenAnswer, QuickOpenItem } from './quickOpen'

const slashes = (path: string): string => path.replaceAll('\\', '/').replace(/\/$/, '')

const byRel = (a: string, b: string): number => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()]
  return x < y ? -1 : x > y ? 1 : 0
}

/**
 * The folders that match, by the rules of the Rust index: a name for a query with no slash, a path
 * for one with a slash, the text as one run when any folder has it, and the folders a closing slash
 * names before the ones inside them.
 */
function matchingFolders(all: ReadonlyMap<string, string>, typed: string): QuickOpenItem[] {
  const slashed = typed.includes('/')
  const wanted = typed.toLowerCase()
  const candidates = [...all].map(([rel, path]) => {
    const nameStart = rel.lastIndexOf('/') + 1
    const hay = slashed ? `${rel}/` : rel
    return { rel, path, nameStart, hay, from: slashed ? 0 : nameStart }
  })
  const run = candidates.filter((folder) => folder.hay.toLowerCase().includes(wanted, folder.from))
  const literal = run.length > 0
  return (literal ? run : candidates)
    .flatMap((folder) => {
      const hit = fuzzyMatch(typed, folder.hay, folder.from)
      if (hit === null) return []
      const start = folder.hay.toLowerCase().indexOf(wanted, folder.from)
      const matches = literal ? Array.from(wanted, (_, at) => start + at) : hit.matches
      const named = literal && wanted.endsWith('/') && folder.hay.toLowerCase().endsWith(wanted)
      const item: QuickOpenItem = {
        path: folder.path,
        rel: folder.rel,
        nameStart: folder.nameStart,
        matches: matches.filter((at) => at < folder.rel.length),
      }
      return [{ item, named, score: hit.score }]
    })
    .sort(
      (a, b) =>
        Number(b.named) - Number(a.named) ||
        b.score - a.score ||
        a.item.rel.length - b.item.rel.length ||
        byRel(a.item.rel, b.item.rel),
    )
    .map((found) => found.item)
}

/**
 * Ctrl+P for the browser stand-in: every file under the roots and the folders on the way to them, ranked with the same points as the
 * Rust index. It lists everything but `.git`, as Rust does; it is not the Rust code, which is
 * proven by its own tests.
 */
export function mockQuickOpen(
  paths: readonly string[],
  roots: readonly string[],
  query: string,
  limit: number,
): QuickOpenAnswer {
  const folders = roots.map(slashes)
  const several = folders.length > 1
  const entries: { path: string; rel: string; nameStart: number }[] = []
  /** The folders that hold a listed file: the path shown, and the folder's own. */
  const holding = new Map<string, string>()
  for (const path of paths) {
    const at = slashes(path)
    const root = folders.find((folder) => at.startsWith(`${folder}/`))
    if (root === undefined) continue
    const inside = at.slice(root.length + 1)
    if (inside.split('/').some((part) => part.toLowerCase() === '.git')) continue
    const label = root.split('/').pop() ?? root
    const rel = several ? `${label}/${inside}` : inside
    entries.push({ path, rel, nameStart: rel.lastIndexOf('/') + 1 })
    if (several) holding.set(label, root)
    const parts = inside.split('/').slice(0, -1)
    for (let depth = 1; depth <= parts.length; depth++) {
      const folder = parts.slice(0, depth).join('/')
      holding.set(several ? `${label}/${folder}` : folder, `${root}/${folder}`)
    }
  }
  const typed = query.replace(/\s+/g, '')
  let ranked: QuickOpenItem[]
  let total: number
  if (typed === '') {
    const sorted = [...entries].sort((a, b) => byRel(a.rel, b.rel))
    total = sorted.length
    ranked = sorted.slice(0, limit).map((entry) => ({ ...entry, matches: [] }))
  } else {
    const hits = entries.flatMap((entry) => {
      const hit = fuzzyMatch(typed, entry.rel, entry.nameStart)
      return hit === null ? [] : [{ entry, hit }]
    })
    hits.sort(
      (a, b) =>
        b.hit.score - a.hit.score ||
        a.entry.rel.length - b.entry.rel.length ||
        byRel(a.entry.rel, b.entry.rel),
    )
    total = hits.length
    ranked = hits.slice(0, limit).map(({ entry, hit }) => ({ ...entry, matches: hit.matches }))
  }
  const found = typed === '' ? [] : matchingFolders(holding, typed.replaceAll('\\', '/'))
  return { folders: found, items: ranked, total, indexed: entries.length, truncated: false }
}
