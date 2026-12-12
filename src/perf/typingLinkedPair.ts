import { EditorView } from '@codemirror/view'
import type { ScenarioContext, ScenarioOutput } from './params'
import { sleep, waitUntil } from './support'
import { typing, type TypingMode } from './typing'

/** The editors the app draws, left to right. */
function drawnEditors(): EditorView[] {
  const found: EditorView[] = []
  for (const element of document.querySelectorAll<HTMLElement>('.cm-editor')) {
    const view = EditorView.findFromDOM(element)
    if (view !== null) found.push(view)
  }
  return found
}

const isReadingView = (view: EditorView): boolean => view.dom.classList.contains('cm-reading')

/**
 * ISC-1135's cost: typing in a tab that has a linked partner in reading view. It is the `typing-1mb`
 * scenario, unchanged (same document, same caret, same keys, measured the same way), in the app's
 * own panes, after the same Ctrl+click on the view button makes: a second tab of the document in
 * reading view in a pane to the right, linked to the first. Every key is also applied to the
 * partner's page, and when the editing page scrolls to keep the caret in sight, the partner is moved
 * to the same line. The panes, the links and the scroll following are the app's, not a copy.
 *
 * The scenario fails if the partner never drew reading view or the keys did not reach it, because
 * then nothing of the link was measured. `pair=0` is the control: the same keys in the app's pane
 * with no partner; `pair=2` keeps the partner and ends the link at once, and `pair=3` puts the
 * partner on the editing page's line first and then ends the link: with those two, what the second
 * page costs and what the link itself costs can be told apart.
 */
export async function typingLinkedPair(
  ctx: ScenarioContext,
  mode: TypingMode,
): Promise<ScenarioOutput> {
  const perf = ctx.host.perf
  if (perf === undefined) throw new Error('this scenario needs the perf bridge')
  const fixture = ctx.fixture('realistic-1mb.md')
  await perf.grantRoot(fixture.replace(/[/\\][^/\\]*$/, ''))

  // Loaded now, not at the top: the pair is for this scenario only.
  const [docs, links, linked] = await Promise.all([
    import('@/documents/store'),
    import('@/workbench/tabLinks'),
    import('@/workbench/linkedScroll'),
  ])

  const tab = await docs.openPath(fixture)
  const first = docs.followerOfTab(tab)
  if (first === undefined) throw new Error('the fixture did not open')
  const drawn = (): boolean =>
    drawnEditors().some((view) => !isReadingView(view) && view.state.doc.length > 100_000)
  await waitUntil(drawn, 30_000, 'the fixture drawn in a pane')

  const pair = ctx.params.pair !== 0
  if (pair) {
    const partner = links.openOtherView(tab)
    if (partner === undefined) throw new Error('no partner tab was made')
    await waitUntil(
      () => {
        const views = drawnEditors()
        return (
          views.length === 2 &&
          views.some(isReadingView) &&
          views.every((view) => view.state.doc.length === first.state.doc.length)
        )
      },
      30_000,
      'the partner drawn in reading view with the same text',
    )
  }

  const editing = drawnEditors().find((view) => !isReadingView(view))
  if (editing === undefined) throw new Error('the editing page was not drawn')
  const reading = drawnEditors().find(isReadingView)
  if (pair && reading === undefined) {
    throw new Error('the partner never drew reading view; nothing was measured')
  }
  // `pair=2`: the same two panes with the link ended, so the cost of following the scroll shows.
  if (ctx.params.pair === 2) links.unlinkTab(tab)
  // `pair=3`: the partner is put on the editing page's line first, then the link is ended.
  if (ctx.params.pair === 3) {
    linked.alignPartnerOf(tab)
    await sleep(1500)
    links.unlinkTab(tab)
  }
  const lengthBefore = editing.state.doc.length
  const statsBefore = { ...linked.linkStats }
  const out = await typing(ctx, mode, 'realistic-1mb.md', undefined, { view: editing })

  const typed = editing.state.doc.length - lengthBefore
  if (typed <= 0) throw new Error('no key reached the document; nothing was measured')
  // The partner takes the keys after the page has settled, not in the same turn.
  const settled = performance.now() + 3000
  while (
    reading !== undefined &&
    performance.now() < settled &&
    reading.state.doc.length !== editing.state.doc.length
  )
    await sleep(50)
  const partnerChars = reading?.state.doc.length ?? 0
  if (reading !== undefined && partnerChars !== editing.state.doc.length) {
    throw new Error(
      `the keys did not reach the partner; the link was not measured (partner ${String(partnerChars)}, editing ${String(editing.state.doc.length)})`,
    )
  }
  return {
    samples: out.samples,
    values: {
      ...out.values,
      linked: pair ? 1 : 0,
      keysTyped: typed,
      partnerChars,
      scrollsHeard: linked.linkStats.heard - statsBefore.heard,
      scrollsSkipped: linked.linkStats.skipped - statsBefore.skipped,
      movesMade: linked.linkStats.moved - statsBefore.moved,
    },
  }
}
