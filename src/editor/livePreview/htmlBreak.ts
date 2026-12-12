/**
 * `<br>` drawn as a line break (P9.2-T23). The tag stays in the document; while no selection touches
 * it the page shows a break in its place and the text after it starts a new line, as on GitHub. The
 * widget is one box the caret steps over, like any other drawn syntax, and a press on it puts the
 * caret by the tag, which shows it again.
 */
import { WidgetType } from '@codemirror/view'

export class BreakWidget extends WidgetType {
  override eq(other: WidgetType): boolean {
    return other instanceof BreakWidget
  }

  override toDOM(): HTMLElement {
    const box = document.createElement('span')
    box.className = 'cm-md-html-br'
    box.append(document.createElement('br'))
    return box
  }

  override ignoreEvent(): boolean {
    return false
  }
}
