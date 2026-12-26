/**
 * Standard Markdown link and `#anchor` autocomplete inside `[text](...)` and `![alt](...)`
 * (issue #76).
 *
 * Pure CodeMirror 6 implementation built on `StateField` + `ViewPlugin` + `keymap` — zero Vue
 * imports, zero extra dependencies, styled strictly with design tokens, and zero measure/layout
 * cost per keystroke when closed (avoids CM6's `showTooltip` global measure pass on 1 MB files).
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import {
  Facet,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state'
import { EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view'

/** Where the caret sits inside a Markdown link target. */
export type LinkContext =
  | {
      readonly kind: 'file'
      readonly from: number
      readonly to: number
      readonly query: string
      readonly isImage: boolean
    }
  | {
      readonly kind: 'anchor'
      readonly from: number
      readonly to: number
      /** Empty string for same-file `](#...)`, or relative file target for `](other.md#...)`. */
      readonly fileTarget: string
      readonly query: string
      readonly isImage: boolean
    }

/** One suggestion shown in the link autocomplete popup. */
export interface LinkCompletionItem {
  /** Displayed primary label (e.g. relative path or heading text). */
  readonly label: string
  /** Secondary detail (e.g. `#slug` or folder hint). */
  readonly detail?: string
  /** Exact text inserted for `[context.from, context.to]`. */
  readonly insert: string
  /** Optional short badge (e.g. `H2` or `img`). */
  readonly badge?: string
}

/** Async provider supplied by the host document for link & anchor suggestions. */
export type LinkCompletionProvider = (
  context: LinkContext,
) => Promise<readonly LinkCompletionItem[]>

export const linkCompletionSource = Facet.define<
  LinkCompletionProvider,
  LinkCompletionProvider | null
>({
  combine: (values) => values[0] ?? null,
})

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolve']>

/** True when `pos` sits inside a fenced/indented code block or inline code span. */
function inCodeAt(state: EditorState, pos: number): boolean {
  const tree = ensureSyntaxTree(state, pos, 50) ?? syntaxTree(state)
  for (let node: SyntaxNode | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return true
    if (node.name === 'InlineCode' && node.from < pos && pos < node.to) return true
  }
  return false
}

/**
 * Inspects the current line up to `pos` and returns the active Markdown link target context
 * inside `[...](...)` or `![...](...)`, or `null` when outside a link target, inside code, or
 * read-only.
 */
export function detectLinkContext(
  state: EditorState,
  pos = state.selection.main.head,
): LinkContext | null {
  if (state.readOnly || state.selection.ranges.length !== 1 || !state.selection.main.empty) {
    return null
  }
  const line = state.doc.lineAt(pos)
  const before = line.text.slice(0, pos - line.from)
  // Fast exit: almost every keystroke has no `](` before the caret on the current line.
  const openIdx = before.lastIndexOf('](')
  if (openIdx < 0) return null

  const rawTarget = before.slice(openIdx + 2)
  // If a closing `)` already occurred after `](` (outside angle brackets), caret is past the link.
  if (!rawTarget.startsWith('<') && rawTarget.includes(')')) return null
  if (rawTarget.startsWith('<') && rawTarget.includes('>')) return null
  // Don't suggest paths when typing a web/mail URL scheme.
  if (/^[a-z][a-z0-9+.-]*:/i.test(rawTarget.trimStart())) return null

  // Find the matching `[` before `openIdx` on the same line to check if this is an image `![...]`.
  let depth = 0
  let bracketAt = -1
  for (let i = openIdx; i >= 0; i--) {
    const ch = before[i]
    if (ch === ']') depth += 1
    else if (ch === '[') {
      depth -= 1
      if (depth === 0) {
        bracketAt = i
        break
      }
    }
  }
  if (bracketAt < 0) return null
  const isImage = bracketAt > 0 && before[bracketAt - 1] === '!'

  if (inCodeAt(state, pos)) return null

  const targetStart = line.from + openIdx + 2
  const hashIdx = rawTarget.indexOf('#')
  if (hashIdx >= 0) {
    const fileTarget = rawTarget.slice(0, hashIdx).replace(/^</, '').trim()
    const query = rawTarget.slice(hashIdx + 1)
    return {
      kind: 'anchor',
      from: targetStart + hashIdx + 1,
      to: pos,
      fileTarget,
      query,
      isImage,
    }
  }

  return {
    kind: 'file',
    from: targetStart,
    to: pos,
    query: rawTarget.replace(/^</, ''),
    isImage,
  }
}

interface PopupState {
  readonly context: LinkContext
  readonly items: readonly LinkCompletionItem[]
  readonly selected: number
  readonly dismissedAt: number | null
}

type PopupAction =
  | {
      readonly kind: 'show'
      readonly context: LinkContext
      readonly items: readonly LinkCompletionItem[]
    }
  | { readonly kind: 'select'; readonly index: number }
  | { readonly kind: 'dismiss'; readonly at: number | null }
  | { readonly kind: 'clear' }

const popupEffect = StateEffect.define<PopupAction>()
const triggerManual = StateEffect.define<null>()

const popupOf = (state: EditorState): PopupState | null => state.field(popupField, false) ?? null

const popupField = StateField.define<PopupState | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(popupEffect)) continue
      const action = effect.value
      switch (action.kind) {
        case 'show':
          if (action.items.length === 0) return null
          return { context: action.context, items: action.items, selected: 0, dismissedAt: null }
        case 'select':
          if (value === null || value.items.length === 0) return value
          return {
            ...value,
            selected:
              ((action.index % value.items.length) + value.items.length) % value.items.length,
          }
        case 'dismiss':
          return action.at === null
            ? null
            : {
                context: value?.context ?? {
                  kind: 'file',
                  from: action.at,
                  to: action.at,
                  query: '',
                  isImage: false,
                },
                items: [],
                selected: 0,
                dismissedAt: action.at,
              }
        case 'clear':
          return null
      }
    }
    if (value === null) return null
    if (tr.docChanged || tr.selection !== undefined) {
      const ctx = detectLinkContext(tr.state)
      if (ctx === null) return null
      // Keep dismissal sticky only while staying at the exact dismissed anchor.
      if (value.dismissedAt !== null && ctx.from === value.dismissedAt) return value
      if (value.dismissedAt !== null) return null
      return { ...value, context: ctx }
    }
    return value
  },
})

function renderPopupRows(view: EditorView, dom: HTMLElement, state: PopupState): void {
  dom.replaceChildren()
  state.items.forEach((item, index) => {
    const row = document.createElement('div')
    row.className =
      index === state.selected
        ? 'cm-link-complete-row cm-link-complete-active'
        : 'cm-link-complete-row'
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', String(index === state.selected))
    row.dataset.linkCompleteRow = ''

    if (item.badge !== undefined) {
      const badge = document.createElement('span')
      badge.className = 'cm-link-complete-badge'
      badge.textContent = item.badge
      row.append(badge)
    }

    const label = document.createElement('span')
    label.className = 'cm-link-complete-label'
    label.textContent = item.label
    row.append(label)

    if (item.detail !== undefined && item.detail !== '') {
      const detail = document.createElement('span')
      detail.className = 'cm-link-complete-detail'
      detail.textContent = item.detail
      row.append(detail)
    }

    row.addEventListener('mousedown', (event) => {
      event.preventDefault()
      acceptItem(view, state.context, item)
    })
    row.addEventListener('mousemove', () => {
      const current = popupOf(view.state)
      if (current !== null && current.selected !== index) {
        view.dispatch({ effects: popupEffect.of({ kind: 'select', index }) })
      }
    })
    dom.append(row)
  })
  const active = dom.querySelector('[aria-selected="true"]')
  if (active instanceof HTMLElement && typeof active.scrollIntoView === 'function') {
    active.scrollIntoView({ block: 'nearest' })
  }
}

/** Applies a chosen link completion in one undoable transaction. */
export function acceptItem(
  view: EditorView,
  context: LinkContext,
  item: LinkCompletionItem,
): boolean {
  const docLen = view.state.doc.length
  const from = Math.min(context.from, docLen)
  const to = Math.min(Math.max(context.to, from), docLen)
  view.dispatch({
    changes: { from, to, insert: item.insert },
    selection: { anchor: from + item.insert.length },
    effects: popupEffect.of({ kind: 'clear' }),
    userEvent: 'input.complete',
  })
  return true
}

/** Triggers link completion immediately at the caret (used by `Ctrl+Space` and tests). */
export function startLinkCompletion(view: EditorView): boolean {
  const ctx = detectLinkContext(view.state)
  if (ctx === null || view.state.facet(linkCompletionSource) === null) return false
  view.dispatch({ effects: triggerManual.of(null) })
  return true
}

class LinkCompleteController {
  readonly #view: EditorView
  #dom: HTMLElement | null = null
  #seq = 0
  #destroyed = false

  constructor(view: EditorView) {
    this.#view = view
  }

  update(update: ViewUpdate): void {
    const prev = popupOf(update.startState)
    const next = popupOf(update.state)
    if (prev !== next || (this.#dom !== null && update.geometryChanged)) {
      this.#syncPopup(next)
    }

    const manual = update.transactions.some((tr) => tr.effects.some((e) => e.is(triggerManual)))
    if (!manual && !update.docChanged && !update.selectionSet) return

    const provider = update.state.facet(linkCompletionSource)
    if (provider === null) return

    const ctx = detectLinkContext(update.state)
    if (ctx === null) {
      this.#seq += 1
      return
    }
    if (!manual && next?.dismissedAt === ctx.from) return
    // Only auto-trigger on doc changes or while already open (or manual Ctrl+Space).
    if (!manual && !update.docChanged && (next === null || next.items.length === 0)) return

    void this.#query(provider, ctx)
  }

  destroy(): void {
    this.#destroyed = true
    this.#seq += 1
    this.#removePopup()
  }

  #removePopup(): void {
    if (this.#dom === null) return
    this.#dom.remove()
    this.#dom = null
  }

  #syncPopup(state: PopupState | null): void {
    if (state === null || state.items.length === 0 || state.dismissedAt !== null) {
      this.#removePopup()
      return
    }
    if (this.#dom === null) {
      const dom = document.createElement('div')
      dom.className = 'cm-link-complete'
      dom.setAttribute('role', 'listbox')
      dom.setAttribute('aria-label', 'Link suggestions')
      dom.dataset.linkComplete = ''
      this.#view.dom.append(dom)
      this.#dom = dom
    }
    renderPopupRows(this.#view, this.#dom, state)
    this.#positionPopup(state.context.from)
  }

  #positionPopup(pos: number): void {
    const dom = this.#dom
    if (dom === null) return
    this.#view.requestMeasure({
      key: this,
      read: () => {
        const coords = this.#view.coordsAtPos(Math.min(pos, this.#view.state.doc.length))
        if (coords === null) return null
        return {
          left: coords.left,
          top: coords.top,
          bottom: coords.bottom,
          width: dom.offsetWidth,
          height: dom.offsetHeight,
        }
      },
      write: (box) => {
        if (box === null || this.#dom !== dom) return
        const margin = 8
        const vw = window.innerWidth
        const vh = window.innerHeight
        const left = Math.max(margin, Math.min(box.left, vw - box.width - margin))
        const below = box.bottom + 4
        const top =
          below + box.height <= vh - margin ? below : Math.max(margin, box.top - box.height - 4)
        dom.style.left = `${String(Math.round(left))}px`
        dom.style.top = `${String(Math.round(top))}px`
      },
    })
  }

  async #query(provider: LinkCompletionProvider, ctx: LinkContext): Promise<void> {
    const mine = ++this.#seq
    let items: readonly LinkCompletionItem[]
    try {
      items = await provider(ctx)
    } catch {
      return
    }
    if (this.#destroyed || mine !== this.#seq) return
    const now = detectLinkContext(this.#view.state)
    if (now?.kind !== ctx.kind || now.from !== ctx.from) return
    this.#view.dispatch({
      effects:
        items.length > 0
          ? popupEffect.of({ kind: 'show', context: now, items })
          : popupEffect.of({ kind: 'clear' }),
    })
  }
}

const completePlugin = ViewPlugin.fromClass(LinkCompleteController)

const completeKeys = Prec.highest(
  keymap.of([
    {
      key: 'Ctrl-Space',
      run: (view) => startLinkCompletion(view),
    },
    {
      key: 'ArrowDown',
      run: (view) => {
        const state = popupOf(view.state)
        if (state === null || state.items.length === 0 || state.dismissedAt !== null) return false
        view.dispatch({ effects: popupEffect.of({ kind: 'select', index: state.selected + 1 }) })
        return true
      },
    },
    {
      key: 'ArrowUp',
      run: (view) => {
        const state = popupOf(view.state)
        if (state === null || state.items.length === 0 || state.dismissedAt !== null) return false
        view.dispatch({ effects: popupEffect.of({ kind: 'select', index: state.selected - 1 }) })
        return true
      },
    },
    {
      key: 'Enter',
      run: (view) => {
        const state = popupOf(view.state)
        const item = state?.dismissedAt === null ? state.items[state.selected] : undefined
        if (state === null || item === undefined) return false
        return acceptItem(view, state.context, item)
      },
    },
    {
      key: 'Tab',
      run: (view) => {
        const state = popupOf(view.state)
        const item = state?.dismissedAt === null ? state.items[state.selected] : undefined
        if (state === null || item === undefined) return false
        return acceptItem(view, state.context, item)
      },
    },
    {
      key: 'Escape',
      run: (view) => {
        const state = popupOf(view.state)
        if (state === null || state.items.length === 0 || state.dismissedAt !== null) return false
        view.dispatch({ effects: popupEffect.of({ kind: 'dismiss', at: state.context.from }) })
        return true
      },
    },
  ]),
)

const completeTheme = EditorView.baseTheme({
  '.cm-link-complete': {
    position: 'fixed',
    zIndex: '260',
    minWidth: '14rem',
    maxWidth: '28rem',
    maxHeight: '14rem',
    overflowY: 'auto',
    padding: '0.25rem 0',
    borderRadius: 'var(--radius-md, 0.375rem)',
    border: '1px solid var(--border)',
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    fontSize: '0.85em',
    boxShadow: 'var(--shadow-md)',
  },
  '.cm-link-complete-row': {
    display: 'flex',
    alignItems: 'baseline',
    gap: '0.5rem',
    padding: '0.25rem 0.625rem',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  '.cm-link-complete-active': {
    backgroundColor: 'var(--accent)',
    color: 'var(--accent-foreground)',
  },
  '.cm-link-complete-badge': {
    flexShrink: '0',
    fontSize: '0.75em',
    fontVariantNumeric: 'tabular-nums',
    color: 'var(--primary)',
  },
  '.cm-link-complete-label': {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  '.cm-link-complete-detail': {
    marginLeft: 'auto',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    fontSize: '0.85em',
    color: 'var(--muted-foreground)',
  },
})

/** Extension providing Markdown link and `#anchor` autocomplete. */
export function linkComplete(): Extension {
  return [popupField, completePlugin, completeKeys, completeTheme]
}
