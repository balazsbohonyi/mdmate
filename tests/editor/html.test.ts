// @vitest-environment jsdom
/**
 * The setting editor.html and the tag reader and allowlist behind it (Phase 9.2, T21: ISC-1056 to
 * ISC-1059). Nothing is drawn from HTML yet at this step; what is checked is that the switch exists,
 * that every view follows it, and that the data the next steps draw from says what GitHub says.
 */
import { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createState, createView } from '@/editor/create'
import { htmlEnabled, refreshHtml } from '@/editor/html'
import {
  BLOCK_TAGS,
  DROPPED_WITH_CONTENT,
  INLINE_TAGS,
  VOID_TAGS,
  alignOf,
  isAllowedAttribute,
  isSupportedTag,
} from '@/editor/htmlAllowlist'
import { decodeEntities, readTag } from '@/editor/htmlTag'
import { SETTING_ROWS } from '@/features/settings/rows'
import { isToggleOn } from '@/features/settings/quick'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
import { DEFAULT_SETTINGS, resetSettings, settings } from '@/lib/settings'
import { SETTING_DEFS } from '@/lib/settingsFile'
import { mountPreview } from '../helpers/blocks'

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

describe('the setting editor.html (ISC-1056)', () => {
  it('is on by default, checked as a boolean, and a switch in the Editor category', () => {
    expect(DEFAULT_SETTINGS.editor.html).toBe(true)
    expect(settings.editor.html).toBe(true)
    const def = SETTING_DEFS['editor.html']
    expect(def.path).toEqual(['editor', 'html'])
    expect(def.check(false)).toEqual({ ok: true, value: false })
    expect(['yes', 1, null].map((value) => def.check(value).ok)).toEqual([false, false, false])
    const row = SETTING_ROWS.find((candidate) => candidate.key === 'editor.html')
    expect(row?.category).toBe('editor')
    expect(row?.control.kind).toBe('switch')
    expect(isToggleOn('editor.html')).toBe(true)
  })

  it('is carried by every open view, and by one made from a held state', () => {
    const one = mountPreview('a <mark>b</mark>', 0)
    const two = mountPreview('a <mark>b</mark>', 0)
    views.push(one, two)
    expect([htmlEnabled(one.state), htmlEnabled(two.state)]).toEqual([true, true])
    applySettingsText('{"editor": {"html": false}}')
    expect(isToggleOn('editor.html')).toBe(false)
    expect([htmlEnabled(one.state), htmlEnabled(two.state)]).toEqual([false, false])
    applySettingsText('{}')
    expect([htmlEnabled(one.state), htmlEnabled(two.state)]).toEqual([true, true])
  })

  it('reaches a tab that was not on show when the setting changed', async () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const first = createView(parent, createState('<mark>x</mark>', [], { preview: true }))
    const held = first.state
    first.destroy()
    applySettingsText('{"editor": {"html": false}}')
    expect(htmlEnabled(held)).toBe(true)
    const again = createView(parent, held)
    views.push(again)
    await Promise.resolve()
    await Promise.resolve()
    expect(htmlEnabled(again.state)).toBe(false)
  })

  it('draws nothing in a state that has no layer to ask', () => {
    expect(htmlEnabled(EditorState.create({ doc: '<mark>x</mark>' }))).toBe(false)
    refreshHtml()
  })
})

describe('reading one tag (ISC-1057)', () => {
  it('reads an opening tag, its attributes in lower case, the first of a repeated one, entities decoded', () => {
    const tag = readTag('<IMG SRC="a&amp;b.png" alt=\'x\' width=64 width="9" hidden>')
    expect(tag?.name).toBe('img')
    expect([tag?.closing, tag?.selfClosing]).toEqual([false, false])
    expect(tag?.attributes.get('src')).toBe('a&b.png')
    expect(tag?.attributes.get('alt')).toBe('x')
    expect(tag?.attributes.get('width')).toBe('64')
    expect(tag?.attributes.get('hidden')).toBe('')
    expect(tag?.spans.map((span) => span.name)).toEqual(['src', 'alt', 'width', 'width', 'hidden'])
  })

  it('reads a closing tag, a self-closing tag, and a tag that spans lines', () => {
    expect(readTag('</mark>')).toMatchObject({ name: 'mark', closing: true, selfClosing: false })
    expect(readTag('<br/>')).toMatchObject({ name: 'br', closing: false, selfClosing: true })
    expect(readTag('<br />')).toMatchObject({ name: 'br', selfClosing: true })
    expect(readTag('<div\n  align="center"\n>')?.attributes.get('align')).toBe('center')
  })

  it('reads nothing from what is not exactly one tag', () => {
    for (const text of [
      '',
      'mark',
      '<mark',
      'mark>',
      '<>',
      '< mark>',
      '<!-- note -->',
      '<!DOCTYPE html>',
      '<?php ?>',
      '<mark>text</mark>',
      '<a href="x>',
      '<a href=\'x"y>',
      '<a href="x"y>',
      '</mark class="x">',
      '</mark/>',
      '<mark ="x">',
    ])
      expect(readTag(text), text).toBeNull()
  })

  it('decodes the five named entities and numbers, and leaves what it does not know', () => {
    expect(decodeEntities('&lt;&gt;&amp;&quot;&apos;')).toBe('<>&"\'')
    expect(decodeEntities('&#65;&#x42;')).toBe('AB')
    expect(decodeEntities('&nbsp;&#0;&#1;&#xD800;&#x110000;')).toBe(
      '&nbsp;&#0;&#1;&#xD800;&#x110000;',
    )
  })
})

describe('what is drawn (ISC-1058)', () => {
  it('lists the inline tags GitHub keeps, with `u` added for Obsidian and VS Code', () => {
    for (const name of ['mark', 'kbd', 'sub', 'sup', 'ins', 'del', 's', 'strike', 'small', 'abbr'])
      expect(INLINE_TAGS.has(name), name).toBe(true)
    for (const name of ['b', 'i', 'em', 'strong', 'code', 'tt', 'q', 'cite', 'dfn', 'samp', 'var'])
      expect(INLINE_TAGS.has(name), name).toBe(true)
    expect(INLINE_TAGS.has('u')).toBe(true)
  })

  it('lists the layout tags, and keeps tables, lists and quotes out of this version', () => {
    for (const name of ['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'center', 'picture'])
      expect(BLOCK_TAGS.has(name), name).toBe(true)
    for (const name of ['details', 'summary', 'figure', 'figcaption'])
      expect(BLOCK_TAGS.has(name), name).toBe(true)
    for (const name of ['table', 'ul', 'ol', 'li', 'blockquote', 'pre', 'dl'])
      expect(isSupportedTag(name), name).toBe(false)
    for (const name of ['br', 'hr', 'img', 'wbr']) expect(VOID_TAGS.has(name), name).toBe(true)
  })

  it('has no tag in two lists, and none that is both drawn and dropped with its content', () => {
    for (const name of INLINE_TAGS) {
      expect(BLOCK_TAGS.has(name), name).toBe(false)
      expect(VOID_TAGS.has(name), name).toBe(false)
    }
    for (const name of BLOCK_TAGS) expect(VOID_TAGS.has(name), name).toBe(false)
    for (const name of DROPPED_WITH_CONTENT) expect(isSupportedTag(name), name).toBe(false)
    for (const name of ['script', 'style', 'iframe', 'object', 'embed', 'textarea'])
      expect(DROPPED_WITH_CONTENT.has(name), name).toBe(true)
  })

  it('allows the few attributes GitHub does, and never style, class, id or a handler', () => {
    expect(isAllowedAttribute('a', 'href')).toBe(true)
    expect(isAllowedAttribute('img', 'src')).toBe(true)
    expect(isAllowedAttribute('img', 'width')).toBe(true)
    expect(isAllowedAttribute('div', 'align')).toBe(true)
    expect(isAllowedAttribute('details', 'open')).toBe(true)
    expect(isAllowedAttribute('mark', 'title')).toBe(true)
    // Not on another tag.
    expect(isAllowedAttribute('mark', 'href')).toBe(false)
    expect(isAllowedAttribute('div', 'src')).toBe(false)
    expect(isAllowedAttribute('a', 'src')).toBe(false)
    for (const tag of [...INLINE_TAGS, ...BLOCK_TAGS, ...VOID_TAGS])
      for (const attribute of ['style', 'class', 'id', 'onclick', 'onerror', 'onload', 'target'])
        expect(isAllowedAttribute(tag, attribute), `${tag} ${attribute}`).toBe(false)
  })

  it('reads an align value as one of four words and nothing else', () => {
    expect(['left', 'CENTER', ' right ', 'justify'].map((value) => alignOf(value))).toEqual([
      'left',
      'center',
      'right',
      'justify',
    ])
    expect([undefined, '', 'middle', 'center;color:red', 'javascript:x'].map(alignOf)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ])
  })
})
