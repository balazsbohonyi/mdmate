// @vitest-environment jsdom
/**
 * While the scrollbar is pressed the document keeps the height it had at the press, so the thumb
 * stays under the pointer (P9.1-T68). The browser's own part of that is checked in the real app;
 * these tests pin when the height is held and that it is always let go.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { EditorView } from '@codemirror/view'
import { createState, createView } from '@/editor/create'

const HELD = 'data-height-held'
const WIDTH = 850
const HEIGHT = 5002268.5

let view: EditorView | undefined
afterEach(() => {
  view?.destroy()
  view = undefined
  document.body.replaceChildren()
})

function editor(): EditorView {
  view = createView(document.body, createState('text\n'))
  // jsdom lays nothing out, so the two sizes the press reads are given.
  Object.defineProperty(view.scrollDOM, 'clientWidth', { value: WIDTH })
  view.contentDOM.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT)
  return view
}

function press(target: Element, offsetX: number, button = 0): void {
  const event = new MouseEvent('mousedown', { bubbles: true, button, buttons: 1 })
  Object.defineProperty(event, 'offsetX', { value: offsetX })
  target.dispatchEvent(event)
}

const held = (v: EditorView): string | null =>
  v.scrollDOM.hasAttribute(HELD) ? v.scrollDOM.style.getPropertyValue('--held-height') : null

describe('the height under a pressed scrollbar', () => {
  it('is held from a press on the vertical scrollbar', () => {
    const v = editor()
    press(v.scrollDOM, WIDTH + 5)
    expect(held(v)).toBe(`${String(HEIGHT)}px`)
  })

  it('is not held by a press beside the scrollbar, outside the scroller, or with another button', () => {
    const v = editor()
    press(v.scrollDOM, WIDTH - 1)
    press(v.dom, WIDTH + 5)
    press(v.scrollDOM, WIDTH + 5, 2)
    expect(held(v)).toBeNull()
  })

  it.each([
    ['the button is let go', () => window.dispatchEvent(new MouseEvent('mouseup'))],
    ['the pointer is cancelled', () => window.dispatchEvent(new Event('pointercancel'))],
    ['the window loses focus', () => window.dispatchEvent(new Event('blur'))],
    ['the page is hidden', () => document.dispatchEvent(new Event('visibilitychange'))],
    [
      'the pointer moves with no button down',
      () => window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 })),
    ],
  ])('is let go when %s', (_, end) => {
    const v = editor()
    press(v.scrollDOM, WIDTH + 5)
    end()
    expect(held(v)).toBeNull()
    expect(v.scrollDOM.style.getPropertyValue('--held-height')).toBe('')
  })

  it('stays held while the pointer moves with the button down', () => {
    const v = editor()
    press(v.scrollDOM, WIDTH + 5)
    window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1 }))
    expect(held(v)).not.toBeNull()
  })

  it('is let go when the extension goes, as when another tab takes the view', () => {
    const v = editor()
    press(v.scrollDOM, WIDTH + 5)
    v.setState(createState('another\n'))
    expect(held(v)).toBeNull()
  })

  it('is read afresh at the next press', () => {
    const v = editor()
    press(v.scrollDOM, WIDTH + 5)
    window.dispatchEvent(new MouseEvent('mouseup'))
    v.contentDOM.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, 900)
    press(v.scrollDOM, WIDTH + 5)
    expect(held(v)).toBe('900px')
  })

  it('is held for the pressed view only', () => {
    const first = editor()
    const second = createView(document.body, createState('text\n'))
    press(first.scrollDOM, WIDTH + 5)
    expect(second.scrollDOM.hasAttribute(HELD)).toBe(false)
    second.destroy()
  })
})
