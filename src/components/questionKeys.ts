/**
 * The keyboard of the app's questions, popups and bars alike: Left and Right move between the
 * buttons, and a bar the user opened takes the keyboard on the button it names.
 */
import type { Directive } from 'vue'

/**
 * A `keydown` handler for the element that holds a question's buttons. Left and Right move the
 * focus to the button before or after, wrap at the ends and pass over a disabled one. It acts only
 * when a button has the focus, so a checkbox beside the buttons keeps its keys, and a key pressed
 * with a modifier is left to the app.
 */
export function moveButtonFocus(event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const box = event.currentTarget
  if (!(box instanceof HTMLElement)) return
  const buttons = [...box.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  const at = buttons.findIndex((button) => button === event.target)
  if (at < 0) return
  event.preventDefault()
  event.stopPropagation()
  const step = event.key === 'ArrowRight' ? 1 : -1
  buttons[(at + step + buttons.length) % buttons.length]?.focus()
}

/**
 * A focus the user sees. Code that moves the focus right after a mouse click leaves the button
 * unmarked, and then nothing says what Enter will press.
 */
const SHOWN: FocusOptions & { readonly focusVisible: boolean } = { focusVisible: true }

/** Puts the keyboard on a question's button and marks it. */
export function focusAnswer(button: HTMLElement | null | undefined): void {
  button?.focus(SHOWN)
}

/**
 * An `open-auto-focus` handler for a popup question: it starts on Cancel, marked. The dialog puts
 * the focus there by itself, unmarked when the mouse opened it, and a focus on the button that
 * already has it changes nothing, so the button gives it up first.
 */
export function showStartingCancel(event: Event): void {
  const popup = event.target
  if (!(popup instanceof HTMLElement)) return
  event.preventDefault()
  setTimeout(() => {
    const cancel = popup.querySelector<HTMLElement>('[data-slot="alert-dialog-cancel"]')
    cancel?.blur()
    focusAnswer(cancel)
  }, 0)
}

/** The questions that have had the keyboard, so a bar drawn again for one does not take it again. */
const given = new WeakSet()

/** The button that last started a question, and when it did. */
let latest: { readonly element: HTMLElement; readonly at: number } | null = null
/** How long after a question opens the menu that asked it may still be closing. */
const MENU_CLOSE_MS = 1000

function give(element: HTMLElement, question: object | null): void {
  if (question === null || given.has(question)) return
  given.add(question)
  latest = { element, at: performance.now() }
  // A tick later: the editor takes the focus in the render that shows the question's tab, and a
  // menu that asked hands it back to its button as it closes. The question comes after both.
  setTimeout(() => {
    if (element.isConnected) focusAnswer(element)
  }, 0)
}

/**
 * A `close-auto-focus` handler for a menu whose entries open question bars. A menu hands the focus
 * back as it closes, which would take it from the question it has just asked.
 */
export function keepQuestionFocus(event: Event): void {
  if (latest?.element.isConnected !== true) return
  if (performance.now() - latest.at > MENU_CLOSE_MS) return
  event.preventDefault()
  focusAnswer(latest.element)
}

/**
 * `v-asked-focus="question"` on the button a question starts on: it takes the focus once for each
 * question object, when the question is first drawn or when a new one takes its place.
 */
export const vAskedFocus: Directive<HTMLElement, object | null> = {
  mounted: (element, binding) => {
    give(element, binding.value)
  },
  updated: (element, binding) => {
    if (binding.value !== binding.oldValue) give(element, binding.value)
  },
}
