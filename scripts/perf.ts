#!/usr/bin/env node
/**
 * The perf harness. `pnpm perf <scenario...|all> [--runs 5] [--skip-build] [--fresh-profile]
 * [--set name=value] [--corrupt]`. `--corrupt` is for crash-restore only: it damages the saved
 * session on purpose, to show the comparison can fail. `--with-session` starts each measured launch
 * with a saved session on disk (tabs and about 1 MB of unsaved text) instead of an empty data folder.
 *
 * It builds the release app with the perf driver, launches it once per run, lets the app measure
 * itself on the real WebView2, and writes everything to perf-results/. Windows only for now.
 *
 * A window opens for every run. Leave the mouse and keyboard alone, and keep the window uncovered.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { DEFAULT_PARAMS, SIZES_MB, type PerfParams, type PerfReport } from '../src/perf/params.ts'
import { driveDrag, driveTyping, sleep } from './lib/cdp.ts'
import { isWritten, writeIndexWorkspace } from './lib/indexWorkspace.ts'
import { writeWorkspace } from './lib/workspaceFixture.ts'
import { writeScrollLab } from './lib/scrollLab.ts'
import { REPEATABILITY_RULE, median, repeatability, summarize } from './lib/perfStats.ts'

const ROOT = resolve(import.meta.dirname, '..')
/**
 * The generated 100,000-file workspace. Not under tests/fixtures (the harness opens that folder as
 * a root, so every scan and search of workspace-large would walk it too) and not under the repo (a
 * session that opens the owner's projects folder would index it): the system temp folder.
 */
const BIG_WORKSPACE = join(os.tmpdir(), 'mdmate-perf', 'workspace-100k')
const EXE = join(ROOT, 'src-tauri', 'target', 'release', 'mdmate.exe')
const RESULTS = join(ROOT, 'perf-results')
const PROFILE = join(RESULTS, 'webview2-profile')
const RUN_TIMEOUT_MS = 180_000

interface RunData {
  spawnMs: number
  exitMs: number
  exitCode: number | null
  stragglers: number
  idlePct: number
  report: PerfReport
}

interface Spec {
  /** The ISA claim this scenario supports. */
  claim: string
  /** The scenario name the page runs. */
  page: string
  headlineName: string
  targetMs: number
  /** Real key events from the DevTools port instead of in-page dispatch. */
  trusted?: boolean
  /** Which harness driver plays input into the page. Typing is the default. */
  driver?: 'drag' | 'crash' | 'index'
  /** A pass/fail check run once, not a timing: the page's values and notes are printed as they are. */
  check?: boolean
  /** The page's first phase builds a session, which every measured launch then restores. */
  seeds?: boolean
  /** How long a launch may take. Checks that need a person get longer. */
  timeoutMs?: number
  /** Every number worth printing for one run, headline first. */
  metrics(run: RunData): Record<string, number>
}

const at = (list: readonly number[] | undefined, i: number) => list?.[i] ?? Number.NaN
const q = (report: PerfReport, name: string) => report.samples[name] ?? []
const v = (report: PerfReport, name: string) => report.values[name] ?? Number.NaN

/**
 * The 16 ms budget applies to the main-thread work a key causes (`workMs`). Key to frame adds the
 * idle wait for the frame to start, so it is printed for reference and never judged.
 */
function typingMetrics({ report }: RunData): Record<string, number> {
  const work = summarize(q(report, 'workMs'))
  return {
    'work per key, p95': work.p95,
    'work per key, median': work.p50,
    'work per key, p99': work.p99,
    'work per key, max': work.max,
    'of which update, p95': summarize(q(report, 'updateMs')).p95,
    'of which frame render, p95': summarize(q(report, 'renderMs')).p95,
    'key to frame, p95 (with frame wait)': summarize(q(report, 'latencyMs')).p95,
  }
}

/** The typing numbers, then what shows the index was reading and the bar was drawing while the keys landed. */
function indexingMetrics(run: RunData): Record<string, number> {
  const { report } = run
  return {
    ...typingMetrics(run),
    'first index of the workspace': v(report, 'firstIndexMs'),
    'walks completed while typing': v(report, 'indexesCompleted'),
    'typing window with the index reading (1 = all)': v(report, 'indexShareOfTypingWindow'),
    'files indexed': v(report, 'filesIndexed'),
    'highest percent the bar showed': v(report, 'statusPercentSeenMax'),
  }
}

/** The typing numbers, then what shows the math and the diagrams were on the page while the keys landed. */
function mathTypingMetrics(run: RunData): Record<string, number> {
  const { report } = run
  return {
    ...typingMetrics(run),
    'inline formulas drawn in view': v(report, 'formulasDrawn'),
    'display blocks drawn in view': v(report, 'displayBlocksDrawn'),
    'diagrams drawn in view': v(report, 'diagramsDrawn'),
  }
}

/** The typing numbers, then what shows a folder search was running and drawing while the keys landed. */
function searchMetrics(run: RunData): Record<string, number> {
  const { report } = run
  return {
    ...typingMetrics(run),
    'search of the workspace, median': median(q(report, 'searchMs')),
    'searches completed': v(report, 'searchesCompleted'),
    'typing window with a search running (1 = all)': v(report, 'searchShareOfTypingWindow'),
    'results per search': v(report, 'resultsFound'),
    'files read per search': v(report, 'filesScanned'),
    'files with results per search': v(report, 'filesWithResults'),
    'longest gap between searches': v(report, 'longestGapBetweenSearchesMs'),
    'most result rows drawn at once': v(report, 'resultRowsDrawnMax'),
  }
}

/** The typing numbers, then what shows match marks were drawn while the keys landed. */
function findMetrics(run: RunData): Record<string, number> {
  return { ...typingMetrics(run), 'most match marks drawn at once': v(run.report, 'marksDrawnMax') }
}

/** The typing numbers, then what shows the marks were drawn for a finished count. */
function findLargeMetrics(run: RunData): Record<string, number> {
  return {
    ...typingMetrics(run),
    'matches counted before the keys': v(run.report, 'matches'),
    'drawings of the scrollbar marks': v(run.report, 'tickDrawings'),
  }
}

/** The typing numbers, then what shows the outline was scanning and drawing while the keys landed. */
function outlineMetrics(run: RunData): Record<string, number> {
  const { report } = run
  return {
    ...typingMetrics(run),
    'headings listed': v(report, 'headingsListed'),
    'edits made to the document during the keys': v(report, 'editsDuringKeys'),
    'session journal writes during the keys': v(report, 'journalWritesDuringKeys'),
    'outline scans finished during the keys': v(report, 'outlineScansDuringKeys'),
    'most heading rows drawn at once': v(report, 'headingRowsDrawnMax'),
  }
}

/** The typing numbers, then what shows the partner was there and received the keys. */
function pairMetrics(run: RunData): Record<string, number> {
  const { report } = run
  return {
    ...typingMetrics(run),
    'linked partner present (1 = yes)': v(report, 'linked'),
    'keys that reached the document': v(report, 'keysTyped'),
    'characters in the partner afterwards': v(report, 'partnerChars'),
    'scrolls of the editing page heard by the link': v(report, 'scrollsHeard'),
    'of them left alone, the top line being the same': v(report, 'scrollsSkipped'),
    'moves made of the partner': v(report, 'movesMade'),
  }
}

function openMetrics({ report }: RunData): Record<string, number> {
  const warm = (name: string) => median(q(report, name).slice(1))
  return {
    'warm open, median': warm('totalMs'),
    'cold open (first)': at(q(report, 'totalMs'), 0),
    'warm: Rust open and IPC': warm('openMs'),
    'warm: build document and tab': warm('documentMs'),
    'warm: show': warm('showMs'),
    'warm: paint': warm('paintMs'),
  }
}

/** Open and type scenarios at each size the cutoff question needs. */
function sizedSpecs(): Record<string, Spec> {
  const out: Record<string, Spec> = {}
  for (const mb of SIZES_MB) {
    const size = `${String(mb)}mb`
    out[`open-${size}`] = {
      claim: 'fog: size cutoff',
      page: `open-${size}`,
      headlineName: 'warm open, median',
      targetMs: 100,
      metrics: openMetrics,
    }
    out[`typing-${size}`] = {
      claim: 'fog: size cutoff',
      page: `typing-${size}`,
      headlineName: 'work per key, p95',
      targetMs: 16,
      metrics: typingMetrics,
    }
  }
  return out
}

const SPECS: Record<string, Spec> = {
  startup: {
    claim: 'ISC-4',
    page: 'startup',
    headlineName: 'launch to editable',
    targetMs: 1500,
    metrics({ report, spawnMs }) {
      const t = (name: string) => v(report, name)
      return {
        'launch to editable': t('readyMs') - spawnMs,
        'spawn to Rust main': t('rustStartedMs') - spawnMs,
        'Rust main to page start': t('timeOriginMs') - t('rustStartedMs'),
        'page start to app mounted': t('appMountedMs') - t('timeOriginMs'),
        'app mounted to window shown': t('windowShownMs') - t('appMountedMs'),
        'app mounted to editor': t('editorMountedMs') - t('appMountedMs'),
        'last of those to first frame':
          t('readyMs') - Math.max(t('windowShownMs'), t('editorMountedMs')),
      }
    },
  },
  'startup-large-session': {
    claim: 'ISC-845',
    page: 'startup-large-session',
    headlineName: 'launch to rendered text',
    targetMs: 1500,
    seeds: true,
    metrics({ report, spawnMs }) {
      const t = (name: string) => v(report, name)
      return {
        'launch to rendered text': t('readyMs') - spawnMs,
        'spawn to window shown': t('windowShownMs') - spawnMs,
        'window shown to rendered': t('readyMs') - t('windowShownMs'),
      }
    },
  },
  'open-1mb': {
    claim: 'ISC-5',
    page: 'open-1mb',
    headlineName: 'warm open, median',
    targetMs: 100,
    metrics: openMetrics,
  },
  ...sizedSpecs(),
  'crash-restore': {
    claim: 'ISC-47, ISC-48',
    page: 'crash-restore',
    headlineName: 'restore',
    targetMs: 0,
    check: true,
    driver: 'crash',
    metrics: () => ({}),
  },
  'journal-cost': {
    claim: 'fog: hot-exit journal interval',
    page: 'journal-cost',
    headlineName: '',
    targetMs: 0,
    check: true,
    metrics: () => ({}),
  },
  'decorations-scale': {
    claim: 'ISC-63',
    page: 'decorations-scale',
    headlineName: '',
    targetMs: 0,
    check: true,
    metrics: () => ({}),
  },
  reveal: {
    claim: 'ISC-58',
    page: 'reveal',
    headlineName: 'work per leave, p95',
    targetMs: 16,
    metrics({ report }) {
      const leave = summarize(q(report, 'leaveWorkMs'))
      const enter = summarize(q(report, 'enterWorkMs'))
      return {
        'work per leave, p95': leave.p95,
        'work per leave, median': leave.p50,
        'work per leave, p99': leave.p99,
        'work per leave, max': leave.max,
        'of which update, p95': summarize(q(report, 'leaveUpdateMs')).p95,
        'of which frame render, p95': summarize(q(report, 'leaveRenderMs')).p95,
        'work per enter, p95': enter.p95,
        'work per enter, max': enter.max,
      }
    },
  },
  'scroll-stability': {
    claim: 'ISC-72',
    page: 'scroll-stability',
    headlineName: '',
    targetMs: 0,
    check: true,
    timeoutMs: 10 * 60_000,
    metrics: () => ({}),
  },
  'asset-scope': {
    claim: 'fog: asset protocol scope',
    page: 'asset-scope',
    headlineName: '',
    targetMs: 0,
    check: true,
    metrics: () => ({}),
  },
  lab: {
    claim: 'fog: text drag, drop units, snap layouts',
    page: 'lab',
    headlineName: '',
    targetMs: 0,
    check: true,
    timeoutMs: 20 * 60_000,
    metrics: () => ({}),
  },
  'drag-auto': {
    claim: 'P5-T7 spike: drag-to-move with trusted input',
    page: 'drag-auto',
    headlineName: '',
    targetMs: 0,
    check: true,
    trusted: true,
    driver: 'drag',
    timeoutMs: 4 * 60_000,
    metrics: () => ({}),
  },
  'lab-drag': {
    claim: 'P5-T7 spike: drag-to-move by hand',
    page: 'lab-drag',
    headlineName: '',
    targetMs: 0,
    check: true,
    timeoutMs: 20 * 60_000,
    metrics: () => ({}),
  },
  'typing-10mb': {
    claim: 'fog: size cutoff',
    page: 'typing-10mb',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: typingMetrics,
  },
  'tab-switch': {
    claim: 'ISC-6',
    page: 'tab-switch',
    headlineName: 'switch, p95',
    targetMs: 50,
    metrics({ report }) {
      const total = summarize(q(report, 'totalMs'))
      return {
        'switch, p95': total.p95,
        'switch, median': total.p50,
        'switch, max': total.max,
        'switch, median, plain': summarize(q(report, 'plainMs')).p50,
        'switch, median, with a change made elsewhere': summarize(q(report, 'pendingMs')).p50,
        'synchronous part, median': summarize(q(report, 'syncMs')).p50,
      }
    },
  },
  'typing-1mb': {
    claim: 'ISC-7',
    page: 'typing-1mb',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: typingMetrics,
  },
  'typing-during-scan': {
    claim: 'ISC-129',
    page: 'typing-during-scan',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics(run) {
      const { report } = run
      return {
        ...typingMetrics(run),
        'scan of the workspace, median': median(q(report, 'scanMs')),
        'scans completed': v(report, 'scansCompleted'),
        'typing window with a scan running (1 = all)': v(report, 'scanShareOfTypingWindow'),
        'files read per scan': v(report, 'filesScanned'),
        'links found per scan': v(report, 'linksFound'),
        'longest gap between scans': v(report, 'longestGapBetweenScansMs'),
      }
    },
  },
  'typing-during-indexing': {
    claim: 'ISC-292',
    page: 'typing-during-indexing',
    headlineName: 'work per key, p95',
    targetMs: 16,
    // A first index of 100,000 files plus the reconciles after it: the run waits for the last one.
    timeoutMs: 240_000,
    metrics: indexingMetrics,
  },
  'typing-during-indexing-trusted': {
    claim: 'ISC-292',
    page: 'typing-during-indexing-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    timeoutMs: 240_000,
    metrics: indexingMetrics,
  },
  'quick-open-query': {
    claim: 'ISC-291',
    page: 'quick-open-query',
    headlineName: 'ask, p95',
    targetMs: 50,
    timeoutMs: 240_000,
    metrics({ report }) {
      const ask = summarize(q(report, 'askMs'))
      return {
        'ask, p95': ask.p95,
        'ask, median': ask.p50,
        'ask, p99': ask.p99,
        'ask, max': ask.max,
        'files indexed': v(report, 'filesIndexed'),
        'queries timed': v(report, 'queriesTimed'),
      }
    },
  },
  'index-times': {
    claim: 'ISC-284',
    page: 'index-times',
    headlineName: 'first index',
    targetMs: 0,
    check: true,
    driver: 'index',
    timeoutMs: 240_000,
    metrics: () => ({}),
  },
  'typing-during-search': {
    claim: 'ISC-138',
    page: 'typing-during-search',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: searchMetrics,
  },
  'typing-during-search-trusted': {
    claim: 'ISC-138',
    page: 'typing-during-search-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    metrics: searchMetrics,
  },
  'typing-find-open': {
    claim: 'ISC-260',
    page: 'typing-find-open',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: findMetrics,
  },
  'typing-find-open-trusted': {
    claim: 'ISC-260',
    page: 'typing-find-open-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    metrics: findMetrics,
  },
  'typing-find-3mb': {
    claim: 'ISC-908',
    page: 'typing-find-3mb',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: findLargeMetrics,
  },
  'find-count': {
    claim: 'ISC-898',
    page: 'find-count',
    headlineName: 'longest slice',
    targetMs: 0,
    check: true,
    timeoutMs: 120_000,
    metrics: () => ({}),
  },
  'typing-status': {
    claim: 'ISC-774',
    page: 'typing-status',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: typingMetrics,
  },
  'typing-status-trusted': {
    claim: 'ISC-774',
    page: 'typing-status-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    metrics: typingMetrics,
  },
  'typing-linked-pair': {
    claim: 'ISC-1135',
    page: 'typing-linked-pair',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: pairMetrics,
  },
  'typing-linked-pair-trusted': {
    claim: 'ISC-1135',
    page: 'typing-linked-pair-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    metrics: pairMetrics,
  },
  'typing-outline-open': {
    claim: 'ISC-144',
    page: 'typing-outline-open',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: outlineMetrics,
  },
  'typing-outline-open-trusted': {
    claim: 'ISC-144',
    page: 'typing-outline-open-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    metrics: outlineMetrics,
  },
  'typing-math-mermaid': {
    claim: 'ISC-1008',
    page: 'typing-math-mermaid',
    headlineName: 'work per key, p95',
    targetMs: 16,
    metrics: mathTypingMetrics,
  },
  'typing-math-mermaid-trusted': {
    claim: 'ISC-1008',
    page: 'typing-math-mermaid-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    metrics: mathTypingMetrics,
  },
  'scroll-stability-math-mermaid': {
    claim: 'ISC-1009',
    page: 'scroll-stability-math-mermaid',
    headlineName: '',
    targetMs: 0,
    check: true,
    timeoutMs: 10 * 60_000,
    metrics: () => ({}),
  },
  'first-diagram': {
    claim: 'ISC-1010',
    page: 'first-diagram',
    headlineName: 'first diagram, engines loaded',
    targetMs: 150,
    metrics({ report }) {
      const t = (name: string) => v(report, name)
      return {
        'first diagram, engines loaded': t('firstDrawMs'),
        'engines load (Pele and DOMPurify)': t('enginesMs'),
        'cold: load plus first diagram': t('coldMs'),
        'first diagram to frame': t('firstDrawToFrameMs'),
        'the same diagram again': t('warmDrawMs'),
        'slowest first draw of the other types': t('slowestTypeMs'),
      }
    },
  },
  'typing-1mb-trusted': {
    claim: 'ISC-7',
    page: 'typing-1mb-trusted',
    headlineName: 'work per key, p95',
    targetMs: 16,
    trusted: true,
    metrics: typingMetrics,
  },
}

function fail(message: string): never {
  console.error(`perf: ${message}`)
  process.exit(1)
}

function parseArgs(argv: string[]) {
  const names: string[] = []
  // `bigWorkspace` is a path the harness fills in itself; every other knob is a number.
  const set: Partial<Record<Exclude<keyof PerfParams, 'bigWorkspace'>, number>> = {}
  let runs = 5
  // Launches that are measured but not counted. The first attempt used one, and the first
  // counted run of tab-switch and startup still came out slower than the rest, so it is two.
  let warmups = 2
  let skipBuild = false
  let freshProfile = false
  let corrupt = false
  let withSession = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--runs') runs = Number(argv[++i])
    else if (arg === '--warmups') warmups = Number(argv[++i])
    else if (arg === '--skip-build') skipBuild = true
    else if (arg === '--fresh-profile') freshProfile = true
    else if (arg === '--corrupt') corrupt = true
    else if (arg === '--with-session') withSession = true
    else if (arg === '--set') {
      const [key, value] = (argv[++i] ?? '').split('=')
      if (!key || !(key in DEFAULT_PARAMS) || Number.isNaN(Number(value)))
        fail(`bad --set ${key ?? ''}`)
      set[key as Exclude<keyof PerfParams, 'bigWorkspace'>] = Number(value)
    } else if (arg.startsWith('--')) fail(`unknown option ${arg}`)
    else names.push(arg)
  }
  if (!Number.isInteger(runs) || runs < 1) fail('--runs needs a whole number of 1 or more')
  if (!Number.isInteger(warmups) || warmups < 0) fail('--warmups needs a whole number of 0 or more')
  // `all` is the five scenarios behind ISC-4 to ISC-7. The 10 MB ones are for the size-cutoff
  // question and are named on purpose.
  const chosen = names.includes('all')
    ? Object.keys(SPECS).filter((key) => !SPECS[key]?.claim.startsWith('fog'))
    : names
  if (chosen.length === 0 || chosen.some((name) => !(name in SPECS))) {
    fail(`name a scenario: ${Object.keys(SPECS).join(', ')}, or all`)
  }
  return {
    chosen,
    runs,
    warmups,
    skipBuild,
    freshProfile,
    corrupt,
    withSession,
    params: { ...DEFAULT_PARAMS, ...set },
  }
}

function build(): void {
  console.log('perf: building the release app with the perf driver (the first build is slow)...')
  // A constant command line; the shell is there because pnpm is a .cmd file on Windows. The asset
  // protocol is on in the real config since Phase 4 (images next to a document), so the lab needs
  // no config of its own.
  const status = spawnSync('pnpm tauri build --features perf --no-bundle', {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, VITE_MDMATE_PERF: '1' },
  }).status
  if (status !== 0) fail('the release build failed')
}

function git(...args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

function webview2Version(): string {
  try {
    const key = String.raw`HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`
    const out = execFileSync('reg', ['query', key, '/v', 'pv'], { encoding: 'utf8' })
    return /pv\s+REG_SZ\s+(\S+)/.exec(out)?.[1] ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

/** The smallest step `Date.now()` takes. Launch timings compare it with the app's own clock. */
function clockResolutionMs(): number {
  let smallest = Number.POSITIVE_INFINITY
  const end = Date.now() + 200
  let last = Date.now()
  while (Date.now() < end) {
    const now = Date.now()
    if (now > last) smallest = Math.min(smallest, now - last)
    last = now
  }
  return smallest
}

function system() {
  const cpus = os.cpus()
  return {
    label: 'Windows',
    os: `${os.version()} (${os.release()})`,
    cpu: cpus[0]?.model.trim() ?? 'unknown',
    logicalCores: cpus.length,
    ramGb: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
    freeRamGbAtStart: Math.round((os.freemem() / 2 ** 30) * 10) / 10,
    webview2: webview2Version(),
    node: process.version,
    commit: git('rev-parse', '--short', 'HEAD'),
    uncommittedChanges: git('status', '--porcelain') !== '',
    exeBuiltAt: statSync(EXE).mtime.toISOString(),
    clockResolutionMs: clockResolutionMs(),
  }
}

async function cpuIdlePercent(windowMs = 1000): Promise<number> {
  const read = () =>
    os.cpus().reduce(
      (sum, cpu) => {
        const total =
          cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq
        return { idle: sum.idle + cpu.times.idle, total: sum.total + total }
      },
      { idle: 0, total: 0 },
    )
  const a = read()
  await sleep(windowMs)
  const b = read()
  return (100 * (b.idle - a.idle)) / Math.max(1, b.total - a.total)
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => {
        if (address && typeof address === 'object') resolvePort(address.port)
        else reject(new Error('no port'))
      })
    })
  })
}

/** WebView2 helper processes that outlived the app and still use this harness's profile. */
function killStragglers(): number {
  const script =
    'Get-CimInstance Win32_Process -Filter "Name=\'msedgewebview2.exe\'" | ' +
    "Where-Object { $_.CommandLine -like ('*' + $env:PERF_PROFILE + '*') } | " +
    'ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }'
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
      encoding: 'utf8',
      env: { ...process.env, PERF_PROFILE: PROFILE },
    })
    return out.split(/\s+/).filter(Boolean).length
  } catch (error) {
    // Windows cannot start PowerShell when it is out of memory or handles. That must not throw
    // away a run that already has its result, so note it and carry on.
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error)
    console.log(`note: could not check for leftover WebView2 processes (${reason ?? 'unknown'})`)
    return 0
  }
}

interface LaunchOptions {
  /**
   * The app's data folder. By default every launch gets an empty one of its own, so a run neither
   * reads nor leaves a session in the real one. Pass a folder to share it between launches.
   */
  dataDir?: string
  /** A data folder to copy in before launching, so every run starts from the same saved session. */
  seedDir?: string | undefined
  /** Wait for the page's `ready` report, then kill the app the hard way instead of waiting for it to quit. */
  killOnReady?: boolean
}

async function launch(
  spec: Spec,
  params: PerfParams,
  label: string,
  options: LaunchOptions = {},
): Promise<RunData> {
  let dataDir = options.dataDir
  if (dataDir === undefined) {
    dataDir = join(RESULTS, 'tmp', `data-${spec.page}-${label}`)
    rmSync(dataDir, { recursive: true, force: true })
  }
  mkdirSync(dataDir, { recursive: true })
  if (options.seedDir !== undefined) cpSync(options.seedDir, dataDir, { recursive: true })
  const outFile = join(RESULTS, 'tmp', `${spec.page}-${label}.json`)
  mkdirSync(join(RESULTS, 'tmp'), { recursive: true })
  rmSync(outFile, { force: true })

  const port = spec.trusted ? await freePort() : 0
  // Without the first flag Chromium pauses painting for a covered window, which would flatter
  // the paint numbers. The second opens the DevTools port, for the trusted-typing scenario only.
  const browserArgs = ['--disable-features=CalculateNativeWinOcclusion']
  if (port) browserArgs.push(`--remote-debugging-port=${String(port)}`)

  const idlePct = await cpuIdlePercent()
  const spawnMs = Date.now()
  const child = spawn(EXE, [], {
    stdio: 'ignore',
    env: {
      ...process.env,
      MDMATE_PERF_SCENARIO: spec.page,
      MDMATE_PERF_OUT: outFile,
      MDMATE_PERF_FIXTURES: join(ROOT, 'tests', 'fixtures'),
      MDMATE_PERF_PARAMS: JSON.stringify({ ...params, bigWorkspace: BIG_WORKSPACE }),
      MDMATE_DATA_DIR: dataDir,
      WEBVIEW2_USER_DATA_FOLDER: PROFILE,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: browserArgs.join(' '),
    },
  })
  const exited = new Promise<number | null>((done) => child.once('exit', (code) => done(code)))
  const timer = setTimeout(() => child.kill(), spec.timeoutMs ?? RUN_TIMEOUT_MS)

  let driverError: Error | undefined
  if (port) {
    const driving =
      spec.driver === 'drag'
        ? driveDrag(port)
        : driveTyping(port, {
            total: params.warmupKeys + params.keys,
            intervalMs: params.keyIntervalMs,
          })
    driving.catch((error: unknown) => {
      driverError = error instanceof Error ? error : new Error(String(error))
      child.kill()
    })
  }

  if (options.killOnReady) {
    // The page writes its result and then waits. Killing the process is a crash: no close event,
    // no flush, nothing but what the app had already put on disk.
    const deadline = Date.now() + (spec.timeoutMs ?? RUN_TIMEOUT_MS)
    while (!existsSync(outFile) && Date.now() < deadline) await sleep(25)
    await sleep(100)
    child.kill()
  }
  const exitCode = await exited
  clearTimeout(timer)
  const exitMs = Date.now()
  await sleep(500)
  const stragglers = killStragglers()

  if (driverError) fail(`could not drive the app: ${driverError.message}`)
  if (!existsSync(outFile)) fail(`the app left no result (exit code ${String(exitCode)})`)
  const report = JSON.parse(readFileSync(outFile, 'utf8')) as PerfReport
  if (!report.ok) fail(`the page reported a failure: ${report.error ?? 'unknown'}`)
  return { spawnMs, exitMs, exitCode, stragglers, idlePct, report }
}

/** The largest file the speed gates are measured with (ISA Constraints), in bytes. */
const LIMIT_BYTES = 3 * 1024 * 1024

/** The largest Markdown text within the measured size, cut from the 3 MB fixture at a line end. */
function writeLimitFixture(): void {
  const folder = join(ROOT, 'tests', 'fixtures', 'generated')
  const bytes = readFileSync(join(folder, 'realistic-3mb.md'))
  const end = bytes.lastIndexOf(0x0a, LIMIT_BYTES - 1)
  writeFileSync(join(folder, 'realistic-limit.md'), bytes.subarray(0, end + 1))
}

/** Two folders of small PNGs for the asset-scope check, one with a space and an accent in a name. */
function prepareAssetLab(): void {
  const png = join(ROOT, 'src-tauri', 'icons', '32x32.png')
  const lab = join(RESULTS, 'asset-lab')
  rmSync(lab, { recursive: true, force: true })
  for (const dir of ['a', join('a', 'nested'), 'b']) mkdirSync(join(lab, dir), { recursive: true })
  for (const file of [
    join('a', 'plain.png'),
    join('a', 'with space é.png'),
    join('a', 'nested', 'deep.png'),
    join('b', 'plain.png'),
  ]) {
    copyFileSync(png, join(lab, file))
  }
}

/** Runs a pass/fail scenario once and prints what the page found. */
async function runCheck(name: string, params: PerfParams, info: ReturnType<typeof system>) {
  const spec = SPECS[name]
  if (!spec) fail(`unknown scenario ${name}`)
  console.log(`
== ${name} (${spec.claim}) ==`)
  if (name === 'asset-scope') prepareAssetLab()
  if (name === 'scroll-stability') writeScrollLab(join(RESULTS, 'scroll-lab'))
  if (name === 'lab') {
    console.log('A window opens. Follow the three steps in it, then press "Finish and save".')
  }
  if (name === 'lab-drag') {
    console.log('A window opens. Answer the numbered steps in order, then press "Finish and save".')
  }
  if (name === 'drag-auto') {
    console.log('A window opens and the harness drags in it by itself. Do not touch the mouse.')
  }
  const run = await launch(spec, params, 'check')
  for (const [key, value] of Object.entries(run.report.values))
    console.log(`  ${key}: ${String(value)}`)
  // A scenario that judges itself sets this; the run then ends non-zero, after the numbers show.
  if (run.report.values.checkFailed === 1) {
    console.log(`RESULT: ${name} FAILED its check`)
    process.exitCode = 1
  }
  if (run.report.notes) console.log(JSON.stringify(run.report.notes, null, 2))
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const file = join(RESULTS, `${name}-${stamp}.json`)
  writeFileSync(
    file,
    JSON.stringify(
      { label: 'Windows', scenario: name, claim: spec.claim, system: info, run },
      null,
      2,
    ),
  )
  console.log(`wrote ${file}`)
}

/**
 * Times the index on the 100,000-file workspace: once with no cache (a first index) and once with
 * the cache the first run wrote (the start-up reconcile). Printed and saved, never gated.
 */
async function runIndexTimes(params: PerfParams, info: ReturnType<typeof system>): Promise<void> {
  const spec = SPECS['index-times']
  if (!spec) fail('index-times is missing from the specs')
  console.log(`
== index-times (${spec.claim}) ==`)
  const dataDir = join(RESULTS, 'tmp', 'data-index-times')
  rmSync(dataDir, { recursive: true, force: true })

  console.log('phase 1: index the workspace with no cache...')
  const first = await launch(spec, { ...params, phase: 1 }, 'phase-1', { dataDir })
  console.log(
    `  first index: ${fmt(v(first.report, 'firstIndexMs'))} ms for ${String(v(first.report, 'filesIndexed'))} files`,
  )
  if (!existsSync(dataDir) || readdirSync(join(dataDir, 'index')).length === 0) {
    fail('the first run left no cache file in the data folder')
  }

  console.log('phase 2: start again with the cache...')
  const second = await launch(spec, { ...params, phase: 2 }, 'phase-2', { dataDir })
  console.log(
    `  the cache answered after ${fmt(v(second.report, 'cacheAnswerMs'))} ms; the reconcile against the disk ended after ${fmt(v(second.report, 'reconcileMs'))} ms`,
  )
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const file = join(RESULTS, `index-times-${stamp}.json`)
  writeFileSync(
    file,
    JSON.stringify(
      { label: 'Windows', scenario: 'index-times', system: info, first, second },
      null,
      2,
    ),
  )
  console.log(`wrote ${file}`)
}

interface CrashState {
  layout: string
  tabs: Record<string, unknown>[]
}

/**
 * Builds a session in a real app, kills the app where it stands, starts it again the normal way
 * and compares what came back with what was there. `corrupt` changes one letter of the saved
 * session in between, which the comparison must then catch: that is the proof it can fail.
 */
async function runCrashRestore(
  params: PerfParams,
  info: ReturnType<typeof system>,
  corrupt: boolean,
): Promise<void> {
  const spec = SPECS['crash-restore']
  if (!spec) fail('crash-restore is missing from the specs')
  console.log(
    `\n== crash-restore (${spec.claim})${corrupt ? ', with one letter corrupted' : ''} ==`,
  )
  const dataDir = join(RESULTS, 'tmp', 'data-crash-restore')
  rmSync(dataDir, { recursive: true, force: true })

  console.log('phase 1: edit in three files, wait for the journal, kill the app...')
  const first = await launch(spec, { ...params, phase: 1 }, 'phase-1', {
    dataDir,
    killOnReady: true,
  })
  const sessionFile = join(dataDir, 'session.json')
  if (!existsSync(sessionFile)) fail('the first run left no session.json')
  console.log(
    `  journal wrote ${fmt(v(first.report, 'journalLagMs'))} ms after the last edit (interval ${String(v(first.report, 'intervalMs'))} ms); snapshot ${String(v(first.report, 'snapshotBytes'))} bytes, built in ${fmt(v(first.report, 'buildMs'))} ms, written in ${fmt(v(first.report, 'writeMs'))} ms`,
  )

  if (corrupt) {
    const text = readFileSync(sessionFile, 'utf8')
    if (!text.includes('CRASH-MID')) fail('the marker to corrupt is not in the session file')
    writeFileSync(sessionFile, text.replace('CRASH-MID', 'CRASH-MIX'))
  }

  console.log('phase 2: start again the normal way and compare...')
  const second = await launch(spec, { ...params, phase: 2 }, 'phase-2', { dataDir })

  const before = (first.report.notes as { state: CrashState }).state
  const after = (second.report.notes as { state: CrashState }).state
  const problems: string[] = []
  if (before.layout !== after.layout) problems.push('the layout differs')
  if (before.tabs.length !== after.tabs.length) {
    problems.push(`${String(before.tabs.length)} tabs before, ${String(after.tabs.length)} after`)
  }
  before.tabs.forEach((tab, i) => {
    const other = after.tabs[i] ?? {}
    for (const key of Object.keys(tab)) {
      if (tab[key] !== other[key]) {
        problems.push(
          `tab ${String(tab.path)}: ${key} was ${String(tab[key])}, now ${String(other[key])}`,
        )
      }
    }
  })
  const notices = (second.report.notes as { notices?: string[] }).notices ?? []
  if (notices.length > 0) problems.push(`the restore reported: ${notices.join(' | ')}`)

  console.log(
    `  restored ${String(v(second.report, 'restoredTabs'))} tabs and ${String(v(second.report, 'restoredBuffers'))} unsaved buffers in ${fmt(v(second.report, 'restoreMs'))} ms`,
  )
  for (const line of problems) console.log(`  DIFFERENCE: ${line}`)
  const identical = problems.length === 0
  console.log(
    corrupt
      ? identical
        ? 'RESULT: the corrupted session came back looking identical, so this check cannot fail'
        : 'RESULT: the corruption was caught, so this check can fail'
      : identical
        ? 'RESULT: everything came back exactly as it was'
        : 'RESULT: the restored session differs from the one that was killed',
  )

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const file = join(RESULTS, `crash-restore${corrupt ? '-corrupt' : ''}-${stamp}.json`)
  writeFileSync(
    file,
    JSON.stringify(
      {
        label: 'Windows',
        scenario: 'crash-restore',
        corrupt,
        identical,
        problems,
        system: info,
        first,
        second,
      },
      null,
      2,
    ),
  )
  console.log(`wrote ${file}`)
  if (corrupt === identical) process.exitCode = 1
}

const fmt = (n: number) => (Number.isFinite(n) ? n.toFixed(n < 10 ? 2 : 1) : 'n/a')

async function measure(
  name: string,
  runs: number,
  warmups: number,
  params: PerfParams,
  info: ReturnType<typeof system>,
  withSession: boolean,
) {
  const spec = SPECS[name]
  if (!spec) fail(`unknown scenario ${name}`)
  let seedDir: string | undefined
  if (withSession) {
    // A session like a real one: the crash-restore scenario's tabs and unsaved buffers, ~1 MB of text.
    seedDir = join(RESULTS, 'tmp', 'seed-session')
    rmSync(seedDir, { recursive: true, force: true })
    const crash = SPECS['crash-restore']
    if (!crash) fail('crash-restore is missing from the specs')
    console.log('building a realistic saved session for the launches below...')
    await launch(crash, { ...params, phase: 1 }, 'seed', { dataDir: seedDir, killOnReady: true })
  }
  if (spec.seeds) {
    writeLimitFixture()
    seedDir = join(RESULTS, 'tmp', `seed-${spec.page}`)
    rmSync(seedDir, { recursive: true, force: true })
    console.log('building the session the launches below restore...')
    await launch(spec, { ...params, phase: 1 }, 'seed', { dataDir: seedDir, killOnReady: true })
  }
  const baseline = params.preview === 0
  console.log(`\n== ${name} (${spec.claim})${baseline ? ', live preview OFF (baseline)' : ''} ==`)

  const profileExisted = existsSync(PROFILE)
  const warmup: RunData[] = []
  for (let w = 1; w <= warmups; w++) {
    console.log(`warm-up launch ${String(w)}/${String(warmups)}, not counted...`)
    warmup.push(await launch(spec, params, `warmup-${String(w)}`, { seedDir }))
  }

  const all: RunData[] = []
  for (let i = 1; i <= runs; i++) {
    process.stdout.write(`run ${String(i)}/${String(runs)}... `)
    const run = await launch(spec, params, `run-${String(i)}`, { seedDir })
    all.push(run)
    const headline = spec.metrics(run)[spec.headlineName] ?? Number.NaN
    console.log(`${fmt(headline)} ms (CPU ${run.idlePct.toFixed(0)}% idle before launch)`)
  }

  const perRun = all.map((run) => spec.metrics(run))
  const names = Object.keys(perRun[0] ?? {})
  const table = names.map((metric) => {
    const values = perRun.map((run) => run[metric] ?? Number.NaN)
    return { metric, ...repeatability(values), values }
  })

  const headline = table.find((row) => row.metric === spec.headlineName)
  console.log(`\n${'metric (ms)'.padEnd(30)} median     min     max   spread`)
  for (const row of table) {
    const mark = row.metric === spec.headlineName ? '*' : ' '
    console.log(
      `${mark}${row.metric.padEnd(29)} ${fmt(row.median).padStart(6)} ${fmt(row.min).padStart(7)} ${fmt(row.max).padStart(7)} ${row.worstDeviationPct.toFixed(0).padStart(5)}%`,
    )
  }
  const within = (headline?.median ?? Number.POSITIVE_INFINITY) <= spec.targetMs
  console.log(
    `\n[Windows${baseline ? ', live preview OFF (baseline)' : ''}] ${spec.headlineName}: ${fmt(headline?.median ?? Number.NaN)} ms against a target of ${String(spec.targetMs)} ms -> ${within ? 'within target' : 'OVER target'}`,
  )
  console.log(
    `repeatable across ${String(runs)} runs (every run within ${String(REPEATABILITY_RULE.percent)}% or ${String(REPEATABILITY_RULE.floorMs)} ms of the median): ${headline?.repeatable ? 'yes' : 'NO'}`,
  )
  const idleLow = all.filter((run) => run.idlePct < 85).length
  if (idleLow > 0)
    console.log(`warning: the CPU was under 85% idle before ${String(idleLow)} run(s)`)
  const leftovers = [...warmup, ...all].reduce((sum, run) => sum + run.stragglers, 0)
  if (leftovers > 0)
    console.log(`note: ${String(leftovers)} WebView2 process(es) outlived the app and were stopped`)

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const file = join(RESULTS, `${name}${baseline ? '-nopreview' : ''}-${stamp}.json`)
  writeFileSync(
    file,
    JSON.stringify(
      {
        label: 'Windows',
        preview: !baseline,
        scenario: name,
        claim: spec.claim,
        headline: {
          name: spec.headlineName,
          targetMs: spec.targetMs,
          withinTarget: within,
          ...headline,
        },
        repeatabilityRule: REPEATABILITY_RULE,
        metrics: table,
        params,
        profileExistedBeforeWarmup: profileExisted,
        system: info,
        warmups: warmup,
        runs: all,
      },
      null,
      2,
    ),
  )
  console.log(`wrote ${file}`)
}

async function main(): Promise<void> {
  if (process.platform !== 'win32') fail('pnpm perf runs on Windows only for now')
  const { chosen, runs, warmups, skipBuild, freshProfile, corrupt, withSession, params } =
    parseArgs(process.argv.slice(2))

  const generated = join(ROOT, 'tests', 'fixtures', 'generated')
  if (
    !existsSync(join(generated, 'realistic-1mb.md')) ||
    !existsSync(join(generated, 'math-mermaid-perf.md'))
  ) {
    console.log('perf: generating fixtures...')
    spawnSync(process.execPath, [join(ROOT, 'scripts', 'fixtures.mjs')], { stdio: 'inherit' })
  }
  const workspace = join(ROOT, 'tests', 'fixtures', 'generated', 'workspace-large')
  if (
    (chosen.includes('typing-during-scan') ||
      chosen.includes('typing-during-search') ||
      chosen.includes('typing-during-search-trusted')) &&
    !existsSync(join(workspace, 'target.md'))
  ) {
    console.log('perf: generating the large workspace...')
    writeWorkspace(workspace)
  }
  const indexRuns = [
    'typing-during-indexing',
    'typing-during-indexing-trusted',
    'index-times',
    'quick-open-query',
  ]
  const bigWorkspace = BIG_WORKSPACE
  if (chosen.some((name) => indexRuns.includes(name)) && !isWritten(bigWorkspace)) {
    console.log('perf: generating the 100,000-file workspace (a few minutes the first time)...')
    writeIndexWorkspace(bigWorkspace)
  }
  if (chosen.includes('typing-find-3mb')) writeLimitFixture()
  if (!skipBuild) build()
  if (!existsSync(EXE)) fail(`${EXE} is missing; run without --skip-build`)

  mkdirSync(RESULTS, { recursive: true })
  if (freshProfile) rmSync(PROFILE, { recursive: true, force: true })
  console.log(
    'perf: a window opens for each run. Leave the mouse and keyboard alone and keep it uncovered.',
  )
  const info = system()
  console.log(
    `perf: ${info.label}, ${info.cpu}, ${String(info.ramGb)} GB RAM (${String(info.freeRamGbAtStart)} GB free), WebView2 ${info.webview2}, commit ${info.commit}${info.uncommittedChanges ? ' (uncommitted changes)' : ''}`,
  )
  if (info.clockResolutionMs > 2) {
    console.log(
      `warning: the system clock only ticks every ${info.clockResolutionMs.toFixed(1)} ms; launch timings are coarse`,
    )
  }

  for (const name of chosen) {
    if (SPECS[name]?.driver === 'crash') await runCrashRestore(params, info, corrupt)
    else if (SPECS[name]?.driver === 'index') await runIndexTimes(params, info)
    else if (SPECS[name]?.check) await runCheck(name, params, info)
    else await measure(name, runs, warmups, params, info, withSession)
  }
}

await main()
