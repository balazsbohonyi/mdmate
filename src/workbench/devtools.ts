/**
 * Toggle Developer Tools and F12. The window belongs to the web view and can close by its own
 * button, or by F12 pressed inside it, so both commands ask the host whether it is open at the
 * moment they run. Turning the `devtools` setting off closes it in the host, and nothing here or
 * there opens it on its own.
 */
import { ref } from 'vue'
import { describe } from '@/documents/store'
import { changeSettingFromCommand } from '@/features/settings/quick'
import { settledRuntime } from '@/features/settings/store'
import { settings } from '@/lib/settings'
import { getHost } from '@/platform'
import { reportError } from '@/shell/toasts'

/** Whether the window was open when last looked at: what the menu and the palette show. */
const shown = ref(false)

export const devtoolsShown = (): boolean => shown.value

export function resetDevtools(): void {
  shown.value = false
}

/** Looks at the window again, for a menu or a palette that is about to show On or Off. */
export async function refreshDevtools(): Promise<void> {
  try {
    shown.value = await (await getHost()).devtoolsShown()
  } catch (error) {
    reportError(`Could not look for the developer tools: ${describe(error)}`)
  }
}

async function open(): Promise<void> {
  // The host refuses until it has heard that the setting is on.
  await settledRuntime()
  await (await getHost()).devtoolsOpen()
  shown.value = true
}

async function close(): Promise<void> {
  await (await getHost()).devtoolsClose()
  shown.value = false
}

/** F12: opens the window or closes it, and leaves the setting as it is. */
export async function openOrCloseDevtools(): Promise<void> {
  await ((await (await getHost()).devtoolsShown()) ? close() : open())
}

/**
 * Toggle Developer Tools: the setting and the window together. With unsaved `settings.json` edits
 * both wait for the answer to the question, and Cancel leaves both as they were.
 */
export async function toggleDevtools(): Promise<void> {
  if (await (await getHost()).devtoolsShown()) {
    if (settings.devtools) await changeSettingFromCommand('devtools', false, close)
    else await close()
  } else if (settings.devtools) await open()
  else await changeSettingFromCommand('devtools', true, open)
}
