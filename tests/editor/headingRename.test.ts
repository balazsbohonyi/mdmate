// @vitest-environment jsdom
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { createState } from '@/editor/create'
import { headingAtCaret, previewHeadingSlug } from '@/editor/headingRename'
import { readingEffect, readingSlot } from '@/editor/readingView'

describe('ISC-1764: headingAtCaret detection for ATX and Setext headings', () => {
  it('detects ATX headings (with and without closing hashes) and preserves prefixes', () => {
    const doc = '# Top Title\n\n## **Setup** ##\n\nBody text.\n\n## Setup\n'
    const state = createState(doc)

    const h1 = headingAtCaret(state, 3)
    expect(h1).toEqual({
      line: 1,
      level: 1,
      kind: 'atx',
      textFrom: 2,
      textTo: '# Top Title'.length,
      rawText: 'Top Title',
      renderedText: 'Top Title',
      slug: 'top-title',
    })

    const h2Pos = doc.indexOf('**Setup**') + 2
    const h2 = headingAtCaret(state, h2Pos)
    expect(h2?.kind).toBe('atx')
    expect(h2?.rawText).toBe('**Setup**')
    expect(h2?.renderedText).toBe('Setup')
    expect(h2?.slug).toBe('setup')

    // Duplicate heading gets `-1` slug.
    const dupPos = doc.lastIndexOf('Setup') + 1
    expect(headingAtCaret(state, dupPos)?.slug).toBe('setup-1')

    // Non-heading body line returns null.
    expect(headingAtCaret(state, doc.indexOf('Body text'))).toBeNull()
  })

  it('detects Setext headings from either the text line or the underline line', () => {
    const doc = 'Architecture Notes\n==================\n\nSubheading\n----------\n'
    const state = createState(doc)

    const onText = headingAtCaret(state, 4)
    expect(onText).toMatchObject({
      line: 1,
      level: 1,
      kind: 'setext',
      rawText: 'Architecture Notes',
      slug: 'architecture-notes',
    })

    const onUnderline = headingAtCaret(state, doc.indexOf('====') + 2)
    expect(onUnderline?.line).toBe(1)
    expect(onUnderline?.rawText).toBe('Architecture Notes')
  })

  it('returns null inside fenced code, frontmatter, Reading view, and read-only states', () => {
    const doc = '---\ntitle: Test\n---\n\n```md\n# Fake Heading\n```\n\n# Real Heading\n'
    const state = createState(doc, [readingSlot()])
    expect(headingAtCaret(state, doc.indexOf('Fake Heading'))).toBeNull()
    expect(headingAtCaret(state, doc.indexOf('title:'))).toBeNull()

    const realPos = doc.indexOf('Real Heading')
    expect(headingAtCaret(state, realPos)?.slug).toBe('real-heading')

    const eff = readingEffect(state, true)
    const reading = eff === null ? state : state.update({ effects: eff }).state
    expect(headingAtCaret(reading, realPos)).toBeNull()

    const ro = createState('# Locked\n', [EditorState.readOnly.of(true)])
    expect(headingAtCaret(ro, 3)).toBeNull()
    expect(previewHeadingSlug('**New** Name')).toBe('new-name')
  })
})
