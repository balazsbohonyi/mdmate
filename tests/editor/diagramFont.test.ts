// @vitest-environment jsdom
/**
 * The setting `editor.diagramFont` (P9.2-T13, ISC-1038): the font a drawn diagram's text is set in, the
 * document's code font unless the owner picks the body font or the system monospace. It rides to the page
 * as `--doc-diagram-font` with the other document fonts, and Pele's `--pele-font` takes it. jsdom draws
 * nothing, so the look in the real window is the owner's to judge (ISC-1042).
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { documentFontVariables, FONT_VARIABLES, resetDocumentFonts } from '@/editor/documentFonts'
import { DIAGRAM_FONT_VARIABLES } from '@/editor/diagram'
import { rowsOf, SETTING_ROWS } from '@/features/settings/rows'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
import { FONT_PRESETS } from '@/lib/fontPresets'
import { DEFAULT_SETTINGS, resetSettings, settings } from '@/lib/settings'
import { SETTING_DEFS } from '@/lib/settingsFile'

beforeEach(() => {
  resetSettings()
  resetSettingsState()
  resetDocumentFonts()
})
afterEach(() => {
  resetSettings()
  resetSettingsState()
  resetDocumentFonts()
})

const variable = (): string | undefined => documentFontVariables()[FONT_VARIABLES.diagramFont]

describe('the setting editor.diagramFont (ISC-1038)', () => {
  it('is the code font by default, and takes only code, body and system', () => {
    expect(DEFAULT_SETTINGS.editor.diagramFont).toBe('code')
    expect(settings.editor.diagramFont).toBe('code')
    const def = SETTING_DEFS['editor.diagramFont']
    expect(def.path).toEqual(['editor', 'diagramFont'])
    expect(['code', 'body', 'system'].map((value) => def.check(value).ok)).toEqual([
      true,
      true,
      true,
    ])
    expect(['Code', 'mono', '', 1, null].map((value) => def.check(value).ok)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ])
  })

  it('has a dropdown row with the three options, Code font first', () => {
    const row = SETTING_ROWS.find((candidate) => candidate.key === 'editor.diagramFont')
    expect(row?.category).toBe('editor')
    expect(row?.control).toEqual({
      kind: 'choice',
      options: [
        { value: 'code', label: 'Code font' },
        { value: 'body', label: 'Body font' },
        { value: 'system', label: 'System' },
      ],
    })
  })

  it('sets --doc-diagram-font to the code stack, the body stack or the System preset body, live', () => {
    const root = document.documentElement
    const code = documentFontVariables()[FONT_VARIABLES.code]
    const body = documentFontVariables()[FONT_VARIABLES.body]
    applySettingsText('{}')
    expect(variable()).toBe(code)
    expect(root.style.getPropertyValue(FONT_VARIABLES.diagramFont)).toBe(code)
    applySettingsText('{"editor": {"diagramFont": "body"}}')
    expect(root.style.getPropertyValue(FONT_VARIABLES.diagramFont)).toBe(body)
    applySettingsText('{"editor": {"diagramFont": "system"}}')
    expect(root.style.getPropertyValue(FONT_VARIABLES.diagramFont)).toBe(
      FONT_PRESETS.system.body.stack,
    )
    applySettingsText('{}')
    expect(root.style.getPropertyValue(FONT_VARIABLES.diagramFont)).toBe(code)
  })

  it('follows the font preset: the code stack is the preset’s unless the owner wrote one', () => {
    applySettingsText('{"fonts": {"preset": "editorial"}}')
    expect(variable()).toBe(documentFontVariables()[FONT_VARIABLES.code])
    expect(variable()).toBe(FONT_PRESETS.editorial.code.stack)
    applySettingsText('{"fonts": {"preset": "editorial", "code": "Fira Code"}}')
    expect(variable()).toContain('"Fira Code"')
    expect(variable()).toBe(documentFontVariables()[FONT_VARIABLES.code])
  })

  it('is what Pele’s font is, in the page and in the panel', () => {
    const theme = readFileSync('src/editor/livePreview/blocks/theme.ts', 'utf8')
    expect(theme).toMatch(/'--pele-font': `var\(--doc-diagram-font, /)
    expect(DIAGRAM_FONT_VARIABLES['--pele-font']).toMatch(/^var\(--doc-diagram-font, /)
    expect(FONT_VARIABLES.diagramFont).toBe('--doc-diagram-font')
  })
})

describe('the Math, Mermaid & HTML group in the Editor settings (ISC-1039)', () => {
  it('holds the math, diagram and HTML rows, next to each other and last', () => {
    const rows = rowsOf('editor')
    const grouped = rows.filter((row) => row.group === 'Math, Mermaid & HTML').map((row) => row.key)
    expect(grouped).toEqual([
      'editor.math',
      'editor.mermaid',
      'editor.mermaidLivePreview',
      'editor.centerDiagrams',
      'editor.diagramFont',
      'editor.html',
    ])
    const first = rows.findIndex((row) => row.group === 'Math, Mermaid & HTML')
    expect(rows.slice(first).map((row) => row.key)).toEqual(grouped)
    expect(rows.slice(0, first).every((row) => row.group === undefined)).toBe(true)
  })
})
