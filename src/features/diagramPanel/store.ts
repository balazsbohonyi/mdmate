/**
 * The preview panel's state (P9.2-T9): which diagram it shows, why it is open, and where it sits. The
 * editor tells it what the caret is in (`follow`) and what was expanded or previewed (`open`); the
 * component (`DiagramPanel.vue`) draws what this says.
 *
 * The setting `editor.mermaidLivePreview` is changed only from the settings (the Settings screen, the
 * palette, the file); nothing the panel does writes it. With it on, the preview button of a diagram's
 * source shows, and the panel is **live**: it opens when the caret enters the source of a diagram, shows
 * the diagram as it is typed, follows the caret from diagram to diagram, and goes when the caret leaves.
 * Closing it by hand closes it and nothing else; it stays closed while the caret stays in that diagram
 * (typing does not bring it back) and opens again when the caret enters a diagram again, or by the
 * preview button.
 *
 * An **expanded** panel was opened by the expand control of a drawn diagram, which is there whatever the
 * setting is, and stays until it is closed. With the setting off it does not follow the caret to other
 * diagrams, but it does show the edits of its own one: when the caret goes into the source of the diagram
 * it shows (the edit-source control), what is typed there is drawn in the panel.
 */
import { computed, shallowRef, watch } from 'vue'
import type { DiagramPanelHost, PanelOpening } from '@/editor/livePreview/blocks/diagramPanel'
import { settings } from '@/lib/settings'
import { setPanelRect } from './rect'

export type PanelOrigin = 'live' | 'expand'

export interface PanelShown {
  /** The Mermaid text of the diagram. */
  readonly code: string
  readonly origin: PanelOrigin
  /** The view whose caret a live panel follows, or null. */
  readonly owner: object | null
  /** Counts the diagrams the panel has been on, so the component can tell a new one from an edit of the same. */
  readonly entry: number
}

let entries = 0

const shown = shallowRef<PanelShown | null>(null)
/** The diagram the caret is in right now, kept so that turning the live preview on can open it. */
const following = shallowRef<{ code: string; owner: object } | null>(null)
/** The view whose caret is in the source of the diagram an expanded panel shows, so its edits are drawn there. */
let tracking: object | null = null
/** The view whose caret is in the diagram whose live panel was closed by hand, so that typing there does not open it again. */
let dismissed: object | null = null

export const panelShown = computed(() => shown.value)

/** Whether the live preview follows a caret now: its own setting, and the diagrams being drawn at all. */
function liveOn(): boolean {
  return settings.editor.mermaidLivePreview && settings.editor.mermaid
}

function follow(code: string | null, owner: object, entered: boolean): void {
  if (code === null) {
    if (following.value?.owner === owner) following.value = null
    if (tracking === owner) tracking = null
    if (dismissed === owner) dismissed = null
    // A live panel goes when its own view's caret leaves; one the caret of another view follows stays.
    if (shown.value?.origin === 'live' && shown.value.owner === owner) shown.value = null
    return
  }
  following.value = { code, owner }
  if (!liveOn()) {
    followExpanded(code, owner, entered)
    return
  }
  tracking = null
  // Closed by hand with the caret in this diagram: typing in it is not entering it.
  if (dismissed === owner && !entered) return
  dismissed = null
  const now = shown.value
  // The panel already shows this diagram (an expanded one whose source the caret enters, or an edit of a
  // live one): it stays the same entry, so the size and the zoom the owner gave it are not lost.
  const same =
    now !== null &&
    (now.code === code || (!entered && now.origin === 'live' && now.owner === owner))
  shown.value = { code, origin: 'live', owner, entry: same ? now.entry : ++entries }
}

/**
 * With the live preview off, the caret still moves into the source of the diagram an expanded panel
 * shows and edits it: the panel takes the new text (the same entry, so it is drawn after the last key).
 * A caret in any other diagram, or one that leaves, is none of its business.
 */
function followExpanded(code: string, owner: object, entered: boolean): void {
  const now = shown.value
  if (now?.origin !== 'expand') {
    tracking = null
    return
  }
  if (entered) {
    tracking = now.code === code ? owner : null
    return
  }
  if (tracking === owner && now.code !== code) shown.value = { ...now, code }
}

function open(code: string, how: PanelOpening, owner: object | null): void {
  tracking = null
  dismissed = null
  // The preview button is there only with the live preview on; without it a panel is an expanded one.
  if (how === 'expand' || !liveOn()) {
    shown.value = { code, origin: 'expand', owner: null, entry: ++entries }
    return
  }
  // The preview button opens the panel on its diagram, which it then follows.
  shown.value = { code, origin: 'live', owner, entry: ++entries }
  if (owner !== null) following.value = { code, owner }
}

/**
 * Closes the panel and leaves the setting alone. With the caret in a diagram's source, the diagram does
 * not open it again until the caret enters one again.
 */
export function closePanel(): void {
  shown.value = null
  dismissed = following.value?.owner ?? null
}

/** What the editor's views call. */
export const diagramPanelHost: DiagramPanelHost = { follow, open }

// The setting turned off elsewhere (a palette command, the Settings screen, the file) takes a live
// panel with it, and turned on opens the diagram the caret is in.
watch(
  () => settings.editor.mermaidLivePreview && settings.editor.mermaid,
  (on) => {
    if (!on) {
      if (shown.value?.origin === 'live') shown.value = null
    } else if (following.value !== null && shown.value === null) {
      dismissed = null
      shown.value = {
        code: following.value.code,
        origin: 'live',
        owner: following.value.owner,
        entry: ++entries,
      }
    }
  },
)

/** For the tests: forgets everything. */
export function resetDiagramPanel(): void {
  shown.value = null
  following.value = null
  tracking = null
  dismissed = null
  setPanelRect(null)
}
