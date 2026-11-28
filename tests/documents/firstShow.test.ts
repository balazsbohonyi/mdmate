// @vitest-environment jsdom
// A document within the size limit is never painted as source (P9.1-T57): whatever state a view
// is given, the parser has already covered the place it shows.
import { syntaxTree } from '@codemirror/language'
import { EditorSelection, type EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { cursorDocEnd } from '@codemirror/commands'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followerOfTab, openPath, resetDocuments } from '@/documents/store'
import type { Follower } from '@/documents/follower'
import { jumpSpec } from '@/editor/goToLine'
import { blocksOf } from '@/editor/livePreview/blocks'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { resetWorkbench } from '@/workbench/store'

/** About 400 KB of Markdown with a table in every section, so the blocks can be checked too. */
const SECTION = [
  '## Heading',
  '',
  'Some **bold** text and a [link](https://example.com) in a paragraph of ordinary length.',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  '',
  '',
].join('\n')
const LARGE = SECTION.repeat(2800)
const PATH = 'C:/notes/large.md'

beforeEach(() => {
  // jsdom has no layout, and CodeMirror asks a text range for its boxes when it measures.
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  setHost(createMockHost({ files: { [PATH]: LARGE } }))
  resetWorkbench()
  resetDocuments()
})

afterEach(() => {
  document.body.replaceChildren()
  resetWorkbench()
  resetDocuments()
  setHost(undefined)
})

async function large(): Promise<{ tab: string; follower: Follower }> {
  const tab = await openPath(PATH)
  const follower = followerOfTab(tab)
  if (follower === undefined) throw new Error('no follower')
  return { tab, follower }
}

function mounted(): EditorView {
  const parent = document.createElement('div')
  document.body.append(parent)
  return new EditorView({ parent })
}

/** True when the tree reaches past `pos` and a table at or after it is drawn as a block. */
function renderedAround(state: EditorState, pos: number): boolean {
  const below = Math.min(state.doc.length, pos + 2000)
  const nearTable = blocksOf(state).some(
    (block) => block.kind === 'table' && block.to > pos - 2000 && block.from < below,
  )
  return syntaxTree(state).length >= below && nearTable
}

/** Every state `view` is given while `run` works, as it was when it arrived. */
function statesGiven(view: EditorView, run: () => void): EditorState[] {
  const seen: EditorState[] = []
  const set = view.setState.bind(view)
  const spy = vi.spyOn(view, 'setState').mockImplementation((state) => {
    seen.push(state)
    set(state)
  })
  run()
  spy.mockRestore()
  return seen
}

const deep = Math.floor(LARGE.length * 0.8)

describe('ISC-839: the first show of a large document', () => {
  it('is rendered around a caret deep in it, from the first state the view gets', async () => {
    const { tab } = await large()
    const { documentOfTab } = await import('@/documents/store')
    documentOfTab(tab)?.seedCaret('restored', { anchor: deep, head: deep })
    const follower = documentOfTab(tab)?.followerFor('restored')
    if (follower === undefined) throw new Error('no follower')
    const view = mounted()
    const [first] = statesGiven(view, () => follower.show(view))
    expect(first && renderedAround(first, deep)).toBe(true)
  })

  it('is rendered in the view of the pane it moved to', async () => {
    const { follower } = await large()
    const left = mounted()
    follower.show(left)
    left.dispatch({ selection: EditorSelection.cursor(deep), scrollIntoView: true })
    follower.park()
    const right = mounted()
    const [first] = statesGiven(right, () => follower.show(right))
    expect(first && renderedAround(first, deep)).toBe(true)
  })

  it('is rendered again after changes made while no view showed it', async () => {
    const { follower } = await large()
    const view = mounted()
    follower.show(view)
    view.dispatch({ selection: EditorSelection.cursor(deep) })
    follower.park()
    follower.receive(follower.state.changes({ from: 0, insert: '```\n' }))
    const [first] = statesGiven(view, () => follower.show(view))
    // The fence now swallows the whole text, so it is code and no table is left to draw.
    expect(first && syntaxTree(first).length).toBeGreaterThanOrEqual(deep)
  })
})

describe('ISC-840: opening at a line near the end', () => {
  it('is rendered around the line from the first state the view gets', async () => {
    const { follower } = await large()
    follower.reveal(deep)
    const view = mounted()
    const [first] = statesGiven(view, () => follower.show(view))
    expect(first && renderedAround(first, deep)).toBe(true)
  })
})

describe('ISC-841: a far jump in a freshly shown document', () => {
  async function shown(): Promise<{ follower: Follower; view: EditorView }> {
    const { follower } = await large()
    const view = mounted()
    follower.show(view)
    // The probe means nothing unless the far end starts out unparsed.
    expect(syntaxTree(view.state).length).toBeLessThan(deep)
    return { follower, view }
  }

  it('by Go to line is rendered at the target', async () => {
    const { follower, view } = await shown()
    const line = view.state.doc.lineAt(deep).number
    follower.dispatch(jumpSpec(follower.state, { line, column: 1 }))
    expect(renderedAround(view.state, deep)).toBe(true)
  })

  it('by the outline or a search result is rendered at the target', async () => {
    const { follower, view } = await shown()
    follower.reveal(deep)
    expect(renderedAround(view.state, deep)).toBe(true)
  })

  it('by the key to the end of the document is rendered at the target', async () => {
    const { view } = await shown()
    cursorDocEnd(view)
    expect(renderedAround(view.state, view.state.doc.length - 100)).toBe(true)
  })
})
