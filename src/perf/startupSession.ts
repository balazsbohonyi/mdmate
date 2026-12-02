/**
 * Launch with several large tabs to restore (ISC-845). Phase 1 builds that session and is killed
 * by the harness once the journal has it; the measured launches are ordinary starts on a copy. The
 * clock stops only when the tab on screen is drawn rendered: not at the window, nor the empty pane
 * a tab shows while it is parsed.
 */
import { journalStats } from '@/documents/session'
import { followerOfTab, openPath } from '@/documents/store'
import { parsedUpTo } from '@/editor/parsed'
import { windowShown } from '@/lib/lifecycle'
import { findPane } from '@/workbench/splitTree'
import { selectTab, workbenchLayout } from '@/workbench/store'
import type { ScenarioContext, ScenarioOutput } from './params'
import { epochNow, framePresented, sleep } from './support'

/** The largest text within the measured size first: it is the one left on screen. */
export const LARGE_SESSION = [
  'realistic-limit.md',
  'realistic-2mb.md',
  'code-heavy-1mb.md',
  'tables-heavy-1mb.md',
  'realistic-1mb.md',
]

const TIMEOUT_MS = 60_000

async function until(done: () => boolean, what: string): Promise<void> {
  const began = performance.now()
  while (!done()) {
    if (performance.now() - began > TIMEOUT_MS) throw new Error(`timed out waiting for ${what}`)
    await sleep(2)
  }
}

/** Opens the tabs, puts every caret at the end and leaves the first file's tab on screen. */
async function build(ctx: ScenarioContext): Promise<ScenarioOutput> {
  const tabs: string[] = []
  for (const name of LARGE_SESSION) tabs.push(await openPath(ctx.fixture(name)))
  for (const tab of tabs) {
    const follower = followerOfTab(tab)
    if (follower === undefined) throw new Error(`no editor for ${tab}`)
    follower.dispatch({ selection: { anchor: follower.state.doc.length } })
  }
  const writesBefore = journalStats.writes
  const [first] = tabs
  if (first !== undefined) selectTab(first)
  await until(() => journalStats.writes > writesBefore, 'the journal to write')
  const host = ctx.host.perf
  if (host === undefined) throw new Error('not a perf build')
  await host.ready(
    JSON.stringify({ scenario: 'startup-large-session', ok: true, samples: {}, values: {} }),
  )
  // The harness ends the app now.
  return new Promise<ScenarioOutput>(() => undefined)
}

async function measure(ctx: ScenarioContext): Promise<ScenarioOutput> {
  await windowShown
  const windowShownMs = epochNow()
  const layout = workbenchLayout.value
  const tab = findPane(layout, layout.activePane)?.activeTab ?? null
  const follower = tab === null ? undefined : followerOfTab(tab)
  if (follower === undefined) throw new Error('the session left no tab on screen')
  await until(() => follower.view !== null, 'the shown tab to be drawn')
  const view = follower.view
  if (view === null || !parsedUpTo(view.state, view.viewport.to))
    throw new Error('the shown tab was drawn before it was parsed')
  await framePresented()
  const readyMs = epochNow()
  return {
    samples: {},
    values: {
      timeOriginMs: performance.timeOrigin,
      rustStartedMs: ctx.config.rustStartedMs,
      windowShownMs,
      readyMs,
      caret: view.state.selection.main.head,
      length: view.state.doc.length,
    },
  }
}

export function startupLargeSession(ctx: ScenarioContext): Promise<ScenarioOutput> {
  return ctx.params.phase === 1 ? build(ctx) : measure(ctx)
}
