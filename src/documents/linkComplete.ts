import type { Text } from '@codemirror/state'
import { githubSlug, headingText, scanHeadings } from '@/editor/headingSlug'
import { linkTarget } from '@/editor/imagePaste'
import type { LinkCompletionItem, LinkCompletionProvider, LinkContext } from '@/editor/linkComplete'
import { isImageName } from '@/features/tree/model'
import { rankByFuzzy } from '@/lib/fuzzy'
import { relativeLinkPath, resolveRelativePath } from '@/lib/relPath'
import { getHost } from '@/platform'

/** Minimal document info needed by the link completion provider. */
export interface LinkCompleteDoc {
  readonly path: string
  readonly untitled: boolean
  readonly doc: Text
}

let outlineSeq = 1_000_000

function anchorsFromDoc(doc: Text): { text: string; slug: string; level: number }[] {
  const seen = new Map<string, number>()
  return scanHeadings(doc).map((h) => {
    const rendered = headingText(h.text)
    const base = githubSlug(rendered)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return {
      text: rendered,
      slug: count === 0 ? base : `${base}-${String(count)}`,
      level: h.level,
    }
  })
}

function anchorsFromOutline(
  headings: readonly { readonly level: number; readonly text: string }[],
): { text: string; slug: string; level: number }[] {
  const seen = new Map<string, number>()
  return headings.map((h) => {
    const rendered = headingText(h.text)
    const base = githubSlug(rendered)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return {
      text: rendered,
      slug: count === 0 ? base : `${base}-${String(count)}`,
      level: h.level,
    }
  })
}

function filterAnchors(
  anchors: readonly { readonly text: string; readonly slug: string; readonly level: number }[],
  query: string,
): LinkCompletionItem[] {
  const usable = anchors.filter((a) => a.slug !== '')
  const toItem = (a: { text: string; slug: string; level: number }): LinkCompletionItem => ({
    label: a.slug,
    detail: a.text,
    insert: a.slug,
    badge: `H${String(a.level)}`,
  })
  const trimmed = query.trim()
  if (trimmed === '') return usable.slice(0, 40).map(toItem)
  return rankByFuzzy(usable, trimmed, (a) => `${a.slug} ${a.text}`)
    .slice(0, 40)
    .map(({ item }) => toItem(item))
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * Builds the `LinkCompletionProvider` for one Markdown document, reading relative workspace files
 * from Rust's workspace index and headings from open buffers or `outlineScan`.
 */
export function createLinkCompletionProvider(
  current: () => LinkCompleteDoc | undefined,
  findOpenByPath: (path: string) => LinkCompleteDoc | undefined,
): LinkCompletionProvider {
  return async (ctx: LinkContext): Promise<readonly LinkCompletionItem[]> => {
    const doc = current()
    if (doc === undefined) return []

    if (ctx.kind === 'anchor') {
      if (ctx.fileTarget === '') {
        return filterAnchors(anchorsFromDoc(doc.doc), ctx.query)
      }
      if (doc.untitled) return []
      const targetPath = resolveRelativePath(doc.path, safeDecode(ctx.fileTarget))
      if (targetPath === null) return []
      const open = findOpenByPath(targetPath)
      if (open !== undefined) {
        return filterAnchors(anchorsFromDoc(open.doc), ctx.query)
      }
      try {
        const host = await getHost()
        const answer = await host.outlineScan({ id: ++outlineSeq, path: targetPath })
        return filterAnchors(anchorsFromOutline(answer.headings), ctx.query)
      } catch {
        return []
      }
    }

    // File completion: needs a saved document path to compute relative links.
    if (doc.untitled) return []
    const host = await getHost()
    const search = ctx.query.replace(/^\.\/+/, '').replace(/^(?:\.\.\/)+/, '')
    const answer = await host.quickOpenQuery(search, 50)
    const candidates: { item: LinkCompletionItem; image: boolean }[] = []
    for (const file of answer.items) {
      if (file.path.toLowerCase() === doc.path.toLowerCase()) continue
      const rel = relativeLinkPath(doc.path, file.path)
      if (rel === null) continue
      const encoded = linkTarget(rel)
      const image = isImageName(file.path)
      candidates.push({
        image,
        item: {
          label: rel,
          insert: encoded,
          ...(image ? { badge: 'img' } : {}),
        },
      })
    }
    if (ctx.isImage) {
      candidates.sort((a, b) => Number(b.image) - Number(a.image))
    }
    return candidates.slice(0, 30).map((c) => c.item)
  }
}
