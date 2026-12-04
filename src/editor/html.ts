/**
 * The `editor.html` switch every view follows (P9.2-T21). With it off, HTML in a document is plain
 * source, as before; with it on, the inline layer and the block layer draw what `htmlAllowlist.ts`
 * lists while no selection touches it. The state carries the answer, so every scan reads one value.
 */
import { settings } from '@/lib/settings'
import { createViewSwitch } from './viewSwitch'

const htmlSwitch = createViewSwitch(() => settings.editor.html)

/** Says whether HTML is drawn, carried by the state so every scan reads one answer. */
export const htmlChanged = htmlSwitch.changed

/** Whether `state` draws HTML. False for a state without the layer, which has nothing to draw with. */
export const htmlEnabled = htmlSwitch.enabled

/** The switch and the tracking that keeps it current. */
export const htmlSetting = htmlSwitch.extension

/** Gives every view a transaction that carries the setting as it is now. */
export const refreshHtml = htmlSwitch.refresh
