import type { EditorView } from '@codemirror/view'
import type { Text } from '@codemirror/state'
import type { ScenarioContext, ScenarioOutput } from './params'
import { sleep, waitUntil } from './support'
import { typing, type TypingMode } from './typing'

/** The note the speed claims name (ISC-1008): 300 inline formulas, 40 display blocks, 25 diagrams. */
export const MATH_NOTE = 'math-mermaid-perf.md'

/**
 * A paragraph from the middle of the note that holds formulas, with the caret after its first
 * sentence: in the line with the math around it but touching none of it, so no formula shows its
 * source and the keys land in text that sits among the drawings.
 */
export function pickMathCaret(doc: Text): number {
  for (let n = Math.floor(doc.lines / 2); n <= doc.lines; n++) {
    const line = doc.line(n)
    if (line.text.startsWith('$$') || line.length < 120 || !/ \$[^$\n]+\$ /.test(line.text))
      continue
    const stop = line.text.indexOf('. ')
    if (stop >= 0) return line.from + stop + 2
  }
  throw new Error('the math note has no paragraph with formulas in its second half')
}

/**
 * Typing on the math and diagram note, as typing-1mb does on the large one: the work a key causes,
 * 16 ms at the 95th percentile. The keys start once the drawings in view are drawn, so what is
 * measured is a note that has math and diagrams on screen and not the first load of KaTeX and Pele.
 */
export async function typingMathMermaid(
  ctx: ScenarioContext,
  mode: TypingMode,
): Promise<ScenarioOutput> {
  let drawn = { formulas: 0, displays: 0, diagrams: 0 }
  const settle = async (view: EditorView): Promise<void> => {
    const count = (selector: string): number => view.dom.querySelectorAll(selector).length
    // Both engines load on their first use; a note with neither drawn would measure the wrong thing.
    await waitUntil(() => count('.katex') > 0, 20_000, 'a formula drawn (KaTeX loaded)')
    await waitUntil(
      () => count('.cm-md-diagram > svg') > 0,
      20_000,
      'a diagram drawn (Pele loaded)',
    )
    // Drawings that came in a second behind the first ones.
    await sleep(500)
    drawn = {
      formulas: count('.cm-line .katex'),
      displays: count('.cm-md-math-block .katex'),
      diagrams: count('.cm-md-diagram > svg'),
    }
  }
  const out = await typing(ctx, mode, MATH_NOTE, settle, {
    stickyHeadings: true,
    minimap: true,
    caret: pickMathCaret,
  })
  return {
    ...out,
    values: {
      ...out.values,
      formulasDrawn: drawn.formulas,
      displayBlocksDrawn: drawn.displays,
      diagramsDrawn: drawn.diagrams,
    },
  }
}
