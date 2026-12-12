/**
 * Where the preview panel was left, in the window's pixels (P9.2-T9). Apart from the panel's store so
 * the session can keep it without importing the settings, which import the documents.
 */
import { computed, shallowRef } from 'vue'
import { isRect, type PanelRect } from './geometry'

const placed = shallowRef<PanelRect | null>(null)

/** The place the panel was left at, or null until it has been placed. */
export const panelRect = computed(() => placed.value)

/** Remembers where the panel is, to open it there again. */
export function setPanelRect(rect: PanelRect | null): void {
  placed.value = rect
}

/** Restores the place from a saved session: a rectangle of numbers, or nothing. */
export function restorePanelRect(value: unknown): void {
  placed.value = isRect(value) ? { ...value } : null
}
