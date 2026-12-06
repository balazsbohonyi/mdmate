// @vitest-environment jsdom
/**
 * The preview minimap reads blocks from CodeMirror's height map. Where lines have not been
 * measured, a line's own height is an estimate and the next line starts further down than the line
 * ends, and the painter spreads a line's rows over its height, so the difference showed as an
 * empty stretch at the top of the minimap that went away as the page was scrolled (ISC-1140, ISC-1141).
 */
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { readPage } from '@/editor/minimapPreview'

const views: EditorView[] = []

afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
})

function viewOf(doc: string): EditorView {
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({ doc, parent, extensions: [EditorView.lineWrapping] })
  views.push(view)
  return view
}

describe('ISC-1140: a block is as tall as the way to the next block', () => {
  it('has no space between the end of a block and the start of the next one', () => {
    const long = `${'word '.repeat(110)}end`
    const lines = Array.from({ length: 40 }, (_, i) => (i % 5 === 2 ? long : `line ${String(i)}`))
    const view = viewOf(lines.join('\n\n'))
    const { blocks } = readPage(view, 100, 1_000_000)
    expect(blocks.length).toBeGreaterThan(10)
    for (let i = 0; i + 1 < blocks.length; i++) {
      const block = blocks[i]
      const next = blocks[i + 1]
      if (block === undefined || next === undefined) throw new Error('missing block')
      expect(block.top + block.height, `block ${String(i)}`).toBeCloseTo(next.top, 3)
      expect(block.bottom, `block ${String(i)} bottom`).toBeCloseTo(next.top, 3)
    }
  })
})
