import { ref } from 'vue'
import { focusActiveEditor } from '@/workbench/focus'

/** Whether the app menu in the title bar is open. The menu button and the Open Menu shortcut share it. */
export const menuOpen = ref(false)

/** Whether the shortcut opened the menu, which decides where the focus goes when it closes. */
let openedByKey = false

/** What had the focus when the shortcut opened the menu, so closing it can give the focus back there. */
let before: HTMLElement | null = null

/** Opens the app menu, or closes it when it is open (Ctrl+.). */
export function toggleMenu(): void {
  if (!menuOpen.value) {
    openedByKey = true
    before = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  // Closing keeps what opening said, so Ctrl+. twice also ends with the focus where it was.
  menuOpen.value = !menuOpen.value
}

/** The menu was opened with the pointer or a key on its button, not with the shortcut. */
export function openedByButton(): void {
  openedByKey = false
  before = null
}

/** True when the menu was opened with the shortcut: it then gives the focus back, not to the button. */
export function wasOpenedByKey(): boolean {
  return openedByKey
}

/**
 * Gives the focus back after a menu the shortcut opened: to what had it, when that is still on the
 * page and is not the page itself, else to the active editor.
 */
export function returnFocus(): void {
  const target = before
  before = null
  if (target?.isConnected === true && target !== document.body) target.focus()
  else focusActiveEditor()
}
