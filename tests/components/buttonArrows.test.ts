// @vitest-environment jsdom
/**
 * Left and Right move between the buttons of a question (ISC-859 in the popups, ISC-860 in the
 * bars), wrapping at the ends and skipping a disabled button. No other key gains a meaning
 * (ISC-861).
 */
import { describe, expect, it } from 'vitest'
import { moveButtonFocus } from '@/components/questionKeys'
import {
  flush,
  focused,
  focusedText,
  openBar,
  openPopup,
  press,
  useQuestionHarness,
  type BarName,
  type PopupName,
} from '../helpers/questions'

useQuestionHarness()

const POPUPS: Record<PopupName, string[]> = {
  delete: ['Cancel', 'Delete'],
  reset: ['Cancel', 'Reset all settings'],
  themeDelete: ['Cancel', 'Delete'],
  presetDelete: ['Cancel', 'Delete'],
}

const BARS: Record<BarName, string[]> = {
  close: ['Save', "Don't save", 'Cancel'],
  revert: ['Revert', 'Cancel'],
  conflict: ['Keep mine', 'Load theirs'],
  link: ['Open', 'Cancel'],
  saveFirst: ['Save', "Don't save", 'Cancel'],
  nameTaken: ['Replace', 'Keep both', 'Skip', 'Cancel'],
  updateLinks: ['Yes', 'No', 'Cancel'],
}

/** Walks right once around the buttons and one more, then left past the first. */
async function walk(box: HTMLElement, names: string[]): Promise<void> {
  const buttons = [...box.querySelectorAll('button')]
  expect(buttons.map((button) => button.textContent.trim())).toEqual(names)
  buttons[0]?.focus()
  for (let step = 1; step <= names.length; step++) {
    await press('ArrowRight')
    expect(focusedText()).toBe(names[step % names.length])
  }
  await press('ArrowLeft')
  expect(focusedText()).toBe(names.at(-1))
}

describe('ISC-859: the popup questions', () => {
  it.each(Object.entries(POPUPS))('%s: Left and Right move and wrap', async (name, buttons) => {
    await walk(await openPopup(name as PopupName), buttons)
  })
})

describe('ISC-860: the question bars', () => {
  it.each(Object.entries(BARS))('%s: Left and Right move and wrap', async (name, buttons) => {
    await walk(await openBar(name as BarName), buttons)
  })
})

describe('ISC-859: a disabled button', () => {
  it('is passed over', async () => {
    const box = document.createElement('div')
    box.innerHTML = '<button>a</button><button disabled>b</button><button>c</button>'
    box.addEventListener('keydown', moveButtonFocus)
    document.body.append(box)
    box.querySelector('button')?.focus()
    await press('ArrowRight')
    expect(focusedText()).toBe('c')
    await press('ArrowRight')
    expect(focusedText()).toBe('a')
  })
})

describe('ISC-861: other keys and the checkbox', () => {
  it('Up, Down, Home, End and modified arrows move nothing', async () => {
    const box = await openBar('close')
    box.querySelector('button')?.focus()
    for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Tab', 'Enter']) {
      const event = await press(key)
      expect(focusedText(), key).toBe('Save')
      expect(event.defaultPrevented, key).toBe(false)
    }
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const) {
      const event = await press('ArrowRight', { [modifier]: true })
      expect(focusedText(), modifier).toBe('Save')
      expect(event.defaultPrevented, modifier).toBe(false)
    }
  })

  it('the arrows do nothing on the Apply to all checkbox', async () => {
    const box = await openBar('nameTaken')
    const check = box.querySelector<HTMLInputElement>('[data-apply-all]')
    expect(check).not.toBeNull()
    check?.focus()
    for (const key of ['ArrowRight', 'ArrowLeft']) {
      const event = await press(key)
      await flush()
      expect(focused()).toBe(check)
      expect(event.defaultPrevented).toBe(false)
    }
  })
})
