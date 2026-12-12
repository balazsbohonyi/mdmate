import { EditorView } from '@codemirror/view'
import { BUILT_IN_CODE_FAMILY, BUILT_IN_HEADING_FAMILY } from '../documentFonts'
import { LIST_GAP } from './listLayout'

/**
 * How rendered Markdown looks. Colors come from the theme tokens. Spacing is padding on `.cm-line`,
 * never margin: CodeMirror cannot measure a vertical margin, and the arrow keys would then skip
 * the line.
 */
export const previewTheme = EditorView.baseTheme({
  // The default highlight style underlines headings; a rendered heading is not underlined.
  '.cm-md-h, .cm-md-h span': { textDecoration: 'none' },
  // The family and the size multiples come from settings.json (documentFonts.ts); the fallbacks
  // are the default preset values.
  '.cm-md-h': {
    fontWeight: '650',
    color: 'var(--syntax-heading)',
    fontFamily: `var(--doc-font-heading, ${BUILT_IN_HEADING_FAMILY})`,
  },
  // No line height here: a heading inherits the body's (`fonts.lineHeight`), times its own size.
  '.cm-md-h1': {
    fontSize: 'calc(var(--doc-heading-1, 1.7) * 1em)',
    paddingTop: '0.3em',
  },
  '.cm-md-h2': {
    fontSize: 'calc(var(--doc-heading-2, 1.45) * 1em)',
    paddingTop: '0.25em',
  },
  '.cm-md-h3': {
    fontSize: 'calc(var(--doc-heading-3, 1.25) * 1em)',
    paddingTop: '0.2em',
  },
  '.cm-md-h4': { fontSize: 'calc(var(--doc-heading-4, 1.1) * 1em)' },
  '.cm-md-h5': { fontSize: 'calc(var(--doc-heading-5, 1) * 1em)' },
  // Level 6 takes the heading color like the rest: the themes make that the body text color.
  '.cm-md-h6': { fontSize: 'calc(var(--doc-heading-6, 0.95) * 1em)' },
  '.cm-md-setext-mark': { color: 'var(--syntax-marker)' },
  '.cm-md-strong': { fontWeight: '700' },
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-strike': { textDecoration: 'line-through' },
  // Inline code has the code family optically scaled to match its surrounding text (headings
  // included). The code size setting is for blocks and source mode only.
  '.cm-md-code': {
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: 'calc(var(--doc-inline-code-scale, 0.82) * 1em)',
    color: 'var(--syntax-code)',
    backgroundColor: 'var(--syntax-code-background)',
    border: '1px solid var(--syntax-code-border)',
    borderRadius: 'var(--radius)',
    // Room inside the border; a span that wraps keeps its border and padding on both pieces.
    padding: '0 2px',
    boxDecorationBreak: 'clone',
  },
  // Selected code reads as selected text: the span's background would hide the selection behind it.
  // The border is hidden, not removed, so the text does not move when the selection starts.
  '.cm-md-code.cm-md-code-selected': {
    color: 'var(--foreground)',
    backgroundColor: 'transparent',
    borderColor: 'transparent',
  },
  // Inline HTML (P9.2-T22). <mark> is the highlighter pen: the inline code box (its corners, its
  // room and a border the color of the fill, so both boxes are the same size) in the highlight colors.
  '.cm-md-html-mark': {
    color: 'var(--syntax-highlight-foreground)',
    backgroundColor: 'var(--syntax-highlight)',
    border: '1px solid var(--syntax-highlight)',
    borderRadius: 'var(--radius)',
    padding: '0 2px',
    boxDecorationBreak: 'clone',
  },
  // A key cap: the code look, with a heavier foot, as GitHub draws it.
  '.cm-md-html-kbd': {
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: 'calc(var(--doc-inline-code-scale, 0.82) * 1em)',
    color: 'var(--syntax-code)',
    backgroundColor: 'var(--syntax-code-background)',
    border: '1px solid var(--syntax-code-border)',
    borderBottomWidth: '2px',
    borderRadius: 'var(--radius)',
    padding: '0 4px',
    boxDecorationBreak: 'clone',
  },
  // Raised and lowered text must not make its line taller, so it is moved, not aligned: the box
  // stays on the baseline, and a smaller font in the same line height cannot grow the line.
  '.cm-md-html-sub, .cm-md-html-sup': {
    fontSize: '0.75em',
    position: 'relative',
    verticalAlign: 'baseline',
  },
  '.cm-md-html-sub': { top: '0.35em' },
  '.cm-md-html-sup': { top: '-0.45em' },
  // A comment stays in the text, dim, so it cannot be lost. HTML is code, so its source has the code
  // family; in a line of text it is the size of inline code, and on lines of its own the code block's.
  '.cm-md-html-comment, .cm-md-html-comment span': {
    color: 'var(--syntax-comment)',
    fontStyle: 'italic',
  },
  '.cm-md-html-source, .cm-md-html-comment': {
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: 'calc(var(--doc-inline-code-scale, 0.82) * 1em)',
  },
  '.cm-line.cm-md-html-source-line': {
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: 'calc(var(--doc-code-ratio, calc(14 / 16)) * 1em)',
    lineHeight: 'var(--doc-code-line-height, 1.5)',
  },
  '.cm-md-html-source-line .cm-md-html-source, .cm-md-html-source-line .cm-md-html-comment': {
    fontFamily: 'inherit',
    fontSize: 'inherit',
  },
  '.cm-md-html-u': { textDecoration: 'underline', textUnderlineOffset: '2px' },
  '.cm-md-html-small': { fontSize: '0.85em' },
  '.cm-md-html-abbr': {
    textDecoration: 'underline dotted',
    textUnderlineOffset: '2px',
  },
  '.cm-md-html-q::before': { content: '"\\201C"' },
  '.cm-md-html-q::after': { content: '"\\201D"' },
  // The default highlight style colors and underlines the pieces of a link itself, so the span
  // sets both on its children too.
  '.cm-md-link, .cm-md-link span': {
    color: 'var(--syntax-link)',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
  },
  // The YAML of an open frontmatter block reads as plain text, whatever the highlighter makes of it.
  '.cm-md-frontmatter-line, .cm-md-frontmatter-line span': {
    color: 'var(--syntax-marker)',
    fontWeight: 'normal',
    fontStyle: 'normal',
    textDecoration: 'none',
  },
  '.cm-md-list-mark': { color: 'var(--syntax-marker)', fontWeight: '700' },
  // The second copy of an item's indentation (indent.ts): it takes its width and shows nothing.
  '.cm-md-indent': { whiteSpace: 'pre', visibility: 'hidden', userSelect: 'none' },
  // One line of body text below a list that other content follows directly (listLayout.ts).
  '.cm-line.cm-md-list-end': { paddingBottom: LIST_GAP },
  // The en dash of a bullet (bullet.ts): a hidden en dash gives the box its width, and the drawn
  // dash is laid over it, so the dash never overhangs the space after it.
  '.cm-md-bullet': {
    position: 'relative',
    display: 'inline-block',
    color: 'var(--syntax-marker)',
    fontWeight: '700',
  },
  '.cm-md-bullet-width': { visibility: 'hidden' },
  '.cm-md-bullet-dash': { position: 'absolute', left: '0', top: '0' },
  // The colour square before a hex colour in inline code (swatch.ts). The colour is the custom
  // property its element carries; the border keeps a light colour visible on a light page.
  '.cm-md-swatch': {
    display: 'inline-block',
    boxSizing: 'border-box',
    width: '0.8em',
    height: '0.8em',
    margin: '0 0.3em 0 0',
    verticalAlign: '-0.05em',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    backgroundColor: 'var(--swatch)',
  },
  // The copy button of a fenced block (codeCopy.ts): out of the flow at the block's top right, so it
  // takes no room. A block with no container puts it on its first line, which is then the anchor.
  '.cm-md-copy-host': { position: 'relative' },
  '.cm-md-copy': {
    position: 'absolute',
    top: 'calc(var(--box-gap, 0px) + 0.2em)',
    right: '0.5em',
    zIndex: '1',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    borderRadius: 'var(--radius)',
    color: 'var(--muted-foreground)',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cm-md-copy:hover': { color: 'var(--foreground)', backgroundColor: 'var(--accent)' },
  // The preview button of a Mermaid source (blocks/diagramPanel.ts) is a copy button's twin that sits
  // left of it, one button's width and a gap over.
  '.cm-md-preview': {
    position: 'absolute',
    top: 'calc(var(--box-gap, 0px) + 0.2em)',
    right: 'calc(0.5em + 26px)',
    zIndex: '1',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    borderRadius: 'var(--radius)',
    color: 'var(--muted-foreground)',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cm-md-preview:hover': { color: 'var(--foreground)', backgroundColor: 'var(--accent)' },
  // The show-rendered button (blocks/diagramPanel.ts) sits left of the preview button, a second step over;
  // with the live preview off there is no preview button, and it takes that button's place, next to copy.
  '.cm-md-rendered': {
    position: 'absolute',
    top: 'calc(var(--box-gap, 0px) + 0.2em)',
    right: 'calc(0.5em + 26px)',
    zIndex: '1',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    borderRadius: 'var(--radius)',
    color: 'var(--muted-foreground)',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cm-md-rendered:has(+ .cm-md-preview)': { right: 'calc(0.5em + 52px)' },
  '.cm-md-rendered:hover': { color: 'var(--foreground)', backgroundColor: 'var(--accent)' },
  '.cm-md-copy[data-copied="true"]': { color: 'var(--success)' },
  // Bottom edge 0.15em under the baseline: the middle of the box is then 0.35em over it, the middle
  // of a capital letter or a digit, which `vertical-align: middle` (the x-height) put too low.
  // Drawn by us, not by the browser: the native box is white on any light page, whatever the theme,
  // since `accent-color` reaches the checked state only.
  '.cm-md-checkbox': {
    appearance: 'none',
    position: 'relative',
    display: 'inline-block',
    boxSizing: 'border-box',
    width: '1em',
    height: '1em',
    margin: '0 0.35em 0 0',
    verticalAlign: '-0.15em',
    border: '1px solid var(--muted-foreground)',
    borderRadius: 'var(--radius-sm)',
    backgroundColor: 'var(--checkbox-background)',
    cursor: 'pointer',
  },
  '.cm-md-checkbox:checked': {
    borderColor: 'var(--primary)',
    backgroundColor: 'var(--primary)',
  },
  // The tick: the lower and right edges of a narrow box, turned. In em, so it follows the text size.
  '.cm-md-checkbox:checked::after': {
    content: '""',
    position: 'absolute',
    boxSizing: 'border-box',
    left: '0.28em',
    top: '0.1em',
    width: '0.32em',
    height: '0.6em',
    borderStyle: 'solid',
    borderColor: 'var(--primary-foreground)',
    borderWidth: '0 0.13em 0.13em 0',
    transform: 'rotate(45deg)',
  },
  '.cm-content[aria-readonly="true"] .cm-md-checkbox': { cursor: 'default' },
  '.cm-md-quote': {
    color: 'var(--syntax-quote)',
    borderLeft: '3px solid var(--syntax-quote)',
    paddingLeft: '0.75em',
  },
  // A formula (mathWidget.ts). KaTeX's own stylesheet loads with the first one; its colour is the
  // text's own (currentColor), so it follows the theme and a block quote.
  '.cm-md-math': { cursor: 'text' },
  '.cm-md-math-pending': { color: 'var(--syntax-marker)' },
  '.cm-md-math-error': { color: 'var(--destructive)' },
  // A rule is an empty line with a bottom border; its `---` shows over it only on the caret line.
  '.cm-md-hr': { borderBottom: '1px solid var(--border)' },
})
