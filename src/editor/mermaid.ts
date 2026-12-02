/**
 * Diagram drawing, as far as the editor's first bundle goes: the `editor.mermaid` switch every view
 * follows. Pele and DOMPurify load lazily, in `./diagram`, the first time a diagram is on the page.
 */
import { settings } from '@/lib/settings'
import { createViewSwitch } from './viewSwitch'

const mermaidSwitch = createViewSwitch(() => settings.editor.mermaid)

/** Says whether diagrams are drawn, carried by the state so every scan reads one answer. */
export const mermaidChanged = mermaidSwitch.changed

/** Whether `state` draws diagrams. False for a state without the layer. */
export const mermaidEnabled = mermaidSwitch.enabled

/** The switch and the tracking that keeps it current. */
export const mermaidSetting = mermaidSwitch.extension

/** Gives every view a transaction that carries the setting as it is now. */
export const refreshMermaid = mermaidSwitch.refresh
