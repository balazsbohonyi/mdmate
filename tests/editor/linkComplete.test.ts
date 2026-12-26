// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { EditorState, Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { undo } from '@codemirror/commands'
import { createFollowerState, createState } from '@/editor/create'
import {
  detectLinkContext,
  linkCompletionSource,
  startLinkCompletion,
  type LinkCompletionItem,
  type LinkContext,
} from '@/editor/linkComplete'

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 15))

// jsdom lacks Range.getClientRects/getBoundingClientRect, which CodeMirror's tooltip layout reads.
if (typeof Range !== 'undefined' && typeof Range.prototype.getClientRects !== 'function') {
  const emptyRect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  } as DOMRect
  Range.prototype.getClientRects = () => ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: () => ([] as DOMRect[]).values(),
  })
  Range.prototype.getBoundingClientRect = () => emptyRect
}

describe('ISC-1748..1750: Markdown link and #anchor autocomplete', () => {
  it('detects file, image, same-file anchor, and cross-file anchor contexts while skipping code and read-only', () => {
    const fileState = createState('See [guide](sub/a)')
    expect(detectLinkContext(fileState, 'See [guide](sub/a'.length)).toEqual({
      kind: 'file',
      from: 'See [guide]('.length,
      to: 'See [guide](sub/a'.length,
      query: 'sub/a',
      isImage: false,
    })

    const imgState = createState('![pic](img/)')
    expect(detectLinkContext(imgState, '![pic](img/'.length)?.isImage).toBe(true)

    const sameAnchor = createState('[top](#int)')
    expect(detectLinkContext(sameAnchor, '[top](#int'.length)).toEqual({
      kind: 'anchor',
      from: '[top](#'.length,
      to: '[top](#int'.length,
      fileTarget: '',
      query: 'int',
      isImage: false,
    })

    const crossAnchor = createState('[api](api.md#end)')
    expect(detectLinkContext(crossAnchor, '[api](api.md#end'.length)).toEqual({
      kind: 'anchor',
      from: '[api](api.md#'.length,
      to: '[api](api.md#end'.length,
      fileTarget: 'api.md',
      query: 'end',
      isImage: false,
    })

    // Skips web schemes, fenced code, inline code, and read-only states.
    const urlState = createState('[web](https://exa)')
    expect(detectLinkContext(urlState, '[web](https://exa'.length)).toBeNull()

    const fenced = createState('```md\n[x](foo)\n```')
    expect(detectLinkContext(fenced, '```md\n[x](foo'.length)).toBeNull()

    const inlineCode = createState('`[x](foo)`')
    expect(detectLinkContext(inlineCode, '`[x](foo'.length)).toBeNull()

    const ro = createState('[x](foo)', [EditorState.readOnly.of(true)])
    expect(detectLinkContext(ro, '[x](foo'.length)).toBeNull()
  })

  it('opens tooltip on typing inside ](...), navigates with arrows, accepts with Enter, undoes in one step, and dismisses with Escape', async () => {
    const provider = vi.fn((ctx: LinkContext): Promise<readonly LinkCompletionItem[]> => {
      if (ctx.kind === 'anchor') {
        return Promise.resolve([
          { label: 'intro', detail: 'Intro', insert: 'intro', badge: 'H1' },
          { label: 'install', detail: 'Install', insert: 'install', badge: 'H2' },
        ])
      }
      return Promise.resolve([
        { label: 'api.md', insert: 'api.md' },
        { label: 'docs/guide.md', insert: 'docs/guide.md' },
      ])
    })

    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({
      state: createState('Read [link]()', [linkCompletionSource.of(provider)]),
      parent,
    })
    try {
      // Type `a` inside `()`
      const pos = 'Read [link]('.length
      view.dispatch({
        changes: { from: pos, to: pos, insert: 'a' },
        selection: { anchor: pos + 1 },
      })
      await settle()
      expect(provider).toHaveBeenCalledTimes(1)
      expect(view.dom.querySelectorAll('[data-link-complete-row]').length).toBe(2)

      // ArrowDown selects second row, Enter inserts `docs/guide.md` in one undoable step
      view.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
      view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(view.state.doc.toString()).toBe('Read [link](docs/guide.md)')
      expect(view.dom.querySelector('[data-link-complete]')).toBeNull()

      // Single undo reverts completion
      undo(view)
      expect(view.state.doc.toString()).toBe('Read [link](a)')

      // Type `#` after `docs/guide.md` or manually trigger with startLinkCompletion, then Escape dismisses
      view.dispatch({
        changes: { from: pos, to: pos + 1, insert: '#' },
        selection: { anchor: pos + 1 },
      })
      await settle()
      expect(view.dom.querySelectorAll('[data-link-complete-row]').length).toBe(2)
      view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(view.dom.querySelector('[data-link-complete]')).toBeNull()

      // Manual Ctrl+Space re-opens even after dismissal
      expect(startLinkCompletion(view)).toBe(true)
      await settle()
      expect(view.dom.querySelectorAll('[data-link-complete-row]').length).toBe(2)
    } finally {
      view.destroy()
      parent.remove()
    }
  })

  it('activates inside follower states created with createFollowerState', async () => {
    const provider = vi.fn((): Promise<readonly LinkCompletionItem[]> =>
      Promise.resolve([{ label: 'api.md', insert: 'api.md' }]),
    )
    const parent = document.createElement('div')
    document.body.append(parent)
    const state = createFollowerState({
      doc: Text.of(['See [x]()']),
      needingParser: linkCompletionSource.of(provider),
    })
    const view = new EditorView({ state, parent })
    try {
      const pos = 'See [x]('.length
      view.dispatch({
        changes: { from: pos, to: pos, insert: 'a' },
        selection: { anchor: pos + 1 },
      })
      await settle()
      expect(provider).toHaveBeenCalledTimes(1)
      expect(view.dom.querySelectorAll('[data-link-complete-row]').length).toBe(1)
    } finally {
      view.destroy()
      parent.remove()
    }
  })
})
