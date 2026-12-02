// @vitest-environment jsdom
/**
 * Where the keyboard is when a question opens and after it is answered: on the button the claim
 * names (ISC-862), with Escape as Cancel in the pane bars (ISC-863), never taken by the disk
 * conflict bar (ISC-864), back in the editor after a bar over it (ISC-865), and back on the
 * control that asked after the save settings question (ISC-867).
 */
import { describe, expect, it, vi } from 'vitest'
import { keepQuestionFocus } from '@/components/questionKeys'
import { documentOfTab, pendingClose, pendingRevert, requestRevert } from '@/documents/store'
import { pendingLink } from '@/documents/links'
import { pendingSettingChange } from '@/features/settings/store'
import { copyPrompt } from '@/features/tree/ops'
import { editorFocusRequest } from '@/workbench/focus'
import {
  button,
  flush,
  focused,
  focusedText,
  host,
  openBar,
  openPopup,
  openTab,
  press,
  typeInto,
  useQuestionHarness,
  type BarName,
  type PopupName,
} from '../helpers/questions'

useQuestionHarness()

describe('ISC-862: the button that has the keyboard', () => {
  it.each<[BarName, string]>([
    ['close', 'Save'],
    ['revert', 'Cancel'],
    ['link', 'Cancel'],
    ['saveFirst', 'Save'],
    ['nameTaken', 'Keep both'],
    ['updateLinks', 'Yes'],
  ])('%s opens on %s', async (name, start) => {
    const box = await openBar(name)
    expect(focusedText()).toBe(start)
    expect(box.contains(focused())).toBe(true)
  })

  it.each<PopupName>(['delete', 'reset', 'themeDelete', 'presetDelete'])(
    'the %s popup opens on Cancel',
    async (name) => {
      const box = await openPopup(name)
      expect(focusedText()).toBe('Cancel')
      expect(box.contains(focused())).toBe(true)
    },
  )

  // A browser marks no focus that code moves right after a mouse click unless it is asked to,
  // and an unmarked button does not tell what Enter will press.
  it.each<BarName>(['close', 'revert', 'link', 'saveFirst', 'nameTaken', 'updateLinks'])(
    '%s asks for the focus to be shown',
    async (name) => {
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      await openBar(name)
      const last = focus.mock.contexts.lastIndexOf(focused())
      expect(focus.mock.calls[last]?.[0]).toEqual({ focusVisible: true })
      focus.mockRestore()
    },
  )

  it.each<PopupName>(['delete', 'reset', 'themeDelete', 'presetDelete'])(
    'the %s popup asks for the focus to be shown',
    async (name) => {
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      await openPopup(name)
      const last = focus.mock.contexts.lastIndexOf(focused())
      expect(focusedText()).toBe('Cancel')
      expect(focus.mock.calls[last]?.[0]).toEqual({ focusVisible: true })
      focus.mockRestore()
    },
  )

  it('each next taken name starts on Keep both again', async () => {
    const box = await openBar('nameTaken')
    button(box, 'Skip').focus()
    button(box, 'Skip').click()
    await flush()
    expect(copyPrompt.value?.answers).toHaveLength(1)
    expect(focusedText()).toBe('Keep both')
  })
})

describe('ISC-862: a menu that asked and then closes', () => {
  it('leaves the keyboard on the question instead of handing it back', async () => {
    const before = document.createElement('input')
    document.body.append(before)
    await openBar('close')
    // What a closing menu does: it asks whether it may give the focus back, then does.
    const event = new Event('closeAutoFocus', { cancelable: true })
    before.focus()
    keepQuestionFocus(event)
    expect(event.defaultPrevented).toBe(true)
    expect(focusedText()).toBe('Save')
  })
})

describe('ISC-863: Escape cancels a pane bar', () => {
  it.each<[BarName, () => unknown]>([
    ['close', () => pendingClose.value],
    ['revert', () => pendingRevert.value],
    ['link', () => pendingLink.value],
    ['saveFirst', () => pendingSettingChange.value],
  ])('%s', async (name, pending) => {
    await openBar(name)
    expect(pending()).not.toBeNull()
    await press('Escape')
    await flush()
    expect(pending()).toBeNull()
    expect(host().opened).toEqual([])
  })

  it('keeps the edits of the tab it was asked about', async () => {
    await openBar('close')
    const tab = pendingClose.value?.tabId ?? ''
    await press('Escape')
    await flush()
    expect(documentOfTab(tab)?.dirty).toBe(true)
  })
})

describe('ISC-864: the disk conflict bar', () => {
  it('takes no focus when it appears', async () => {
    const typing = document.createElement('input')
    document.body.append(typing)
    typing.focus()
    await openBar('conflict')
    expect(focused()).toBe(typing)
  })
})

describe('ISC-865: the focus goes back to the editor', () => {
  it.each<[BarName, string]>([
    ['close', 'Cancel'],
    ['revert', 'Cancel'],
    ['revert', 'Revert'],
    ['link', 'Cancel'],
    ['conflict', 'Keep mine'],
    ['conflict', 'Load theirs'],
  ])('%s answered with %s', async (name, answer) => {
    const box = await openBar(name)
    const before = editorFocusRequest.value
    button(box, answer).focus()
    button(box, answer).click()
    await flush()
    expect(editorFocusRequest.value).toBe(before + 1)
  })

  it('also while another bar of the tab still waits', async () => {
    const box = await openBar('close')
    const tab = pendingClose.value?.tabId ?? ''
    typeInto(tab, 'more')
    await requestRevert()
    await flush()
    const before = editorFocusRequest.value
    const revert = box.parentElement?.querySelector<HTMLElement>('[data-testid="revert-confirm"]')
    if (revert == null) throw new Error('no revert bar')
    button(revert, 'Cancel').click()
    await flush()
    expect(editorFocusRequest.value).toBe(before + 1)
  })

  it('does not ask for it when the tab closes', async () => {
    const box = await openBar('close')
    const before = editorFocusRequest.value
    button(box, "Don't save").click()
    await flush()
    expect(editorFocusRequest.value).toBe(before)
  })

  it('does not ask for it when the answer came while another tab is shown', async () => {
    const box = await openBar('revert')
    await openTab('/work/other.md')
    const before = editorFocusRequest.value
    button(box, 'Cancel').click()
    await flush()
    expect(editorFocusRequest.value).toBe(before)
  })
})

describe('ISC-867: the focus goes back to the control that asked', () => {
  it.each(['Save', "Don't save", 'Cancel'])('after %s', async (answer) => {
    const box = await openBar('saveFirst')
    button(box, answer).focus()
    button(box, answer).click()
    await flush()
    expect(pendingSettingChange.value).toBeNull()
    expect(focused()?.getAttribute('data-asker')).toBe('')
  })
})
