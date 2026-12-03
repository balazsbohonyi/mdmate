/**
 * The fixture note `tests/fixtures/math-mermaid-gallery.md` (P9.2-T12, ISC-1031): heavier math, and all
 * 58 sources of the Pele gallery (https://pele.run/examples) in its order. It is there to be looked at in
 * the real window, so the test only keeps it whole: every fence closed, nothing dropped, nothing doubled.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const text = readFileSync('tests/fixtures/math-mermaid-gallery.md', 'utf8').replace(/\r\n/g, '\n')
const lines = text.split('\n')

/** The bodies of the fenced blocks with this info string, in order. */
function fences(info: string): string[] {
  const found: string[] = []
  let open: string[] | null = null
  for (const line of lines) {
    if (open === null) {
      if (line.trimEnd() === '```' + info) open = []
    } else if (line.trimEnd() === '```') {
      found.push(open.join('\n'))
      open = null
    } else open.push(line)
  }
  expect(open, 'a fence is left open').toBeNull()
  return found
}

/** The diagram type: the first line that is not front matter, a comment or blank. */
function typeOf(source: string): string {
  const rows = source.split('\n')
  let at = 0
  if (rows[0]?.trim() === '---') at = rows.indexOf('---', 1) + 1
  const word = rows.slice(at).find((row) => row.trim() !== '' && !row.trim().startsWith('%%'))
  return (word ?? '').trim().split(/\s+/)[0] ?? ''
}

describe('the gallery fixture (ISC-1031)', () => {
  it('holds the 58 gallery sources, each drawn from a closed fence', () => {
    const diagrams = fences('mermaid')
    expect(diagrams).toHaveLength(58)
    expect(new Set(diagrams).size).toBe(58)
  })

  it('has every diagram type of the gallery, in its section order', () => {
    const types = fences('mermaid').map(typeOf)
    const first = [...new Set(types)]
    expect(first).toEqual([
      'block',
      'C4Component',
      'classDiagram',
      'erDiagram',
      'eventmodeling',
      'flowchart',
      'gantt',
      'gitGraph',
      'kanban',
      'mindmap',
      'packet',
      'pie',
      'quadrantChart',
      'requirementDiagram',
      'sankey',
      'sequenceDiagram',
      'stateDiagram-v2',
      'timeline',
      'journey',
      'xychart',
      'agentflow-beta',
      'architecture-beta',
      'cynefin-beta',
      'ishikawa-beta',
      'radar-beta',
      'railroad-ebnf-beta',
      'railroad-beta',
      'swimlane-beta',
      'treeView-beta',
      'treemap-beta',
      'usecase-beta',
      'venn-beta',
      'wardley-beta',
    ])
  })

  it('has display math of several expressions in one block, and the multi-line forms', () => {
    const blocks: string[] = []
    let open: string[] | null = null
    for (const line of lines) {
      if (open === null) {
        if (line.trim() === '$$') open = []
      } else if (line.trim() === '$$') {
        blocks.push(open.join('\n'))
        open = null
      } else open.push(line)
    }
    expect(open, 'a $$ block is left open').toBeNull()
    expect(blocks.length).toBeGreaterThanOrEqual(12)
    const several = blocks.filter((block) => block.split('\n').length >= 3)
    expect(several.length).toBeGreaterThanOrEqual(8)
    for (const form of [
      'aligned',
      'gathered',
      'pmatrix',
      'cases',
      'array',
      '\\nabla \\cdot',
      '\\binom',
    ]) {
      expect(
        blocks.some((block) => block.includes(form)),
        form,
      ).toBe(true)
    }
  })

  it('has math in a list item, a quote and a table', () => {
    expect(text).toMatch(/^- An item with a block:\n\n {2}\$\$$/m)
    expect(text).toMatch(/^> \$\$$/m)
    expect(text).toMatch(/^\| Area \| \$\\pi r\^2\$ \|/m)
  })
})
