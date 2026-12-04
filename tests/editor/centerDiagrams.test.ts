// @vitest-environment jsdom
/**
 * The setting `editor.centerDiagrams` (P9.2-T12, ISC-1029): off by default, a switch in the Editor
 * category, and, once on, a custom property that puts a drawn diagram in the middle of its row. jsdom
 * draws nothing, so the rules are read as text and the setting from the property it sets; the look in
 * the real window is the owner's claim (ISC-1033).
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FONT_VARIABLES, resetDocumentFonts } from '@/editor/documentFonts'
import { SETTING_ROWS } from '@/features/settings/rows'
import { applySettingsText, resetSettingsState } from '@/features/settings/store'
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

describe('the setting editor.centerDiagrams (ISC-1029)', () => {
  it('is off by default, checked as a boolean, and a switch in the Editor category', () => {
    expect(DEFAULT_SETTINGS.editor.centerDiagrams).toBe(false)
    expect(settings.editor.centerDiagrams).toBe(false)
    const def = SETTING_DEFS['editor.centerDiagrams']
    expect(def.path).toEqual(['editor', 'centerDiagrams'])
    expect([true, false].map((value) => def.check(value).ok)).toEqual([true, true])
    expect(['true', 1, null].map((value) => def.check(value).ok)).toEqual([false, false, false])
    const row = SETTING_ROWS.find((candidate) => candidate.key === 'editor.centerDiagrams')
    expect(row?.category).toBe('editor')
    expect(row?.control.kind).toBe('switch')
  })

  it('reaches the page as --doc-diagram-align, flex-start when off and center when on, live', () => {
    const root = document.documentElement
    applySettingsText('{}')
    expect(root.style.getPropertyValue(FONT_VARIABLES.diagramAlign)).toBe('flex-start')
    applySettingsText('{"editor": {"centerDiagrams": true}}')
    expect(settings.editor.centerDiagrams).toBe(true)
    expect(root.style.getPropertyValue(FONT_VARIABLES.diagramAlign)).toBe('center')
    applySettingsText('{}')
    expect(root.style.getPropertyValue(FONT_VARIABLES.diagramAlign)).toBe('flex-start')
  })

  it('is what the drawing and the overlay line up by, and falls back to the left without it', () => {
    // A checkout on Windows may have CRLF line ends (CI does); the source is read as if it had LF.
    const theme = readFileSync('src/editor/livePreview/blocks/theme.ts', 'utf8').replaceAll(
      '\r\n',
      '\n',
    )
    expect(FONT_VARIABLES.diagramAlign).toBe('--doc-diagram-align')
    expect(theme).toContain(
      "justifyContent: 'var(--doc-diagram-align, flex-start)',\n    overflow: 'hidden',",
    )
    expect(theme).toMatch(
      /'\.cm-md-diagram-chrome': \{[^}]*justifyContent: 'var\(--doc-diagram-align, flex-start\)'/,
    )
  })
})
