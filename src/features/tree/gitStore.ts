import { shallowRef, watch } from 'vue'
import { onDocumentSaved } from '@/documents/store'
import { settledRuntime } from '@/features/settings/store'
import { settings } from '@/lib/settings'
import { getHost, type GitReport } from '@/platform'
import { buildGitIndex, NO_LOOKS, type GitIndex, type GitLook, type GitRowKind } from './gitModel'
import { placeKey, type Place } from './model'
import {
  expandedPlaces,
  isUnder,
  onTreeChanged,
  onTreeReset,
  pathKey,
  workspaceRoots,
} from './store'

/**
 * What git says about the files under each workspace root, kept beside the tree (`git_status` in
 * Rust). A question per root is asked when a root opens or goes, when the window gets the focus
 * back, when mdmate saves, creates, renames, deletes or moves a file, and when Rust says an open
 * folder changed. A folder that opens asks about its own root only, so a repository too deep to be
 * found from the root shows once the folder holding it is open. Questions that arrive close
 * together are one, though triggers that keep coming never hold one back for long. One question
 * per root is out at a time: what asks meanwhile leads to one more question once the answer is in.
 * An answer for a root that was removed, or from before git was turned off, is dropped.
 *
 * With `git.enabled` off the host is not asked at all and nothing is colored. A call that fails is
 * the same as git saying nothing: no row is colored and nothing is shown. `.git/` is not watched,
 * so a commit made in a terminal shows at the next trigger, which is usually the window coming back
 * to the front.
 */

/** How long a burst of triggers waits, in milliseconds, before the question is asked. */
export const GIT_DEBOUNCE_MS = 250
/** The longest a question is held back by triggers that keep coming, in milliseconds. */
export const GIT_MAX_WAIT_MS = 2000

/** The branches in each root's report, by the root's key: repository folder to branch. */
const branches = new Map<string, ReadonlyMap<string, string>>()
/** The roots git has answered about, well or not, since they opened. */
const answered = new Set<string>()
const refreshListeners = new Set<() => void>()

/** Calls `listener` when what git said may have changed. Returns the function that stops it. */
export function onGitRefreshed(listener: () => void): () => void {
  refreshListeners.add(listener)
  return () => {
    refreshListeners.delete(listener)
  }
}

function refreshed(): void {
  for (const listener of refreshListeners) listener()
}

/** Every repository whose branch a root's report named, with that branch. */
export function knownBranches(): ReadonlyMap<string, string> {
  return new Map([...branches.values()].flatMap((root) => [...root]))
}

/** True while the first answer about a folder that holds `path` is still to come. */
export function gitPending(path: string): boolean {
  return workspaceRoots.value.some((root) => !answered.has(pathKey(root)) && isUnder(path, root))
}

/** The index of each root's report, by the root's key. */
const indexes = shallowRef<ReadonlyMap<string, GitIndex>>(new Map())
/** The question out for each root, by the root's key. `again`: asked about once more meanwhile. */
const out = new Map<string, { again: boolean }>()
/** The wait after the newest trigger, and the one that began with the first still unasked. */
let timer: ReturnType<typeof setTimeout> | undefined
let deadline: ReturnType<typeof setTimeout> | undefined
/** What waits to be asked: every root, or else the roots (by key) where a folder opened. */
let everyRoot = false
const openedIn = new Set<string>()

/**
 * The look of a name under a root, or undefined for a name git has nothing to say about. Reads the
 * reactive index of that root, so a row redraws when its root's report changes.
 */
export function gitLook(root: string, path: string, kind: GitRowKind): GitLook | undefined {
  return (indexes.value.get(pathKey(root)) ?? NO_LOOKS).look(path, kind)
}

function setIndex(key: string, index: GitIndex | undefined): void {
  const next = new Map(indexes.value)
  if (index === undefined) next.delete(key)
  else next.set(key, index)
  indexes.value = next
}

/** The repositories of a report that it names a branch for. */
function branchesOf(report: GitReport): ReadonlyMap<string, string> {
  return new Map(
    report.repos.flatMap((repo, at) => {
      const branch = report.branches[at]
      return typeof branch === 'string' ? [[repo, branch] as const] : []
    }),
  )
}

function isOpen(key: string): boolean {
  return workspaceRoots.value.some((open) => pathKey(open) === key)
}

/** The question that follows an answer, for what asked while the first one was out. */
async function askAgain(root: string): Promise<void> {
  await settledRuntime()
  if (!settings.git.enabled || !isOpen(pathKey(root))) return
  await ask(root)
  refreshed()
}

/**
 * Asks for the status of one root and shows the answer. While a question about the root is out, only
 * notes that another is wanted.
 */
async function ask(root: string): Promise<void> {
  const key = pathKey(root)
  const running = out.get(key)
  if (running !== undefined) {
    running.again = true
    return
  }
  const question = { again: false }
  out.set(key, question)
  const folders = [
    ...new Set(
      expandedPlaces.value
        .filter((place) => pathKey(place.root) === key)
        .map((place) => place.path),
    ),
  ]
  let index: GitIndex | undefined
  let named: ReadonlyMap<string, string> = new Map()
  try {
    const host = await getHost()
    const report = await host.gitStatus(root, folders)
    index = buildGitIndex(report, pathKey)
    named = branchesOf(report)
  } catch {
    // Git has nothing to say, or the root went away. Either way the names stay plain, with no note.
    index = undefined
  }
  // Forgotten meanwhile: the root went, or the reports were thrown away.
  if (out.get(key) !== question) return
  out.delete(key)
  if (!isOpen(key)) return
  setIndex(key, index)
  branches.set(key, named)
  const first = !answered.has(key)
  answered.add(key)
  // A folder that just opened is told about at once, not after the slowest of the others.
  if (first) refreshed()
  if (question.again) void askAgain(root)
}

/**
 * Asks now for every root, or only for those `only` names by key. Clears everything when git is
 * off.
 */
async function refreshNow(only: ReadonlySet<string> | null): Promise<void> {
  // The page tells Rust the settings first, so a question never meets the old `git.enabled`.
  await settledRuntime()
  const roots = workspaceRoots.value
  const open = new Set(roots.map(pathKey))
  for (const key of new Set([...answered, ...out.keys()])) {
    if (open.has(key)) continue
    // A root that is gone: its report goes, and an answer still on its way is dropped.
    out.delete(key)
    setIndex(key, undefined)
    branches.delete(key)
    answered.delete(key)
  }
  if (!settings.git.enabled) {
    out.clear()
    if (indexes.value.size > 0) indexes.value = new Map()
    branches.clear()
    answered.clear()
    refreshed()
    return
  }
  await Promise.all(roots.filter((root) => only?.has(pathKey(root)) ?? true).map(ask))
  refreshed()
}

function stopWaiting(): void {
  clearTimeout(timer)
  clearTimeout(deadline)
  timer = undefined
  deadline = undefined
  everyRoot = false
  openedIn.clear()
}

function askWaiting(): void {
  const only = everyRoot ? null : new Set(openedIn)
  stopWaiting()
  void refreshNow(only)
}

/** Starts the wait for a trigger, or starts it over. */
function waitThenAsk(): void {
  clearTimeout(timer)
  timer = setTimeout(askWaiting, GIT_DEBOUNCE_MS)
  deadline ??= setTimeout(askWaiting, GIT_MAX_WAIT_MS)
}

/** Asks for the status of every root soon: bursts of triggers become one question. */
export function requestGitRefresh(): void {
  everyRoot = true
  waitThenAsk()
}

/** Asks soon about the roots in which a folder is open now and was not before. */
function requestForOpened(places: readonly Place[], before: readonly Place[]): void {
  const keyed = (place: Place): string => placeKey(pathKey, place.root, place.path)
  const open = new Set(before.map(keyed))
  const opened = places.filter((place) => !open.has(keyed(place)))
  if (opened.length === 0) return
  for (const place of opened) openedIn.add(pathKey(place.root))
  waitThenAsk()
}

/** Forgets every report and cancels what is waiting. */
function resetGit(): void {
  stopWaiting()
  out.clear()
  indexes.value = new Map()
  branches.clear()
  answered.clear()
}

// The roots opening, restoring and closing; git turned on or off, or pointed somewhere else.
watch(workspaceRoots, requestGitRefresh, { immediate: true })
watch(() => [settings.git.enabled, settings.git.path], requestGitRefresh)
// A folder that opens: the question names the open folders, and Rust looks in those for repositories.
watch(expandedPlaces, requestForOpened)

onTreeChanged(requestGitRefresh)
onTreeReset(resetGit)
onDocumentSaved(requestGitRefresh)
if (typeof window !== 'undefined') window.addEventListener('focus', requestGitRefresh)
