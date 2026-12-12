/**
 * Math drawing, shared by the inline layer and the block layer: the lazy KaTeX load, the one place a
 * formula is drawn into the page, and the `editor.math` switch every view follows.
 *
 * KaTeX and its stylesheet load with `import()` the first time a formula is on the page, so a note
 * without math never pays for them (the `math-mermaid-lazy` rule in `scripts/check-arch.mjs` holds
 * the entry bundle to that). The fonts the stylesheet names are files in the app, never inlined and
 * never fetched from the network (the CSP has `font-src 'self'`).
 *
 * Other people's files are untrusted, so KaTeX runs with `trust` off (no `\href`, `\url`, no
 * `\includegraphics`), sizes capped, macro expansion capped, and draws with `katex.render`, which
 * builds DOM nodes and sets styles through the CSSOM. No markup string is parsed.
 */
import type katexModule from 'katex'
import { settings } from '@/lib/settings'
import { createViewSwitch } from './viewSwitch'

type Katex = typeof katexModule

let loaded: Katex | null = null
let loading: Promise<Katex> | null = null

/** KaTeX once it has loaded, or null before. A formula drawn while it is null waits for `loadKatex`. */
export function loadedKatex(): Katex | null {
  return loaded
}

/** Loads KaTeX and its stylesheet once. A failed load is tried again by the next formula. */
export function loadKatex(): Promise<Katex> {
  loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([module]) => {
      loaded = module.default
      return loaded
    },
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}

/** What KaTeX is told for every formula. */
const OPTIONS = {
  throwOnError: true,
  // Off is the default; stated so a reader sees it is a decision.
  trust: false,
  // Unicode text in math mode and the like warn in the console by default, which helps nobody here.
  strict: 'ignore',
  output: 'html',
  // In ems: `\rule{500em}{500em}` and a huge `\hspace` stop here.
  maxSize: 30,
  maxExpand: 500,
} as const

/** The reason KaTeX gives for a formula it cannot draw, without its position pointer. */
function reasonOf(error: unknown): string {
  if (error instanceof Error) {
    const raw = (error as { rawMessage?: unknown }).rawMessage
    return typeof raw === 'string' ? raw : error.message
  }
  return 'This formula could not be drawn.'
}

/**
 * Draws `tex` into `host`, replacing what is there. Returns null when it is drawn, else KaTeX's
 * reason (and leaves `host` empty), so the caller shows the source in the error colour.
 */
export function drawFormula(
  katex: Katex,
  host: HTMLElement,
  tex: string,
  display: boolean,
): string | null {
  host.replaceChildren()
  try {
    katex.render(tex, host, { ...OPTIONS, displayMode: display })
    return null
  } catch (error) {
    host.replaceChildren()
    return reasonOf(error)
  }
}

const mathSwitch = createViewSwitch(() => settings.editor.math)

/** Says whether math is drawn, carried by the state so every scan reads one answer. */
export const mathChanged = mathSwitch.changed

/** Whether `state` draws math. False for a state without the layer, which has nothing to draw with. */
export const mathEnabled = mathSwitch.enabled

/** The switch and the tracking that keeps it current. */
export const mathSetting = mathSwitch.extension

/** Gives every view a transaction that carries the setting as it is now. */
export const refreshMath = mathSwitch.refresh
