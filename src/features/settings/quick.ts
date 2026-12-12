import { settings } from '@/lib/settings'
import type { SettingKey, SettingValueMap } from '@/lib/settingsFile'
import { openSettingsTab } from '@/workbench/store'
import { pendingSettingChange, requestSettingChange } from './store'

/**
 * Changes a setting for something that is not the Settings screen: a palette command, a menu item
 * or a picker. With unsaved edits in the settings.json tab the store holds the change and asks a
 * question, and that question lives on the Settings screen, so the screen is shown rather than
 * leaving the command to do nothing with no word. Resolves to whether the change was written.
 * `after` runs once it is, now or when the question is answered.
 */
export async function changeSettingFromCommand<K extends SettingKey>(
  key: K,
  value: SettingValueMap[K],
  after?: () => Promise<unknown>,
): Promise<boolean> {
  const written = await requestSettingChange(key, value, after)
  if (!written && pendingSettingChange.value !== null) openSettingsTab()
  return written
}

/** The settings that are one plain on or off, and have a command that flips them. */
export type ToggleKey =
  | 'editor.wordWrap'
  | 'editor.lineNumbers'
  | 'editor.stickyHeadings'
  | 'editor.minimap'
  | 'editor.math'
  | 'editor.mermaid'
  | 'editor.mermaidLivePreview'
  | 'editor.centerDiagrams'
  | 'editor.html'
  | 'editor.limitContentWidth'

/** Whether a toggle is on now. Reads the live settings, so a computed or a command state follows it. */
export function isToggleOn(key: ToggleKey): boolean {
  switch (key) {
    case 'editor.wordWrap':
      return settings.editor.wordWrap
    case 'editor.lineNumbers':
      return settings.editor.lineNumbers
    case 'editor.stickyHeadings':
      return settings.editor.stickyHeadings
    case 'editor.minimap':
      return settings.editor.minimap
    case 'editor.math':
      return settings.editor.math
    case 'editor.mermaid':
      return settings.editor.mermaid
    case 'editor.mermaidLivePreview':
      return settings.editor.mermaidLivePreview
    case 'editor.centerDiagrams':
      return settings.editor.centerDiagrams
    case 'editor.html':
      return settings.editor.html
    case 'editor.limitContentWidth':
      return settings.editor.limitContentWidth
  }
}

/** Turns a toggle the other way round. */
export function flipSetting(key: ToggleKey): Promise<boolean> {
  return changeSettingFromCommand(key, !isToggleOn(key))
}
