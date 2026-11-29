// @vitest-environment jsdom
/**
 * CodeMirror works out every height in a document from the text size of one line in view: a line of
 * at most 20 characters, all printable ASCII. A code line has smaller text, so one that qualifies
 * carries an empty element that takes it out of the running (P9.1-T68).
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { EditorView } from '@codemirror/view'
import { createState, createView } from '@/editor/create'

const MARK = 'cm-md-unsampled'

let view: EditorView | undefined
afterEach(() => {
  view?.destroy()
  view = undefined
  document.body.replaceChildren()
})

function lines(text: string, caret = 0, preview = true): [string, boolean][] {
  const state = createState(text, [], { preview })
  view = createView(document.body, state.update({ selection: { anchor: caret } }).state)
  return [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].map((line) => [
    line.textContent,
    line.querySelector(`.${MARK}`) !== null,
  ])
}

/** The marked lines that show text. A fence hidden from the caret shows none, marked or not. */
const marked = (text: string, caret = 0, preview = true): string[] =>
  lines(text, caret, preview).flatMap(([line, has]) => (has && line !== '' ? [line] : []))

describe('code lines and the text size', () => {
  it('marks a short code line, with a language or without', () => {
    expect(marked('a\n\n```\nx = 1\n```\n\n```js\n// note\n```\n')).toEqual(['x = 1', '// note'])
  })

  it('marks a code line of 20 characters and leaves one of 21', () => {
    const twenty = 'abcdefghij0123456789'
    expect(marked(`a\n\n\`\`\`\n${twenty}\n${twenty}x\n\`\`\`\n`)).toEqual([twenty])
  })

  it('leaves a line that cannot be sampled: empty, a tab, or a character outside ASCII', () => {
    expect(marked('a\n\n```\n\n\tx\nx = é\n```\n')).toEqual([])
  })

  it('leaves body text, headings and inline code alone', () => {
    expect(marked('short\n\n## Hi\n\na `b` c\n')).toEqual([])
  })

  it('marks the fences while the caret shows them', () => {
    const text = 'a\n\n```js\nx\n```\n'
    expect(marked(text, text.indexOf('x\n'))).toEqual(['```js', 'x', '```'])
  })

  it('marks the code lines of a block inside a list item and inside a quote', () => {
    expect(marked('a\n\n- item\n\n  ```\n  x\n  ```\n\n> ```\n> y\n> ```\n')).toContain('  x')
  })

  it('follows an edit', () => {
    marked('a\n\n```\nabcdefghij0123456789x\n```\n')
    const at = view!.state.doc.toString().indexOf('x\n```')
    view!.dispatch({ changes: { from: at, to: at + 1 } })
    const shown = [...view!.contentDOM.querySelectorAll(`.${MARK}`)].map(
      (mark) => mark.closest('.cm-line')?.textContent,
    )
    expect(shown.filter((line) => line !== '')).toEqual(['abcdefghij0123456789'])
  })

  it('changes no text and adds nothing in plain source', () => {
    const text = 'a\n\n```\nx = 1\n```\n'
    expect(marked(text, 0, false)).toEqual([])
    view!.destroy()
    marked(text)
    expect(view!.state.doc.toString()).toBe(text)
  })
})
