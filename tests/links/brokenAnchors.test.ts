// @vitest-environment jsdom
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BROKEN_HINT,
  brokenLinks,
  CHECK_DELAY_MS,
  LinkStatus,
  linkStatus,
  missingHeadingHint,
} from '@/editor/brokenLinks'
import { createState } from '@/editor/create'
import { livePreview } from '@/editor/livePreview'

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('ISC-1755 & ISC-1756: broken #anchor checking in editor and tables', () => {
  const views: EditorView[] = []
  afterEach(() => {
    for (const view of views.splice(0)) view.destroy()
  })

  function mount(
    doc: string,
    check: (hrefs: readonly string[]) => Promise<readonly (boolean | string | null)[]>,
    preview = false,
  ) {
    const status = new LinkStatus(check)
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({
      state: createState(doc, [
        linkStatus.of(status),
        brokenLinks(),
        ...(preview ? [livePreview()] : []),
      ]),
      parent,
    })
    ensureSyntaxTree(view.state, view.state.doc.length, 5000)
    views.push(view)
    return { view, status }
  }

  it('marks missing same-file #slug links with specific hint and clears when heading is added', async () => {
    const doc = [
      '# Intro',
      '',
      '## Setup',
      '',
      '## Setup',
      '',
      'Valid [one](#setup) [two](#setup-1) and broken [bad](#missing-part).',
    ].join('\n')
    const { view } = mount(doc, (hrefs) => Promise.resolve(hrefs.map(() => false)))
    await wait(CHECK_DELAY_MS + 60)

    const broken = [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-link-broken')]
    expect(broken.map((el) => el.textContent)).toEqual(['[bad](#missing-part)'])
    expect(broken[0]?.dataset.hint).toBe(missingHeadingHint('missing-part'))

    // Adding the missing heading clears the broken mark automatically.
    view.dispatch({
      changes: { from: view.state.doc.length, insert: '\n\n## Missing Part\n' },
    })
    await wait(CHECK_DELAY_MS + 60)
    expect(view.contentDOM.querySelectorAll('.cm-md-link-broken').length).toBe(0)
  })

  it('shows distinct hints for missing files vs missing cross-file headings, keeping #L suffixes valid', async () => {
    const doc =
      'See [gone](gone.md), [bad](api.md#nope), [good](api.md#endpoints), and [line](api.md#L12).'
    const { view } = mount(doc, (hrefs) =>
      Promise.resolve(
        hrefs.map((href) => {
          if (href === 'gone.md') return BROKEN_HINT
          if (href === 'api.md#nope') return missingHeadingHint('nope')
          return null
        }),
      ),
    )
    await wait(CHECK_DELAY_MS + 60)

    const broken = [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-link-broken')]
    expect(broken.map((el) => [el.textContent, el.dataset.hint])).toEqual([
      ['[gone](gone.md)', 'Missing file'],
      ['[bad](api.md#nope)', 'Missing heading #nope'],
    ])
  })

  it('marks broken same-file and cross-file #anchor links inside rendered GFM tables', async () => {
    const doc = [
      '# Top',
      '',
      '| Link | Target |',
      '| --- | --- |',
      '| [ok](#top) | [bad](#nope) |',
      '| [file](api.md#missing) | [line](api.md#L5) |',
      '',
      'Tail line.',
    ].join('\n')
    const { view } = mount(
      doc,
      (hrefs) =>
        Promise.resolve(
          hrefs.map((href) => (href === 'api.md#missing' ? missingHeadingHint('missing') : null)),
        ),
      true,
    )
    // Put caret on tail line so table renders as widget.
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    await wait(CHECK_DELAY_MS + 60)

    const tableBroken = [
      ...view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-table .cm-md-link-broken'),
    ]
    expect(tableBroken.map((el) => [el.textContent, el.dataset.hint])).toEqual([
      ['bad', 'Missing heading #nope'],
      ['file', 'Missing heading #missing'],
    ])
  })
})
