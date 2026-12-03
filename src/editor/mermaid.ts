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

/** Counts the times every drawn diagram had to be drawn again; a widget made at another count is another widget. */
let drawEpoch = 0

/** The count a diagram widget is made at. */
export const currentDrawEpoch = (): number => drawEpoch

/**
 * Draws every diagram again. Pele measures its labels with the fonts the page has when it draws, and
 * the colours follow a theme through variables but the widths of the text do not follow a font, so a
 * change of the document fonts leaves labels that no longer fit their boxes until this is called.
 */
export function redrawDiagrams(): void {
  // With no diagram on a page there is nothing to draw again, and one made later is made at the new count.
  drawEpoch++
  if (onPage > 0) mermaidSwitch.refresh()
  for (const listener of redrawListeners) listener()
}

const redrawListeners = new Set<() => void>()

/** Calls `listener` whenever every diagram is to be drawn again (the preview panel, which is not an editor view). Returns the way to stop. */
export function onDiagramsRedraw(listener: () => void): () => void {
  redrawListeners.add(listener)
  return () => {
    redrawListeners.delete(listener)
  }
}

/** How many diagram widgets have an element on a page now. */
let onPage = 0

/** A diagram widget made its element (`1`) or lost it (`-1`). */
export function countDiagramOnPage(change: 1 | -1): void {
  onPage += change
}
