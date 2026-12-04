// @vitest-environment jsdom
/**
 * The fixture note `tests/fixtures/html-gallery.md` (Phase 9.2, T25: ISC-1083): a README-style header,
 * inline tags, a block of tags, folds, a list item, and a hostile block, to be looked at in the real
 * window. The test scans all of it (a jsdom view draws only the first lines) and builds each block's
 * widget, and checks what must hold whatever it looks like: the blocks that can be drawn are, the
 * ones that cannot stay source, and nothing hostile reaches the page.
 */
import { readFileSync } from 'node:fs'
import type { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { htmlSetting } from '@/editor/html'
import { imageContext, scanBlocks } from '@/editor/livePreview/blocks'
import { HtmlBlockWidget } from '@/editor/livePreview/blocks/htmlBlock'
import { resetSettings } from '@/lib/settings'
import { blockStateOf, mountPreview } from '../helpers/blocks'

const text = readFileSync('tests/fixtures/html-gallery.md', 'utf8').replace(/\r\n/g, '\n')
const views: EditorView[] = []
afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.replaceChildren()
  resetSettings()
})

const context = imageContext.of({
  folder: () => '/notes/docs',
  boundary: () => null,
  url: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
})

/** Every HTML block of the note, built into elements, with its source. */
function pages(): { source: string; dom: HTMLElement }[] {
  const view = mountPreview('x', 0, [context])
  views.push(view)
  const state = blockStateOf(text, text.length, [htmlSetting, context])
  return scanBlocks(state, [{ from: 0, to: text.length }]).flatMap((item) =>
    item.kind === 'html'
      ? [{ source: item.source, dom: new HtmlBlockWidget(item).toDOM(view) }]
      : [],
  )
}

describe('the HTML gallery fixture (ISC-1083)', () => {
  it('draws the header, the tag block, both folds, the list block and the hostile block', () => {
    const found = pages()
    expect(found).toHaveLength(7)
    expect(found[0]?.dom.querySelector('h1')?.textContent).toBe('HTML gallery')
    expect(
      found.flatMap(({ dom }) => Array.from(dom.querySelectorAll('details')).map((d) => d.open)),
    ).toEqual([false, true])
    expect(found.some(({ dom }) => dom.classList.contains('cm-md-table-indented'))).toBe(true)
  })

  it('leaves the split div, the table block and the split fold as source', () => {
    const sources = pages().map(({ source }) => source)
    for (const stays of ['Some Markdown', '<table>', 'Split fold'])
      expect(
        sources.some((source) => source.includes(stays)),
        stays,
      ).toBe(false)
  })

  it('lets nothing hostile reach the page', () => {
    const hostile = pages().find(({ source }) => source.includes('onclick'))
    expect(hostile).toBeDefined()
    const dom = hostile?.dom
    for (const bad of [
      'script',
      'iframe',
      '[onclick]',
      '[onerror]',
      '[srcset]',
      '[href]',
      '[data-href]',
    ])
      expect(dom?.querySelector(bad), bad).toBeNull()
    expect(dom?.textContent).toContain('a link that goes nowhere')
    expect(dom?.querySelector('.cm-md-link')).toBeNull()
    expect(dom?.textContent).not.toContain('alert')
    expect(dom?.querySelector<HTMLElement>('p')?.style.color ?? '').toBe('')
  })
})
