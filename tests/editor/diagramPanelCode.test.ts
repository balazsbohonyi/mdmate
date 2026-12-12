/**
 * The preview panel is told one text for a diagram by the expand control (the widget's `item.code`) and
 * another way by the caret in its source (`mermaidSourceAt`). A panel that an expand control opened takes
 * the edits of the diagram whose source the caret is in only if the two are the same string, so they are
 * compared here for every diagram of the gallery and for the places a fence can sit.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { scanBlocks, type MermaidItem } from '@/editor/livePreview/blocks'
import { mermaidSourceAt } from '@/editor/livePreview/blocks/diagramPanel'
import { blockStateOf } from '../helpers/blocks'

const gallery = readFileSync('tests/fixtures/math-mermaid-gallery.md', 'utf8').replace(
  /\r\n/g,
  '\n',
)

function check(doc: string): number {
  const state = blockStateOf(doc, 0)
  const found = scanBlocks(state, [{ from: 0, to: doc.length }]).filter(
    (item): item is MermaidItem => item.kind === 'mermaid',
  )
  for (const item of found) {
    // The caret in the first line of the source, as "edit source" puts it, and at the end of the last.
    expect(mermaidSourceAt(state, item.from + item.inside), item.code.slice(0, 40)).toBe(item.code)
    expect(mermaidSourceAt(state, item.to - 4), item.code.slice(0, 40)).toBe(item.code)
  }
  return found.length
}

describe('the text of a diagram, from the widget and from the caret', () => {
  it('is the same for all 58 diagrams of the gallery', () => {
    expect(check(gallery)).toBe(58)
  })

  it('is the same for a diagram in a list item, with a blank line at its end, and with front matter', () => {
    expect(check('- item\n\n  ```mermaid\n  flowchart LR\n    A --> B\n  ```\n\nafter\n')).toBe(1)
    expect(check('```mermaid\nflowchart LR\n  A --> B\n\n```\n\nafter\n')).toBe(1)
    expect(check('```mermaid\n---\ntitle: T\n---\nflowchart LR\n  A --> B\n```\n')).toBe(1)
    expect(
      check('1. one\n   - nested\n\n     ```mermaid\n     pie\n       "a" : 1\n     ```\n'),
    ).toBe(1)
  })
})
