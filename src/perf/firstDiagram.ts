import { drawDiagram, loadEngines } from '@/editor/diagram'
import type { ScenarioContext, ScenarioOutput } from './params'
import { framePresented, sleep } from './support'

/** One of each diagram type the editor draws, in the forms of tests/fixtures/math-mermaid.md. */
const SOURCES: Readonly<Record<string, string>> = {
  flowchart: [
    'flowchart TD',
    '  A[Start] --> B{Is it valid?}',
    '  B -->|yes| C[Render]',
    '  B -->|no| D[Show error]',
    '  C --> E((Done))',
    '  D --> E',
  ].join('\n'),
  sequence: [
    'sequenceDiagram',
    '  participant U as User',
    '  participant E as Editor',
    '  U->>E: types a fence',
    '  E-->>U: draws the diagram',
  ].join('\n'),
  class: [
    'classDiagram',
    '  class Document {',
    '    +string text',
    '    +save()',
    '  }',
    '  Document <|-- Tab',
  ].join('\n'),
  state: [
    'stateDiagram-v2',
    '  [*] --> Idle',
    '  Idle --> Editing: focus',
    '  Editing --> Saved: save',
    '  Saved --> [*]',
  ].join('\n'),
  er: [
    'erDiagram',
    '  NOTE ||--o{ TAG : has',
    '  NOTE {',
    '    string path',
    '    string title',
    '  }',
  ].join('\n'),
  gantt: [
    'gantt',
    '  title Phase 9.2',
    '  dateFormat YYYY-MM-DD',
    '  section Math',
    '  Parser :done, a1, 2026-12-02, 1d',
    '  Widget :done, a2, after a1, 1d',
  ].join('\n'),
  pie: ['pie title Bundle', '  "Entry" : 62', '  "Math" : 12', '  "Diagrams" : 26'].join('\n'),
  mindmap: ['mindmap', '  root((mdmate))', '    Editor', '      Live preview', '    Tabs'].join(
    '\n',
  ),
}

/**
 * ISC-1010: how long the first diagram of a session takes. The page is a fresh launch, so neither
 * Pele nor DOMPurify has been loaded. Measured in three parts:
 *
 * - `enginesMs`: loading the two packages (the chunk).
 * - `firstDrawMs`: the first diagram, a flowchart, from the call to `drawDiagram` until its SVG is
 *   in the page, with the engines already loaded. This is the number the claim names: 150 ms.
 * - `coldMs`: the sum, which is what a person waits for when the first diagram is in view at once.
 *
 * Every other type is then drawn once for the time of its first drawing (each type's chunk loads
 * the first time it is used), reported but not judged.
 */
export async function firstDiagram(ctx: ScenarioContext): Promise<ScenarioOutput> {
  void ctx
  const host = document.createElement('div')
  // The column of a note: Pele lays the diagram out for the width of its box.
  host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;overflow:auto'
  document.body.append(host)
  await framePresented()
  await sleep(300)

  const t0 = performance.now()
  await loadEngines()
  const t1 = performance.now()
  const outcome = await drawDiagram(host, SOURCES.flowchart ?? '')
  const t2 = performance.now()
  if (outcome.state !== 'drawn' || host.querySelector('svg') === null) {
    throw new Error('the first diagram was not drawn')
  }
  await framePresented()
  const shown = performance.now()

  const typeMs: Record<string, number> = {}
  for (const [name, source] of Object.entries(SOURCES)) {
    if (name === 'flowchart') continue
    const start = performance.now()
    const result = await drawDiagram(host, source)
    typeMs[name] = performance.now() - start
    if (result.state !== 'drawn') throw new Error(`the ${name} diagram was not drawn`)
  }
  // Drawing the first one again: what a diagram costs once its type is in.
  const again = performance.now()
  await drawDiagram(host, SOURCES.flowchart ?? '')
  const warmMs = performance.now() - again

  host.remove()
  return {
    samples: { typeMs: Object.values(typeMs) },
    values: {
      enginesMs: t1 - t0,
      firstDrawMs: t2 - t1,
      coldMs: t2 - t0,
      firstDrawToFrameMs: shown - t1,
      warmDrawMs: warmMs,
      slowestTypeMs: Math.max(...Object.values(typeMs)),
      ...Object.fromEntries(Object.entries(typeMs).map(([name, ms]) => [`${name}Ms`, ms])),
    },
  }
}
