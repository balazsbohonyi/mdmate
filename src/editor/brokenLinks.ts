import { RangeSetBuilder, StateEffect, type Extension, Facet, type Text } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { splitColonLine } from '@/lib/lineSuffix'
import { headingAnchors } from './headingSlug'
import { inlineLinksIn } from './links'

/**
 * Draws links whose target file or `#heading` anchor is missing in a broken style. Cross-file
 * checks run in Rust (the link guard decides what a target is) and same-file `#anchor` checks run
 * against the live document's headings after the debounce pause. Typing never waits for either.
 */

/** How long an answer counts as fresh. A file can appear or vanish, so an old answer is asked again. */
export const FRESH_MS = 5000
/** How long the plugin waits after the last change before it asks. */
export const CHECK_DELAY_MS = 250
/** The most targets one request carries; Rust refuses more. */
const BATCH = 500

export const BROKEN_HINT = 'Missing file'

/** Result of checking one target: `true` -> missing file, `false`/`null` -> ok, string -> specific hint. */
export type LinkCheckResult = boolean | string | null

function normalizeReason(result: LinkCheckResult | undefined): string | null {
  if (result === true) return BROKEN_HINT
  if (typeof result === 'string' && result !== '') return result
  return null
}

/** The answers about one document's links, shared by all its tabs. */
export class LinkStatus {
  readonly #check: (hrefs: readonly string[]) => Promise<readonly LinkCheckResult[]>
  readonly #known = new Map<string, { reason: string | null; at: number }>()
  readonly #now: () => number
  readonly #listeners = new Set<() => void>()

  constructor(
    check: (hrefs: readonly string[]) => Promise<readonly LinkCheckResult[]>,
    now: () => number = Date.now,
  ) {
    this.#check = check
    this.#now = now
  }

  /** True when the target is known to be broken; false when it is valid or not known yet. */
  isMissing(href: string): boolean {
    return this.reasonOf(href) !== null
  }

  /** The hover hint explaining why `href` is broken, or `null` when valid or not known yet. */
  reasonOf(href: string): string | null {
    return this.#known.get(href)?.reason ?? null
  }

  /** Drops cached answers (for one target or all) and notifies mounted views to re-check. */
  invalidate(href?: string): void {
    if (href === undefined) this.#known.clear()
    else this.#known.delete(href)
    for (const listener of this.#listeners) listener()
  }

  /** Subscribes to cache invalidations. Returns the unsubscribe function. */
  onInvalidate(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** Targets with no answer, or an answer older than `FRESH_MS`. */
  stale(hrefs: Iterable<string>): string[] {
    const now = this.#now()
    const out = new Set<string>()
    for (const href of hrefs) {
      const known = this.#known.get(href)
      if (known === undefined || now - known.at >= FRESH_MS) out.add(href)
    }
    return [...out]
  }

  /** Asks about `hrefs` and remembers the answers. True when any answer changed. */
  async refresh(hrefs: readonly string[]): Promise<boolean> {
    let changed = false
    for (let start = 0; start < hrefs.length; start += BATCH) {
      const batch = hrefs.slice(start, start + BATCH)
      const answers = await this.#check(batch)
      const at = this.#now()
      batch.forEach((href, i) => {
        const reason = normalizeReason(answers[i])
        if (this.#known.get(href)?.reason !== reason) changed = true
        this.#known.set(href, { reason, at })
      })
    }
    return changed
  }
}

/** The status of the document a view shows. Without one, nothing is checked or drawn. */
export const linkStatus = Facet.define<LinkStatus, LinkStatus | null>({
  combine: (values) => values[0] ?? null,
})

/** True for a target that names a file relative to the document: no scheme, no `#` alone. */
export function isLocalTarget(href: string): boolean {
  const target = href.trim().replace(/^<(.*)>$/, '$1')
  if (target === '' || target.startsWith('#')) return false
  // `calc.ts:548` reads as a scheme too, so a path with a line is told apart first.
  if (splitColonLine(target.split('#', 1)[0] ?? '') !== null) return true
  return !/^[a-z][a-z0-9+.-]*:/i.test(target)
}

/** Extracts the decoded fragment of a same-file `#slug` link, or `null` for any other target. */
export function sameFileAnchor(href: string): string | null {
  const target = href.trim().replace(/^<(.*)>$/, '$1')
  if (!target.startsWith('#') || target.length <= 1) return null
  const raw = target.slice(1)
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** True when a target is checked for broken files or broken `#heading` anchors. */
export function isCheckableTarget(href: string): boolean {
  return isLocalTarget(href) || sameFileAnchor(href) !== null
}

/** Hover hint text for a missing heading anchor. */
export function missingHeadingHint(fragment: string): string {
  return `Missing heading #${fragment}`
}

const BROKEN_CLASS = 'cm-md-link-broken'
const brokenMark = Decoration.mark({
  class: BROKEN_CLASS,
  attributes: { 'data-hint': BROKEN_HINT },
})

function markForReason(reason: string): Decoration {
  if (reason === BROKEN_HINT) return brokenMark
  return Decoration.mark({
    class: BROKEN_CLASS,
    attributes: { 'data-hint': reason },
  })
}

/** Puts the mark on a link a widget draws, or takes it off. */
export function showBroken(link: HTMLElement, broken: boolean | string | null): void {
  const hint =
    typeof broken === 'string' && broken !== '' ? broken : broken === true ? BROKEN_HINT : null
  link.classList.toggle(BROKEN_CLASS, hint !== null)
  if (hint !== null) link.dataset.hint = hint
  else delete link.dataset.hint
}

/** The checkable links in the drawn tables of `view`: a widget is one piece to a decoration. */
function tableLinks(view: EditorView): { link: HTMLElement; href: string }[] {
  const links = view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-table [data-href]')
  return [...links].flatMap((link) => {
    const href = link.dataset.href ?? ''
    return isCheckableTarget(href) ? [{ link, href }] : []
  })
}
const refreshed = StateEffect.define<null>()

function visibleLinks(view: EditorView): { from: number; to: number; href: string }[] {
  const out = []
  for (const range of view.visibleRanges) {
    for (const hit of inlineLinksIn(view.state, range.from, range.to)) {
      if (isCheckableTarget(hit.href)) out.push(hit)
    }
  }
  return out
}

class BrokenLinks {
  decorations: DecorationSet = Decoration.none
  #timer: ReturnType<typeof setTimeout> | undefined
  #destroyed = false
  #unsub: (() => void) | undefined
  #anchorCache: { doc: Text; slugs: ReadonlySet<string> } | null = null
  readonly #anchorReasons = new Map<string, string | null>()
  readonly #view: EditorView

  constructor(view: EditorView) {
    this.#view = view
    const status = view.state.facet(linkStatus)
    if (status !== null) {
      this.#unsub = status.onInvalidate(() => {
        if (!this.#destroyed) this.#schedule(0)
      })
    }
    this.#redraw()
    this.#schedule()
  }

  update(update: ViewUpdate): void {
    const answered = update.transactions.some((tr) => tr.effects.some((e) => e.is(refreshed)))
    if (update.docChanged || update.viewportChanged || answered) this.#redraw()
    if (update.docChanged || update.viewportChanged || update.focusChanged) this.#schedule()
  }

  destroy(): void {
    this.#destroyed = true
    clearTimeout(this.#timer)
    this.#unsub?.()
    this.#unsub = undefined
  }

  #reasonFor(status: LinkStatus, href: string): string | null {
    if (sameFileAnchor(href) !== null) return this.#anchorReasons.get(href) ?? null
    return status.reasonOf(href)
  }

  #redraw(): void {
    const status = this.#view.state.facet(linkStatus)
    if (status === null) {
      this.decorations = Decoration.none
      return
    }
    const builder = new RangeSetBuilder<Decoration>()
    for (const link of visibleLinks(this.#view)) {
      const reason = this.#reasonFor(status, link.href)
      if (reason !== null) builder.add(link.from, link.to, markForReason(reason))
    }
    this.decorations = builder.finish()
  }

  /** Updates cached same-file `#anchor` results against the live document. True when any changed. */
  #checkSameFileAnchors(hrefs: readonly string[]): boolean {
    const anchors = hrefs.filter((href) => sameFileAnchor(href) !== null)
    if (anchors.length === 0) return false
    const doc = this.#view.state.doc
    if (this.#anchorCache?.doc !== doc) {
      const slugs = new Set(headingAnchors(doc).map((a) => a.slug))
      this.#anchorCache = { doc, slugs }
    }
    const { slugs } = this.#anchorCache
    let changed = false
    for (const href of anchors) {
      const fragment = sameFileAnchor(href)
      if (fragment === null) continue
      const wanted = fragment.replace(/^user-content-/, '')
      const found = slugs.has(wanted) || slugs.has(wanted.toLowerCase())
      const next = found ? null : missingHeadingHint(fragment)
      if (this.#anchorReasons.get(href) !== next) {
        this.#anchorReasons.set(href, next)
        changed = true
      }
    }
    return changed
  }

  /** Asks after `delay`, replacing any check already waiting. */
  #schedule(delay = CHECK_DELAY_MS): void {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.#ask().catch((error: unknown) => {
        console.error('Could not check links', error)
      })
    }, delay)
  }

  async #ask(): Promise<void> {
    const status = this.#view.state.facet(linkStatus)
    if (status === null || this.#destroyed) return
    const checkable = [...visibleLinks(this.#view), ...tableLinks(this.#view)]
    const allHrefs = checkable.map((link) => link.href)
    let changed = this.#checkSameFileAnchors(allHrefs)

    const fileHrefs = allHrefs.filter(isLocalTarget)
    const stale = status.stale(fileHrefs)
    if (stale.length > 0) {
      if (await status.refresh(stale)) changed = true
      if (this.#destroyed) return
    }
    if (changed) this.#view.dispatch({ effects: refreshed.of(null) })
    for (const { link, href } of tableLinks(this.#view)) {
      showBroken(link, this.#reasonFor(status, href))
    }
    // A file can appear or vanish while nobody types or scrolls, so local file links on screen are
    // asked about again once their answers go stale. A view with no local file links stays quiet.
    if (fileHrefs.length > 0) this.#schedule(FRESH_MS)
  }
}

const brokenTheme = EditorView.baseTheme({
  '.cm-md-link-broken, .cm-md-link-broken *': {
    // The link's own color sits on spans inside the mark (live preview, the highlighter), so the
    // broken color has to win over theirs.
    color: 'var(--destructive) !important',
    textDecoration: 'underline wavy var(--destructive)',
    textDecorationSkipInk: 'none',
  },
})

/** Broken-link drawing for a view. Its document supplies the status through `linkStatus`. */
export function brokenLinks(): Extension {
  return [
    ViewPlugin.fromClass(BrokenLinks, { decorations: (plugin) => plugin.decorations }),
    brokenTheme,
  ]
}
