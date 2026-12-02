/**
 * The page element for one formula, inline or display, and the inline widget that holds it.
 *
 * KaTeX loads lazily (`../math.ts`), so a formula met before it has loaded shows its TeX in the
 * muted colour and draws when the load ends. A formula KaTeX cannot read shows its source as typed,
 * delimiters included, in the error colour, with KaTeX's reason in `data-hint` for the hover hint
 * (`hoverHints.ts`). The native `title` is never used.
 *
 * Pressing a drawn formula puts the caret in its source, just inside the opening delimiter. The
 * source is shown at once, because a selection that touches a formula takes the drawing away.
 */
import { WidgetType, type EditorView } from '@codemirror/view'
import { drawFormula, loadKatex, loadedKatex } from '../math'

/** What `createMath` needs to know about one formula. */
export interface MathSpec {
  /** The formula, delimiters off. */
  readonly tex: string
  readonly display: boolean
  /** The text in the document the formula stands for, delimiters included. */
  readonly source: string
  /**
   * How far into the source a press puts the caret: just inside the opening delimiter. Null when
   * the widget around the formula (a table) takes the press itself.
   */
  readonly inside: number | null
}

/**
 * The element for `spec`, drawn now when KaTeX is loaded and when it loads otherwise. `anchor` is
 * the element CodeMirror holds for the widget, whose position is where the source starts.
 */
export function createMath(
  view: EditorView,
  spec: MathSpec,
  anchor: () => HTMLElement,
): HTMLElement {
  const host = document.createElement('span')
  host.className = spec.display ? 'cm-md-math cm-md-math-display' : 'cm-md-math'
  host.dataset.math = spec.display ? 'display' : 'inline'

  const fill = (katex: NonNullable<ReturnType<typeof loadedKatex>>): void => {
    host.classList.remove('cm-md-math-pending')
    const reason = drawFormula(katex, host, spec.tex, spec.display)
    if (reason === null) return
    host.classList.add('cm-md-math-error')
    host.dataset.hint = reason
    host.textContent = spec.source
  }

  const ready = loadedKatex()
  if (ready !== null) {
    fill(ready)
  } else {
    host.classList.add('cm-md-math-pending')
    host.textContent = spec.source
    loadKatex().then(
      (katex) => {
        fill(katex)
        // The drawn formula has another size than its source had.
        view.requestMeasure()
      },
      () => {
        host.classList.replace('cm-md-math-pending', 'cm-md-math-error')
        host.dataset.hint = 'The math renderer could not be loaded.'
      },
    )
  }

  if (spec.inside === null) return host
  const inside = spec.inside
  host.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    // Where the widget is now: its element can outlive edits that moved it.
    const start = view.posAtDOM(anchor())
    event.preventDefault()
    view.dispatch({ selection: { anchor: start + inside }, scrollIntoView: true })
    view.focus()
  })
  return host
}

/** `$…$` drawn inside a line of text. */
export class MathWidget extends WidgetType {
  readonly tex: string

  constructor(tex: string) {
    super()
    this.tex = tex
  }

  override eq(other: WidgetType): boolean {
    return other instanceof MathWidget && other.tex === this.tex
  }

  override toDOM(view: EditorView): HTMLElement {
    const host: HTMLElement = createMath(
      view,
      { tex: this.tex, display: false, source: `$${this.tex}$`, inside: 1 },
      () => host,
    )
    return host
  }
}
