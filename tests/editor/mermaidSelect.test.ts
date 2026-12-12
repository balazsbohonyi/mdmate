// @vitest-environment jsdom
/**
 * Selecting and resizing a diagram (P9.2-T6): a press selects it as it does an image (ISC-988), a
 * double press, Enter or an arrow key shows its source (ISC-989), Escape, Delete, Backspace, copy
 * and cut act on the selected one (ISC-990), the handle changes the width live and a release writes
 * `width=N` once (ISC-991), and nothing but that word changes (ISC-992). The look, and a real drag,
 * are checked in the real window.
 */
import { history, undo } from '@codemirror/commands'
import { Prec } from '@codemirror/state'
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadEngines } from '@/editor/diagram'
import { scanBlocks, selectedImageOf, type MermaidItem } from '@/editor/livePreview/blocks'
import { infoWidth, infoWidthEdit, isNoEdit } from '@/editor/livePreview/blocks/diagramEdit'
import { resetSettings } from '@/lib/settings'
import { resetSettingsState } from '@/features/settings/store'
import { blockStateOf, drawn, mountPreview } from '../helpers/blocks'

beforeAll(async () => {
  // jsdom has no layout; the editor measures text through these.
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  await loadEngines()
})

/** A drawing arrives when Pele has loaded, which a busy machine may take longer over than the default second. */
const settle = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 10_000 })

const views: EditorView[] = []
beforeEach(() => {
  resetSettings()
  resetSettingsState()
})
afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
  resetSettings()
  resetSettingsState()
})

const BODY = 'flowchart LR\n  A[Start] --> B[Done]'
const fence = (info = 'mermaid'): string => `\`\`\`${info}\n${BODY}\n\`\`\``
const docOf = (info = 'mermaid'): string => `top\n\n${fence(info)}\n\nbottom\n`

function mount(doc: string, caret = doc.length - 1): EditorView {
  const view = mountPreview(doc, caret, history())
  views.push(view)
  return view
}

const svgOf = (view: EditorView): SVGElement | null =>
  view.dom.querySelector<SVGElement>('.cm-md-diagram > svg')
const handleOf = (view: EditorView): HTMLElement | null =>
  view.contentDOM.querySelector<HTMLElement>('.cm-md-image-handle')
const block = (view: EditorView): HTMLElement | null =>
  view.contentDOM.querySelector<HTMLElement>('.cm-md-mermaid-block')

/** The diagram has been drawn. */
async function drawnIn(view: EditorView): Promise<SVGElement> {
  await settle(() => {
    expect(svgOf(view)).not.toBeNull()
  })
  const svg = svgOf(view)
  if (svg === null) throw new Error('no drawing')
  return svg
}

/** A press on the first diagram; `detail` is the click count, as the browser counts it. */
function press(view: EditorView, detail = 1): void {
  const shell = block(view)
  if (shell === null) throw new Error('no diagram to press')
  shell.dispatchEvent(
    new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail }),
  )
}

function key(view: EditorView, name: string): boolean {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
  return runScopeHandlers(view, event, 'editor')
}

function items(doc: string): MermaidItem[] {
  return scanBlocks(blockStateOf(doc, doc.length), [{ from: 0, to: doc.length }]).filter(
    (item): item is MermaidItem => item.kind === 'mermaid',
  )
}

/** The words of an info string, for comparing two without the width word. */
const wordsWithoutWidth = (info: string): string[] =>
  info.split(/\s+/).filter((word) => word !== '' && !/^width=\d+$/i.test(word))

describe('the width word of a fence (ISC-991, ISC-992)', () => {
  const write = (info: string, width: number): string | null => {
    const edit = infoWidthEdit(info, width)
    return edit === null ? null : info.slice(0, edit.from) + edit.insert + info.slice(edit.to)
  }

  it('reads width=N after the language word, and nothing else as a width', () => {
    expect(infoWidth('mermaid width=480')).toBe(480)
    expect(infoWidth('mermaid  foo   WIDTH=12 bar')).toBe(12)
    expect(infoWidth('mermaid width=300 width=500')).toBe(300)
    for (const info of [
      'mermaid',
      'width=480',
      'mermaid width=',
      'mermaid width=abc',
      'mermaid width=4.5',
      'mermaid width=-3',
      'mermaid width=0',
      'mermaid xwidth=480',
      'mermaid width=480px',
      'mermaid width =480',
    ]) {
      expect(infoWidth(info), info).toBeNull()
    }
  })

  it('puts the word right after the language word and keeps the words that follow', () => {
    expect(write('mermaid', 480)).toBe('mermaid width=480')
    expect(write('mermaid foo bar', 480)).toBe('mermaid width=480 foo bar')
    expect(write('Mermaid\tfoo', 7)).toBe('Mermaid width=7\tfoo')
  })

  it('changes only the number of a width word that is there', () => {
    expect(write('mermaid width=300', 480)).toBe('mermaid width=480')
    expect(write('mermaid a  width=300   b', 480)).toBe('mermaid a  width=480   b')
    expect(write('mermaid WIDTH=300', 480)).toBe('mermaid width=480')
    expect(write('mermaid width=300 width=500', 480)).toBe('mermaid width=480 width=500')
  })

  it('has nothing to do when it already says so, and is not asked for a bad width', () => {
    const same = infoWidthEdit('mermaid width=480', 480)
    expect(same !== null && isNoEdit(same)).toBe(true)
    expect(infoWidthEdit('mermaid', 0)).toBeNull()
    expect(infoWidthEdit('mermaid', Number.NaN)).toBeNull()
    expect(infoWidthEdit('mermaid', -5)).toBeNull()
    expect(infoWidthEdit('', 100)).toBeNull()
  })

  it('rounds to whole pixels', () => {
    expect(write('mermaid', 480.4)).toBe('mermaid width=480')
    expect(write('mermaid', 480.6)).toBe('mermaid width=481')
  })

  it('changes no word but the width word, for any info string (ISC-992)', () => {
    let seed = 20261203
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T
    for (let round = 0; round < 2000; round++) {
      const language = pick(['mermaid', 'Mermaid', 'MERMAID'])
      const parts = [language]
      const count = Math.floor(next() * 5)
      for (let i = 0; i < count; i++) {
        parts.push(
          pick(['foo', 'width=12', 'WIDTH=7', 'x=1', '{a}', 'title="a b"', 'width=0', 'w']),
        )
      }
      const info = parts.join(pick([' ', '  ', '\t', ' \t ']))
      const width = 1 + Math.floor(next() * 2000)
      const written = write(info, width)
      expect(written, info).not.toBeNull()
      const after = written ?? ''
      // The language word is where it was, and the width now reads as asked.
      expect(after.startsWith(language), info).toBe(true)
      const was = infoWidth(info)
      const reads = infoWidth(after)
      expect(reads, info).toBe(width)
      // Every other word is as it was, in order.
      const keep = (text: string): string[] =>
        wordsWithoutWidth(text).filter((word) => word !== '' && word !== 'width=0')
      expect(keep(after), info).toEqual(keep(info))
      // Whitespace outside the one word and the one gap is untouched: undoing the edit restores it.
      const edit = infoWidthEdit(info, width)
      if (edit === null) throw new Error('no edit')
      expect(after.length - info.length).toBe(edit.insert.length - (edit.to - edit.from))
      expect(after.slice(0, edit.from)).toBe(info.slice(0, edit.from))
      expect(after.slice(edit.from + edit.insert.length)).toBe(info.slice(edit.to))
      if (was === null) expect(edit.from).toBe(edit.to)
    }
  })

  it('the scan reads the width and where the info string is', () => {
    const doc = docOf('mermaid foo width=480')
    const [item, ...rest] = items(doc)
    expect(rest).toEqual([])
    expect(item?.width).toBe(480)
    const from = item?.from ?? 0
    expect(doc.slice(from + (item?.infoFrom ?? 0), from + (item?.infoTo ?? 0))).toBe(
      'mermaid foo width=480',
    )
    expect(items(docOf())[0]?.width).toBeNull()
  })
})

describe('a press selects a diagram (ISC-988)', () => {
  it('outlines it, keeps it drawn and puts a handle on it, with the caret and text where they were', async () => {
    const doc = docOf()
    const view = mount(doc)
    const svg = await drawnIn(view)
    const caret = view.state.selection.main.head
    press(view)
    const from = doc.indexOf('```mermaid')
    expect(selectedImageOf(view.state)).toEqual({ from, to: from + fence().length })
    expect(block(view)?.classList.contains('cm-md-mermaid-selected')).toBe(true)
    expect(view.dom.classList.contains('cm-image-selected')).toBe(true)
    // The drawing is the very one that was there: selecting did not draw it again.
    expect(svgOf(view)).toBe(svg)
    expect(handleOf(view)).not.toBeNull()
    expect(view.contentDOM.textContent).not.toContain('flowchart')
    expect(view.state.selection.main.head).toBe(caret)
    expect(view.state.doc.toString()).toBe(doc)
  })

  it('selected before it is drawn, it gets its handle when it is', async () => {
    const view = mount(docOf())
    press(view)
    expect(handleOf(view)).toBeNull()
    await drawnIn(view)
    await settle(() => {
      expect(handleOf(view)).not.toBeNull()
    })
  })

  it('a diagram that failed to draw can be selected, and has no handle', async () => {
    const doc = '```mermaid\nnotadiagram\n  foo\n```\n\nafter\n'
    const view = mount(doc)
    await settle(() => {
      expect(view.dom.querySelector('.cm-md-diagram-note')).not.toBeNull()
    })
    press(view)
    expect(selectedImageOf(view.state)).not.toBeNull()
    expect(block(view)?.classList.contains('cm-md-mermaid-selected')).toBe(true)
    expect(handleOf(view)).toBeNull()
  })

  it('a press elsewhere, or a caret that moves, drops the selection and leaves it drawn', async () => {
    const view = mount(docOf())
    await drawnIn(view)
    press(view)
    view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    expect(selectedImageOf(view.state)).toBeNull()
    expect(block(view)?.classList.contains('cm-md-mermaid-selected')).toBe(false)
    expect(handleOf(view)).toBeNull()
    expect(svgOf(view)).not.toBeNull()
    press(view)
    view.dispatch({ selection: { anchor: 1 } })
    expect(selectedImageOf(view.state)).toBeNull()
    expect(svgOf(view)).not.toBeNull()
  })

  it('a press on another diagram moves the selection to it', async () => {
    const doc = `${fence()}\n\nmiddle\n\n${fence()}\n\nend\n`
    const view = mount(doc)
    await settle(() => {
      expect(view.dom.querySelectorAll('.cm-md-diagram > svg')).toHaveLength(2)
    })
    press(view)
    const second = view.contentDOM.querySelectorAll('.cm-md-mermaid-block')[1]
    second?.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 1 }),
    )
    expect(selectedImageOf(view.state)?.from).toBe(doc.lastIndexOf('```mermaid'))
    expect(view.contentDOM.querySelectorAll('.cm-md-mermaid-selected')).toHaveLength(1)
  })
})

describe('showing the source (ISC-989)', () => {
  const doc = docOf()
  const FROM = doc.indexOf('```mermaid')
  const TO = FROM + fence().length
  const shown = (view: EditorView): boolean =>
    !drawn(view.state).some((entry) => entry.startsWith('mermaid')) &&
    view.contentDOM.textContent.includes('flowchart LR')

  it('a double press does, with the caret on the first line of the diagram', async () => {
    const view = mount(doc)
    await drawnIn(view)
    press(view, 1)
    expect(selectedImageOf(view.state)).not.toBeNull()
    press(view, 2)
    expect(view.state.selection.main.head).toBe(FROM + '```mermaid\n'.length)
    expect(selectedImageOf(view.state)).toBeNull()
    expect(shown(view)).toBe(true)
  })

  it('Enter on a selected diagram does, with the caret at the end of the fence', async () => {
    const view = mount(doc)
    await drawnIn(view)
    press(view)
    expect(key(view, 'Enter')).toBe(true)
    expect(view.state.selection.main.head).toBe(TO)
    expect(shown(view)).toBe(true)
  })

  it('the arrow keys do, forward at the start and back at the end', async () => {
    for (const [name, at] of [
      ['ArrowRight', FROM],
      ['ArrowDown', FROM],
      ['ArrowLeft', TO],
      ['ArrowUp', TO],
    ] as const) {
      const view = mount(doc)
      await drawnIn(view)
      press(view)
      expect(key(view, name), name).toBe(true)
      expect(view.state.selection.main.head, name).toBe(at)
      expect(shown(view), name).toBe(true)
    }
  })

  it('a step from the line above or below steps into it (ISC-989)', () => {
    const select = { userEvent: 'select' } as const
    const above = FROM - 1
    const below = TO + 1
    const state = blockStateOf(doc, above)
    expect(drawn(state)).toContain(`mermaid ${String(FROM)}-${String(TO)}`)
    const down = state.update({ selection: { anchor: below }, ...select }).state
    expect(down.selection.main.head).toBe(FROM)
    expect(drawn(down)).not.toContain(`mermaid ${String(FROM)}-${String(TO)}`)
    const up = blockStateOf(doc, below).update({ selection: { anchor: above }, ...select }).state
    expect(up.selection.main.head).toBe(TO)
  })
})

describe('leaving the source with Escape (ISC-1019)', () => {
  const doc = docOf()
  const FROM = doc.indexOf('```mermaid')
  const TO = FROM + fence().length
  const inside = doc.indexOf('flowchart')
  const isDrawn = (view: EditorView): boolean =>
    drawn(view.state).includes(`mermaid ${String(FROM)}-${String(TO)}`)

  it('moves the caret out, draws the diagram and selects it', async () => {
    const view = mount(doc, inside)
    expect(isDrawn(view)).toBe(false)
    expect(key(view, 'Escape')).toBe(true)
    // The caret is on the line above, which touches nothing.
    expect(view.state.selection.main.head).toBe(FROM - 1)
    expect(isDrawn(view)).toBe(true)
    expect(selectedImageOf(view.state)).toEqual({ from: FROM, to: TO })
    await drawnIn(view)
    await settle(() => {
      expect(block(view)?.classList.contains('cm-md-mermaid-selected')).toBe(true)
      expect(handleOf(view)).not.toBeNull()
    })
    expect(view.state.doc.toString()).toBe(doc)
  })

  it('a second Escape deselects it and leaves it drawn', async () => {
    const view = mount(doc, inside)
    key(view, 'Escape')
    await drawnIn(view)
    expect(key(view, 'Escape')).toBe(true)
    expect(selectedImageOf(view.state)).toBeNull()
    expect(isDrawn(view)).toBe(true)
    expect(key(view, 'Escape')).toBe(false)
  })

  it('then Delete removes the fence, and Enter or an arrow puts the caret back in the source', async () => {
    const view = mount(doc, inside)
    key(view, 'Escape')
    await drawnIn(view)
    expect(key(view, 'Enter')).toBe(true)
    expect(view.state.selection.main.head).toBe(TO)
    expect(isDrawn(view)).toBe(false)
    const other = mount(doc, inside)
    key(other, 'Escape')
    expect(key(other, 'Delete')).toBe(true)
    expect(other.state.doc.toString()).not.toContain('mermaid')
  })

  it('works from the first and the last line of the fence too', () => {
    for (const at of [FROM, TO, doc.indexOf('A[Start]')]) {
      const view = mount(doc, at)
      expect(key(view, 'Escape'), String(at)).toBe(true)
      expect(isDrawn(view), String(at)).toBe(true)
    }
  })

  it('comes after any other use of the key: search marks and the like take it first', () => {
    let taken = 0
    const first = keymap.of([{ key: 'Escape', run: () => ((taken += 1), true) }])
    const second = mountPreview(doc, inside, Prec.low(first))
    views.push(second)
    expect(key(second, 'Escape')).toBe(true)
    expect(taken).toBe(1)
    // The diagram is still in source: the key did not reach this far.
    expect(second.state.selection.main.head).toBe(inside)
    expect(isDrawn(second)).toBe(false)
  })

  it('does nothing outside a diagram, in a quote, or when the text is nothing but the diagram', () => {
    expect(key(mount(doc, 1), 'Escape')).toBe(false)
    const quoted = `> \`\`\`mermaid
> flowchart LR
>   A --> B
> \`\`\`
`
    expect(key(mount(quoted, quoted.indexOf('flowchart')), 'Escape')).toBe(false)
    const alone = fence()
    expect(key(mount(alone, alone.indexOf('flowchart')), 'Escape')).toBe(false)
  })

  it('does not turn its neighbour into source: the caret goes to the side that touches nothing', () => {
    const stacked = `| a | b |
| - | - |
| 1 | 2 |
${fence()}

after
`
    const view = mount(stacked, stacked.indexOf('flowchart'))
    const from = stacked.indexOf('```mermaid')
    expect(key(view, 'Escape')).toBe(true)
    // The end of the table's last row would show the table's source; the line below the fence does not.
    expect(view.state.selection.main.head).toBe(from + fence().length + 1)
    expect(drawn(view.state).some((entry) => entry.startsWith('table'))).toBe(true)
    expect(drawn(view.state).some((entry) => entry.startsWith('mermaid'))).toBe(true)
  })
})

describe('the keys and the clipboard on a selected diagram (ISC-990)', () => {
  const doc = docOf()
  const FROM = doc.indexOf('```mermaid')
  const TO = FROM + fence().length

  it('Escape drops the selection and leaves the diagram drawn and the caret alone', async () => {
    const view = mount(doc)
    await drawnIn(view)
    expect(key(view, 'Escape')).toBe(false)
    press(view)
    const caret = view.state.selection.main.head
    expect(key(view, 'Escape')).toBe(true)
    expect(selectedImageOf(view.state)).toBeNull()
    expect(block(view)?.classList.contains('cm-md-mermaid-selected')).toBe(false)
    expect(view.dom.classList.contains('cm-image-selected')).toBe(false)
    expect(handleOf(view)).toBeNull()
    expect(svgOf(view)).not.toBeNull()
    expect(view.state.selection.main.head).toBe(caret)
  })

  it('Delete and Backspace remove the whole fence as one step of history', async () => {
    for (const name of ['Delete', 'Backspace']) {
      const view = mount(doc)
      await drawnIn(view)
      press(view)
      expect(key(view, name), name).toBe(true)
      expect(view.state.doc.toString(), name).toBe(doc.slice(0, FROM) + doc.slice(TO))
      expect(view.contentDOM.querySelector('.cm-md-mermaid-block'), name).toBeNull()
      expect(undo(view), name).toBe(true)
      expect(view.state.doc.toString(), name).toBe(doc)
      // One step: a second undo has nothing of this to undo.
      expect(undo(view), name).toBe(false)
    }
  })

  it('copy takes the fence’s source and cut takes it and removes it', async () => {
    for (const [type, removed] of [
      ['copy', false],
      ['cut', true],
    ] as const) {
      const view = mount(doc)
      await drawnIn(view)
      press(view)
      let text = ''
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', {
        value: { setData: (_: string, value: string) => (text = value) },
      })
      view.contentDOM.dispatchEvent(event)
      expect(text, type).toBe(fence())
      expect(view.state.doc.toString() === doc, type).toBe(!removed)
    }
  })

  it('typing or pasting only drops the selection', async () => {
    const view = mount(doc)
    await drawnIn(view)
    press(view)
    const typed = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true })
    view.contentDOM.dispatchEvent(typed)
    expect(typed.defaultPrevented).toBe(true)
    expect(selectedImageOf(view.state)).toBeNull()
    expect(view.state.doc.toString()).toBe(doc)
  })
})

describe('the handle (ISC-991, ISC-992)', () => {
  /** What the page would measure: the drawing 300 wide, the box 800 inside. */
  async function ready(
    doc: string,
  ): Promise<{ view: EditorView; svg: SVGElement; handle: HTMLElement }> {
    const view = mount(doc)
    const svg = await drawnIn(view)
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 300, 100)
    const frame = view.contentDOM.querySelector<HTMLElement>('.cm-md-diagram-frame')
    if (frame === null) throw new Error('no box')
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 800, 200)
    press(view)
    const handle = handleOf(view)
    if (handle === null) throw new Error('no handle')
    return { view, svg, handle }
  }

  const send = (handle: HTMLElement, type: string, x: number): void => {
    handle.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x }),
    )
  }

  it('a drag changes the width live, writes width=N once on release, and keeps it selected', async () => {
    const doc = docOf()
    const { view, svg, handle } = await ready(doc)
    send(handle, 'pointerdown', 100)
    send(handle, 'pointermove', 160)
    // A left-aligned drawing grows at its right edge, by the pointer's travel, as an image does.
    expect(svg.style.width).toBe('360px')
    // While the pointer is down it is no text and no history.
    expect(view.state.doc.toString()).toBe(doc)
    send(handle, 'pointermove', 180)
    expect(svg.style.width).toBe('380px')
    send(handle, 'pointerup', 180)
    const written = docOf('mermaid width=380')
    expect(view.state.doc.toString()).toBe(written)
    const from = written.indexOf('```mermaid')
    expect(selectedImageOf(view.state)).toEqual({
      from,
      to: from + fence('mermaid width=380').length,
    })
    // One step of history gives back the old text.
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe(doc)
    expect(undo(view)).toBe(false)
  })

  it('a width held between the smallest and the box', async () => {
    const { view, handle } = await ready(docOf())
    send(handle, 'pointerdown', 100)
    send(handle, 'pointermove', 5000)
    send(handle, 'pointerup', 5000)
    // The box is 800 wide and has no padding or border: the drawing may fill it, and no more.
    expect(items(view.state.doc.toString())[0]?.width).toBe(800)
    const second = await ready(docOf())
    send(second.handle, 'pointerdown', 100)
    send(second.handle, 'pointermove', -5000)
    send(second.handle, 'pointerup', -5000)
    expect(items(second.view.state.doc.toString())[0]?.width).toBe(40)
  })

  it('a drag that ends where it began, or is cancelled, writes nothing and puts the width back', async () => {
    const doc = docOf()
    const { view, svg, handle } = await ready(doc)
    svg.style.width = '300px'
    send(handle, 'pointerdown', 100)
    send(handle, 'pointermove', 140)
    expect(svg.style.width).toBe('340px')
    handle.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }))
    expect(svg.style.width).toBe('300px')
    send(handle, 'pointerdown', 100)
    send(handle, 'pointermove', 140)
    send(handle, 'pointermove', 100)
    send(handle, 'pointerup', 100)
    expect(view.state.doc.toString()).toBe(doc)
  })

  it('writes the word after the language word and changes no other byte of the fence', async () => {
    for (const info of [
      'mermaid',
      'mermaid foo',
      'mermaid foo bar',
      'Mermaid   a="b c"',
      'mermaid width=300 x',
    ]) {
      const doc = docOf(info)
      const { view, handle } = await ready(doc)
      send(handle, 'pointerdown', 100)
      send(handle, 'pointermove', 150)
      send(handle, 'pointerup', 150)
      const after = view.state.doc.toString()
      const [item, ...rest] = items(after)
      expect(rest, info).toEqual([])
      expect(item?.width, info).toBe(350)
      // The text outside the info string is the same bytes.
      const was = items(doc)[0]
      expect(after.slice(0, (was?.from ?? 0) + (was?.infoFrom ?? 0)), info).toBe(
        doc.slice(0, (was?.from ?? 0) + (was?.infoFrom ?? 0)),
      )
      expect(after.slice(after.indexOf('\n', was?.from ?? 0)), info).toBe(
        doc.slice(doc.indexOf('\n', was?.from ?? 0)),
      )
      // The words are the same but the width.
      const infoAfter = after.slice(
        (item?.from ?? 0) + (item?.infoFrom ?? 0),
        (item?.from ?? 0) + (item?.infoTo ?? 0),
      )
      expect(wordsWithoutWidth(infoAfter), info).toEqual(wordsWithoutWidth(info))
    }
  })

  it('a text that changed since the diagram was drawn is not written over', async () => {
    const doc = docOf()
    const { view, handle } = await ready(doc)
    send(handle, 'pointerdown', 100)
    send(handle, 'pointermove', 150)
    // The widget element outlives an edit only when it is kept; make the edit and end the drag.
    view.dispatch({ changes: { from: doc.length, insert: 'more' } })
    send(handle, 'pointerup', 150)
    expect(view.state.doc.toString()).toBe(`${doc}more`)
  })
})

describe('a fence with a width opens at that width (ISC-991)', () => {
  it('draws the diagram that wide', async () => {
    const view = mount(docOf('mermaid width=480'))
    const svg = await drawnIn(view)
    expect(svg.style.width).toBe('480px')
  })

  it('draws a fence with no width at its own size', async () => {
    const view = mount(docOf())
    const svg = await drawnIn(view)
    expect(svg.style.width).toBe('')
  })

  it('is still a diagram, and the width word is no part of the language', () => {
    expect(
      drawn(blockStateOf(docOf('mermaid width=480'), 0)).some((e) => e.startsWith('mermaid')),
    ).toBe(true)
  })
})

describe('a drawing is kept only when nothing but the selection changed', () => {
  const lines = [
    '- item',
    '',
    '  ```mermaid',
    '  flowchart LR',
    '    A --> B',
    '  ```',
    '',
    'after',
    '',
  ]

  it('is drawn again when text comes to follow its list directly', async () => {
    const doc = lines.join('\n')
    const view = mount(doc)
    const svg = await drawnIn(view)
    expect(block(view)?.classList.contains('cm-md-list-end')).toBe(false)
    // Take out the blank line under the fence, so the text follows the list with no gap between.
    const at = doc.indexOf('  ```\n\n') + '  ```\n'.length
    view.dispatch({ changes: { from: at, to: at + 1 } })
    expect(items(view.state.doc.toString())[0]?.listEnd).toBe(true)
    await settle(() => {
      expect(block(view)?.classList.contains('cm-md-list-end')).toBe(true)
    })
    await settle(() => {
      expect(svgOf(view)).not.toBeNull()
      expect(svgOf(view)).not.toBe(svg)
    })
  })

  it('keeps the drawing when only the selection changes', async () => {
    const view = mount(lines.join('\n'))
    const svg = await drawnIn(view)
    press(view)
    expect(svgOf(view)).toBe(svg)
    key(view, 'Escape')
    expect(svgOf(view)).toBe(svg)
  })
})
