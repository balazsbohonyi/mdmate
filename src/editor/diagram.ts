/**
 * Where a diagram is drawn into the page: Pele renders the Mermaid text, DOMPurify cleans the SVG,
 * and the result goes in as nodes, never as a markup string. Both packages load with `import()` the
 * first time a diagram is on the page, so a note without one never pays for them (the
 * `math-mermaid-lazy` rule in `scripts/check-arch.mjs` holds the entry bundle to that).
 *
 * Other people's files are untrusted. Pele escapes the text of a diagram and drops unsafe links and
 * styles; its output is cleaned again here so a script or an event attribute that got through
 * could not reach the page. Links and images inside a diagram are turned off: a click in the
 * editor must never take the webview somewhere else.
 */
import type DOMPurifyModule from 'dompurify'
import type * as PeleModule from 'pele/lazy'
import { BUILT_IN_CODE_FAMILY } from './documentFonts'

/**
 * The fonts a drawing is made with, as custom properties for the element that holds it: the diagram font
 * (`editor.diagramFont`, the code font unless the owner picked another) and the document's code font, which
 * only the editor's files name (ISC-392), so that the preview panel draws with the same ones as the page.
 */
export const DIAGRAM_FONT_VARIABLES: Readonly<Record<string, string>> = {
  '--pele-font': `var(--doc-diagram-font, ${BUILT_IN_CODE_FAMILY})`,
  '--pele-font-mono': `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
}

type Purifier = typeof DOMPurifyModule
type Pele = typeof PeleModule
type Mounted = PeleModule.Mounted

/** What a diagram came to: drawn, a type Pele has no drawing for, or text it could not read. */
export type DiagramOutcome =
  | { readonly state: 'drawn'; readonly mounted: Mounted }
  | { readonly state: 'unsupported' }
  | { readonly state: 'error'; readonly message: string }

interface Engines {
  readonly pele: Pele
  readonly purify: Purifier
}

let engines: Engines | null = null
let loading: Promise<Engines> | null = null

/** Loads Pele and DOMPurify once. A failed load is tried again by the next diagram. */
export function loadEngines(): Promise<Engines> {
  loading ??= Promise.all([import('pele/lazy'), import('dompurify')]).then(
    ([pele, purify]) => {
      engines = { pele, purify: purify.default }
      return engines
    },
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}

/** The SVG Pele returns, parsed as SVG and cleaned, as nodes of this page. Needs `loadEngines`. */
export function sanitizeSvg(svg: string): Node {
  if (engines === null) throw new Error('The diagram renderer is not loaded.')
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = parsed.documentElement
  if (root.nodeName === 'parsererror' || parsed.querySelector('parsererror') !== null) {
    return document.createDocumentFragment()
  }
  const clean = engines.purify.sanitize(root, {
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
  })
  return clean === null ? document.createDocumentFragment() : document.importNode(clean, true)
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message
  return 'This diagram could not be drawn.'
}

function outcomeOf(error: unknown): DiagramOutcome {
  if ((error as { code?: unknown } | null)?.code === 'unsupported-diagram') {
    return { state: 'unsupported' }
  }
  return { state: 'error', message: messageOf(error) }
}

/**
 * Draws `text` into `host`, replacing what is there. On anything but `drawn` the host is left
 * empty, so the caller shows the source with the reason.
 */
export async function drawDiagram(host: HTMLElement, text: string): Promise<DiagramOutcome> {
  const { pele } = await loadEngines()
  host.replaceChildren()
  let failure: unknown = null
  let mounted: Mounted
  try {
    mounted = await pele.mountAsync(host, text, {
      zoom: false,
      links: false,
      images: false,
      sanitize: sanitizeSvg,
      onError: (error) => {
        failure = error
      },
    })
  } catch (error) {
    host.replaceChildren()
    return outcomeOf(error)
  }
  const error = failure ?? mounted.error
  if (error !== null && error !== undefined) {
    mounted.destroy()
    host.replaceChildren()
    return outcomeOf(error)
  }
  return { state: 'drawn', mounted }
}
