/**
 * A setting that turns one kind of drawing on and off in every open editor at once (math, Mermaid).
 *
 * The state carries the answer, so every scan reads one flag and a state without the layer draws
 * nothing. `refresh()` gives each tracked view a transaction with the setting as it is now; a view
 * that was out of reach when the setting changed (a tab not shown) catches up when it is built.
 */
import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type StateEffectType,
} from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'

export interface ViewSwitch {
  /** The effect that carries the setting into a state. */
  readonly changed: StateEffectType<boolean>
  /** The field and the tracking that keeps it current. Part of the editor's extensions. */
  readonly extension: Extension
  /** Whether `state` draws. False for a state without the layer, which has nothing to draw with. */
  readonly enabled: (state: EditorState) => boolean
  /** Gives every view a transaction that carries the setting as it is now. */
  readonly refresh: () => void
}

export function createViewSwitch(read: () => boolean): ViewSwitch {
  const changed = StateEffect.define<boolean>()
  const on = StateField.define<boolean>({
    create: read,
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(changed)) return effect.value
      return value
    },
  })
  const views = new Set<EditorView>()
  const catchUp = (view: EditorView): void => {
    queueMicrotask(() => {
      if (!views.has(view)) return
      if (view.state.field(on, false) !== read()) view.dispatch({ effects: changed.of(read()) })
    })
  }
  const follow = ViewPlugin.define((view) => {
    views.add(view)
    catchUp(view)
    return {
      destroy() {
        views.delete(view)
      },
    }
  })
  return {
    changed,
    extension: [on, follow],
    enabled: (state) => state.field(on, false) ?? false,
    refresh: () => {
      for (const view of views) view.dispatch({ effects: changed.of(read()) })
    },
  }
}
