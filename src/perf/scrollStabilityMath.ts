import { EditorView } from '@codemirror/view'
import { createState, createView } from '@/editor/create'
import { minimap } from '@/editor/minimap'
import type { ScenarioContext, ScenarioOutput } from './params'
import {
  CONTROL_MIN_PX,
  CONTROL_STEPS,
  INJECTED_PX,
  LIMIT_PX,
  walk,
  type Walk,
} from './scrollStability'
import { MATH_NOTE } from './typingMathMermaid'
import { decodeUtf8, framePresented, mountEditorHost, sleep } from './support'

/** The walk must have met at least this many drawings of each kind, or nothing late was drawn. */
const MIN_FORMULAS = 40
const MIN_DIAGRAMS = 10
/** The walk must have taken at least this many steps each way. */
const MIN_STEPS = 100

interface Variant {
  up: Walk
  down: Walk
  /** How many formulas (inline and display) and diagrams were put on the page during the walks. */
  formulas: number
  diagrams: number
}

/** Counts the drawings that arrive in `root`: a formula is a `.katex`, a diagram an svg in its box. */
function countDrawings(root: HTMLElement): {
  read: () => { formulas: number; diagrams: number }
  stop: () => void
} {
  let formulas = 0
  let diagrams = 0
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.matches('.katex')) formulas++
        else formulas += node.querySelectorAll('.katex').length
        if (node.matches('.cm-md-diagram > svg')) diagrams++
        else diagrams += node.querySelectorAll('.cm-md-diagram > svg').length
      }
    }
  })
  observer.observe(root, { childList: true, subtree: true })
  return { read: () => ({ formulas, diagrams }), stop: () => observer.disconnect() }
}

async function measure(
  text: string,
  control: { jumpPx: number; steps: number } | null,
  stops: boolean,
): Promise<Variant> {
  // With the minimap, as a tab of the app has it: it narrows the text and redraws on each scroll.
  const view: EditorView = createView(
    mountEditorHost(),
    createState(text, [minimap()], { parser: true, preview: true }),
  )
  const seen = countDrawings(view.dom)
  await framePresented()
  await sleep(200)
  // Up first, from the bottom: every formula and diagram on the way is one the page has not drawn.
  view.scrollDOM.scrollTop = view.scrollDOM.scrollHeight
  await framePresented()
  await sleep(500)
  const up = await walk(view, 'up', control, stops)
  view.scrollDOM.scrollTop = 0
  await framePresented()
  await sleep(500)
  const down =
    control === null
      ? await walk(view, 'down', null, stops)
      : { worst: [], max: 0, p99: 0, frames: 0 }
  seen.stop()
  const { formulas, diagrams } = seen.read()
  view.destroy()
  view.dom.parentElement?.remove()
  return { up, down, formulas, diagrams }
}

/**
 * ISC-1009: late-drawing math and diagrams never shift the scroll position. The note of ISC-1008
 * (300 inline formulas, 40 display blocks, 25 diagrams) is scrolled from the bottom to the top and
 * back in steps of 60 px, and after each step the line at the top of the view must be where the
 * scroll put it, to within the limit of ISC-72 (2 px), however many formulas and diagrams were
 * drawn in between. A formula or a diagram takes the height it was estimated at until it is drawn,
 * and the drawing is what is checked against that guess.
 *
 * Three walks, as in ISC-72: the plain one, one that stops every few steps (drawings arrive in a
 * still page), and a control with a 40 px jump added to each of 20 steps that the measurement is
 * not told about, which must read at least 10 px of drift or a flat result proves nothing.
 */
export async function scrollStabilityMath(ctx: ScenarioContext): Promise<ScenarioOutput> {
  const text = decodeUtf8(await ctx.host.readFile(ctx.fixture(MATH_NOTE)))
  const real = await measure(text, null, false)
  const stopping = await measure(text, null, true)
  const control = await measure(text, { jumpPx: INJECTED_PX, steps: CONTROL_STEPS }, false)

  const worstReal = Math.max(real.up.max, real.down.max)
  const worstStopping = Math.max(stopping.up.max, stopping.down.max)
  const worstControl = control.up.max
  const problems: string[] = []
  if (!(worstReal < LIMIT_PX)) {
    problems.push(
      `the plain walk moved the top line by ${worstReal.toFixed(1)} px (limit ${String(LIMIT_PX)})`,
    )
  }
  if (!(worstStopping < LIMIT_PX)) {
    problems.push(
      `the walk that stops moved the top line by ${worstStopping.toFixed(1)} px (limit ${String(LIMIT_PX)})`,
    )
  }
  if (!(worstControl >= CONTROL_MIN_PX)) {
    problems.push(
      `the control moved it by only ${worstControl.toFixed(1)} px, so the check cannot see a shift`,
    )
  }
  if (real.formulas < MIN_FORMULAS || real.diagrams < MIN_DIAGRAMS) {
    problems.push(
      `the plain walk saw ${String(real.formulas)} formulas and ${String(real.diagrams)} diagrams drawn (need ${String(MIN_FORMULAS)} and ${String(MIN_DIAGRAMS)})`,
    )
  }
  if (real.up.frames < MIN_STEPS || real.down.frames < MIN_STEPS) {
    problems.push('the walk measured too few steps')
  }

  return {
    samples: {},
    values: {
      checkFailed: problems.length > 0 ? 1 : 0,
      limitPx: LIMIT_PX,
      realMaxDriftUpPx: real.up.max,
      realMaxDriftDownPx: real.down.max,
      realP99DriftUpPx: real.up.p99,
      realStepsUp: real.up.frames,
      realStepsDown: real.down.frames,
      realFormulasDrawn: real.formulas,
      realDiagramsDrawn: real.diagrams,
      stoppingMaxDriftUpPx: stopping.up.max,
      stoppingMaxDriftDownPx: stopping.down.max,
      stoppingFormulasDrawn: stopping.formulas,
      stoppingDiagramsDrawn: stopping.diagrams,
      controlInjectedPx: INJECTED_PX,
      controlMaxDriftUpPx: control.up.max,
      controlStepsUp: control.up.frames,
    },
    notes: {
      problems,
      worstRealUp: real.up.worst,
      worstRealDown: real.down.worst,
      worstStoppingUp: stopping.up.worst,
      worstStoppingDown: stopping.down.worst,
    },
  }
}
