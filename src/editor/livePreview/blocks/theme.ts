import { EditorView } from '@codemirror/view'
import { BUILT_IN_CODE_FAMILY } from '../../documentFonts'
import { LIST_GAP } from '../listLayout'

/**
 * How the block widgets look. Colors come from the theme tokens. Spacing is padding, never margin:
 * CodeMirror cannot measure a vertical margin on a block, and the heights it tracks would drift.
 */
export const blockTheme = EditorView.baseTheme({
  '.cm-md-table-wrap': {
    padding: '0.45em 0',
    overflowX: 'auto',
    overflowY: 'hidden',
    // Contain horizontal overscroll at the table edge without blocking vertical scroll chaining.
    overscrollBehaviorX: 'contain',
  },
  // A table in a list item: a row of the invisible indent and the table, which scrolls by itself.
  '.cm-md-table-indented': { display: 'flex', alignItems: 'flex-start' },
  '.cm-md-table-indented > .cm-md-table-wrap': { flex: '1 1 auto', minWidth: '0' },
  // The gap below a list that ends in this table, in place of the table's own room below.
  '.cm-md-list-end > .cm-md-table-wrap': { paddingBottom: LIST_GAP },
  '.cm-md-table-indent': {
    flex: 'none',
    whiteSpace: 'pre',
    visibility: 'hidden',
    padding: '0.45em 0',
    // The text of a line starts after the line's own 6px of padding, which a block does not have: a
    // table, a formula or a diagram has its edge where the text of the item does.
    marginRight: '6px',
  },
  // An HTML block has that padding itself, so its text lines up without the extra room.
  '.cm-md-table-indent.cm-md-html-gap': { marginRight: '0' },
  // The marker a block under a list item stands in for: it is bold where the page draws it bold.
  '.cm-md-indent-marker': { fontWeight: '700' },
  '.cm-md-table': {
    // Separate, not collapsed, so the outer corners can be rounded; each cell draws its own right
    // and bottom edge and the first row and column the top and left ones, which gives the same grid.
    borderCollapse: 'separate',
    borderSpacing: '0',
    fontSize: '0.95em',
    color: 'var(--foreground)',
    // The editor wraps lines anywhere, which would squeeze every column to a few letters.
    whiteSpace: 'normal',
    overflowWrap: 'normal',
    wordBreak: 'normal',
  },
  '.cm-md-table th, .cm-md-table td': {
    borderRight: '1px solid var(--border)',
    borderBottom: '1px solid var(--border)',
    // Room above and below, so inline code (which has a border and padding of its own) stays clear
    // of the row lines. The header cell sets its own below.
    padding: '0.5em 0.8em',
    textAlign: 'left',
    verticalAlign: 'top',
  },
  '.cm-md-table thead th': { borderTop: '1px solid var(--border)' },
  '.cm-md-table tr > :first-child': { borderLeft: '1px solid var(--border)' },
  '.cm-md-table th': {
    backgroundColor: 'var(--muted)',
    fontWeight: '650',
    // A taller header: the extra is `HEADER_EXTRA` in widgets.ts, which the estimate counts.
    padding: '0.55em 0.8em',
  },
  // Every second body row; the variable is the stripe token or transparent (editor.stripedTables).
  '.cm-md-table tbody tr:nth-child(even) td': {
    backgroundColor: 'var(--doc-table-stripe, transparent)',
  },
  '.cm-md-table thead tr:first-child th:first-child': { borderTopLeftRadius: 'var(--radius)' },
  '.cm-md-table thead tr:first-child th:last-child': { borderTopRightRadius: 'var(--radius)' },
  '.cm-md-table tbody tr:last-child td:first-child': { borderBottomLeftRadius: 'var(--radius)' },
  '.cm-md-table tbody tr:last-child td:last-child': { borderBottomRightRadius: 'var(--radius)' },
  // Display math: the formula in the middle, the room around it padding (no margin, see above), and
  // KaTeX's own margin on a display formula taken off for the same reason.
  '.cm-md-math-block': { display: 'flex', alignItems: 'flex-start', padding: '0.5em 0' },
  '.cm-md-math-block > .cm-md-math-display': {
    display: 'block',
    flex: '1 1 auto',
    minWidth: '0',
    overflowX: 'auto',
    overflowY: 'hidden',
    textAlign: 'center',
    overscrollBehaviorX: 'contain',
  },
  '.cm-md-math-display .katex-display': { margin: '0' },
  // A formula that cannot be drawn, or has not been yet, is its source: left, lines kept.
  '.cm-md-math-display.cm-md-math-error, .cm-md-math-display.cm-md-math-pending': {
    textAlign: 'left',
    whiteSpace: 'pre-wrap',
  },
  '.cm-md-math-block.cm-md-list-end': { paddingBottom: LIST_GAP },
  // A block quote's bar and colour, which the lines this block replaces carried (theme.ts).
  '.cm-md-math-quoted': {
    color: 'var(--syntax-quote)',
    borderLeft: '3px solid var(--syntax-quote)',
    paddingLeft: '0.75em',
  },
  // A Mermaid diagram: drawn like an image, with no box, in a row with the item's invisible indent, the
  // room around it padding (no margin). Pele colours itself from the --pele-* variables, which come from
  // the theme's tokens, so a theme change re-skins a drawn diagram with no redraw.
  '.cm-md-mermaid-block': { display: 'flex', alignItems: 'flex-start', padding: '0.55em 0' },
  '.cm-md-mermaid-block.cm-md-list-end': { paddingBottom: LIST_GAP },
  '.cm-md-mermaid-block > .cm-md-diagram-frame': {
    flex: '1 1 auto',
    minWidth: '0',
    '--pele-bg': 'var(--background)',
    '--pele-fg': 'var(--foreground)',
    '--pele-muted': 'var(--muted-foreground)',
    '--pele-line': 'var(--muted-foreground)',
    '--pele-surface': 'var(--card)',
    '--pele-surface-alt': 'var(--muted)',
    // Shape outlines and dividers: the border colour is 1.3:1 to 1.4:1 against the page, so a node's edge
    // is the line colour mixed 70% into the page (3.1:1 to 4.0:1 in the four themes; styles/diagram.css).
    '--pele-border': 'var(--diagram-outline)',
    '--pele-accent': 'var(--primary)',
    '--pele-error': 'var(--destructive)',
    '--pele-critical': 'var(--destructive)',
    '--pele-radius': 'var(--radius)',
    '--pele-series-1': 'var(--diagram-series-1)',
    '--pele-series-2': 'var(--diagram-series-2)',
    '--pele-series-3': 'var(--diagram-series-3)',
    '--pele-series-4': 'var(--diagram-series-4)',
    '--pele-series-5': 'var(--diagram-series-5)',
    '--pele-series-6': 'var(--diagram-series-6)',
    '--pele-series-7': 'var(--diagram-series-7)',
    '--pele-series-8': 'var(--diagram-series-8)',
    '--pele-font': `var(--doc-diagram-font, ${BUILT_IN_CODE_FAMILY})`,
    '--pele-font-mono': `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    color: 'var(--foreground)',
    fontFamily: 'var(--pele-font)',
    cursor: 'default',
  },
  // A diagram is never drawn larger than it is; one wider than the column shrinks to fit it.
  '.cm-md-diagram': {
    display: 'flex',
    justifyContent: 'var(--doc-diagram-align, flex-start)',
    overflow: 'hidden',
  },
  // Until the drawing arrives the room it will take is a muted patch, as an image's is.
  '.cm-md-diagram-pending .cm-md-diagram': {
    backgroundColor: 'var(--muted)',
    borderRadius: 'var(--radius)',
  },
  '.cm-md-diagram-pending .cm-md-diagram-chrome': { display: 'none' },
  // A sequence diagram's lifelines are drawn in the border colour, which a theme keeps close to its
  // background (1.3:1 to 1.4:1 against the page). They are the line colour, softened, so they can be
  // followed from a participant down: 3.5:1 to 4.3:1 against the page. The panel has the same rule
  // (DiagramPanel.vue).
  '.cm-md-diagram-frame .pele-lifeline': { stroke: 'var(--pele-line)', strokeOpacity: '0.75' },
  // A Gantt task that is under way. Pele fills it with the accent at a quarter of its strength, which is
  // 1.35:1 to 1.9:1 in the four themes, and Sepia's accent is brown. It is the fifth chart colour instead (a
  // teal in Dark, Light and Sepia, held to 3:1 against the background by every theme: 4.6:1 to 12.7:1
  // against the page), solid, with its label in the background colour. The panel has the same rule
  // (DiagramPanel.vue).
  '.cm-md-diagram-frame .pele-gantt .pele-active rect': {
    fill: 'var(--diagram-series-5)',
    fillOpacity: '1',
    stroke: 'var(--diagram-series-5)',
  },
  '.cm-md-diagram-frame .pele-gantt .pele-active .pele-label': { fill: 'var(--background)' },
  // Pele fills every other section band of a Gantt chart with the card colour and leaves the rest unfilled.
  // The box used to show the unfilled bands, and the card is only 1.03:1 to 1.08:1 against the page. The
  // filled bands are the muted colour (1.09:1 to 1.15:1 against the page in the four themes), so the
  // stripes can be told apart. The panel has the same rule (DiagramPanel.vue).
  '.cm-md-diagram-frame .pele-gantt .pele-section-0': { fill: 'var(--muted)' },
  // A task that is done keeps its quiet fill, but its outline was the border colour, 1.3:1 to 1.4:1 against
  // the page: the bar could hardly be seen. The done fill is the muted colour too, the same as the filled
  // band, so the outline alone marks the bar. It is the line colour, softened only to 0.9: it has to stay at
  // 3:1 and over against both the page and the filled band in the four themes (at 0.75 it was 2.4:1 to
  // 2.6:1 against the band in Light and Sepia).
  '.cm-md-diagram-frame .pele-gantt .pele-done rect': {
    stroke: 'var(--pele-line)',
    strokeOpacity: '0.9',
  },
  // The figure, and the host in it, are the whole width of the box, so Pele lays a diagram out for that
  // width whatever width the drawing is given. Over the host lies the chrome, a box as wide as the drawing
  // (diagramDrawing.ts) that carries the outline of a selected diagram, its handle and its controls.
  '.cm-md-diagram-figure': { position: 'relative' },
  '.cm-md-diagram-chrome': {
    position: 'absolute',
    inset: '0',
    display: 'flex',
    justifyContent: 'var(--doc-diagram-align, flex-start)',
    pointerEvents: 'none',
  },
  // The box takes the pointer, so the border and the controls show only over the drawing itself and not
  // over the empty room to its right; the press goes on to the block (diagramWidget.ts).
  '.cm-md-diagram-chrome-box': {
    position: 'relative',
    width: '100%',
    height: '100%',
    pointerEvents: 'auto',
  },
  '.cm-md-diagram-figure:has([data-zoomed]) .cm-md-diagram-chrome-box': { cursor: 'grab' },
  '.cm-md-diagram-figure:has([data-panning]) .cm-md-diagram-chrome-box': { cursor: 'grabbing' },
  // A faint border while the pointer is over a drawn diagram.
  '.cm-md-diagram-chrome-box:hover': {
    outline: '1px solid var(--border)',
    outlineOffset: '1px',
  },
  // A selected diagram: the outline and, once it is drawn, the handle, in --handle-active like an image.
  '.cm-md-mermaid-selected .cm-md-diagram-chrome-box': {
    outline: '2px solid var(--handle-active)',
    outlineOffset: '1px',
  },
  '.cm-md-diagram > svg': {
    display: 'block',
    maxWidth: '100%',
    height: 'auto',
    transformOrigin: '0 0',
  },
  // A zoomed drawing is dragged to pan it (diagramZoom.ts).
  '.cm-md-diagram[data-zoomed]': { cursor: 'grab' },
  '.cm-md-diagram[data-panning]': { cursor: 'grabbing' },
  // The four controls, at the figure's top right, shown while the pointer is over the diagram.
  '.cm-md-diagram-controls': {
    position: 'absolute',
    top: '4px',
    right: '4px',
    zIndex: '1',
    display: 'flex',
    gap: '2px',
    padding: '2px',
    borderRadius: 'var(--radius)',
    border: '1px solid var(--border)',
    backgroundColor: 'var(--card)',
    opacity: '0',
    transition: 'opacity 120ms',
  },
  '.cm-md-diagram-chrome-box:hover .cm-md-diagram-controls': { opacity: '1' },
  '.cm-md-diagram-control': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--muted-foreground)',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cm-md-diagram-control:hover': { color: 'var(--foreground)', backgroundColor: 'var(--accent)' },
  // Dimmed, but still under the pointer: a press must not fall through to the diagram, and its hint shows.
  '.cm-md-diagram-control[data-disabled]': { opacity: '0.4', cursor: 'default' },
  '.cm-md-diagram-control[data-disabled]:hover': { backgroundColor: 'transparent' },
  '.cm-md-diagram-message': {
    whiteSpace: 'pre-wrap',
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: '0.85em',
    color: 'var(--destructive)',
    paddingBottom: '0.5em',
  },
  '.cm-md-diagram-note': { color: 'var(--muted-foreground)' },
  // A diagram that cannot be drawn is a small bordered note, the one box a diagram has: the reason over
  // the source, left-aligned.
  '.cm-md-diagram-failed': {
    boxSizing: 'border-box',
    padding: '0.4em 0.8em',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    backgroundColor: 'var(--syntax-code-background)',
  },
  '.cm-md-diagram-failed .cm-md-diagram': { display: 'block' },
  '.cm-md-diagram-failed .cm-md-diagram-chrome': { display: 'none' },
  '.cm-md-diagram-source': {
    margin: '0',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    color: 'var(--syntax-code)',
  },
  '.cm-md-frontmatter': { padding: '0.4em 0 0.4em 6px' },
  '.cm-md-frontmatter-pill': {
    display: 'inline-flex',
    alignItems: 'baseline',
    gap: '0.7em',
    maxWidth: '100%',
    padding: '0.2em 0.9em',
    border: '1px solid var(--border)',
    borderRadius: '999px',
    backgroundColor: 'var(--muted)',
    color: 'var(--muted-foreground)',
    fontSize: '0.85em',
    cursor: 'pointer',
  },
  '.cm-md-frontmatter-label': { fontWeight: '650', color: 'var(--foreground)' },
  '.cm-md-image-block': { padding: '14px 0' },
  // An HTML block: its own whitespace is not text (the editor keeps spaces and line breaks).
  '.cm-md-html-block': {
    padding: '0.45em 2px 0.45em 6px',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
  },
  '.cm-md-html-block p, .cm-md-html-block figure': { margin: '0.4em 0' },
  '.cm-md-html-block h1, .cm-md-html-block h2, .cm-md-html-block h3, .cm-md-html-block h4, .cm-md-html-block h5, .cm-md-html-block h6':
    { margin: '0', paddingTop: '0.3em' },
  '.cm-md-html-block figcaption': { color: 'var(--muted-foreground)', fontSize: '0.9em' },
  '.cm-md-html-block details': { margin: '0.4em 0' },
  '.cm-md-html-block summary': { cursor: 'pointer', fontWeight: '600' },
  '.cm-md-list-end > .cm-md-html-block': { paddingBottom: LIST_GAP },
  '.cm-md-table-indented > .cm-md-html-block': { flex: '1 1 auto', minWidth: '0' },
  // A picture that did not load keeps the size of a picture, not the width of the page.
  '.cm-md-html-block .cm-md-image-frame.cm-md-image-failed': { display: 'inline-flex' },
  '.cm-md-html-hr': { border: '0', borderTop: '1px solid var(--border)', margin: '0.8em 0' },
  '.cm-md-image-frame': {
    display: 'inline-block',
    position: 'relative',
    verticalAlign: 'middle',
    boxSizing: 'border-box',
    maxWidth: '100%',
  },
  '.cm-md-image-block > .cm-md-image-frame': { display: 'block' },
  '.cm-md-image-frame img': {
    display: 'block',
    width: '100%',
    height: '100%',
    objectFit: 'contain',
  },
  '.cm-md-image-frame:not(.cm-md-image-loaded)': { backgroundColor: 'var(--muted)' },
  // Until the box has its real size the picture stays out of the layout, so it cannot resize it.
  '.cm-md-image-frame:not(.cm-md-image-sized) img': {
    position: 'absolute',
    inset: '0',
    opacity: '0',
  },
  '.cm-md-image-frame.cm-md-image-failed': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px dashed var(--border)',
    borderRadius: 'var(--radius)',
    color: 'var(--muted-foreground)',
    fontStyle: 'italic',
    padding: '0 0.6em',
    overflow: 'hidden',
  },
  // The note of a picture that did not load is a note about files: the code family, at the code size.
  '.cm-md-image-label': {
    overflowWrap: 'anywhere',
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: 'calc(var(--doc-code-ratio, calc(14 / 16)) * 1em)',
  },
  // A selected image: an outline on the picture and, once it has loaded, a handle at its corner, both
  // in --handle-active (one color whether or not the pointer is on the handle).
  '.cm-md-image-selected > .cm-md-image-frame': {
    outline: '2px solid var(--handle-active)',
    outlineOffset: '1px',
  },
  '.cm-md-image-handle': {
    position: 'absolute',
    right: '-6px',
    bottom: '-6px',
    width: '12px',
    height: '12px',
    boxSizing: 'border-box',
    border: '2px solid var(--background)',
    borderRadius: '3px',
    backgroundColor: 'var(--handle-active)',
    cursor: 'nwse-resize',
    touchAction: 'none',
  },
  // The caret is somewhere else while an image is selected, so it is not drawn.
  '&.cm-image-selected .cm-content': { caretColor: 'transparent' },
  '&.cm-image-selected .cm-cursorLayer': { visibility: 'hidden' },
  // Inline code in a cell, as outside a table: the code family optically scaled to the cell's text.
  '.cm-md-table code': {
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: 'calc(var(--doc-inline-code-scale, 0.82) * 1em)',
    color: 'var(--syntax-code)',
    backgroundColor: 'var(--syntax-code-background)',
    border: '1px solid var(--syntax-code-border)',
    borderRadius: 'var(--radius)',
    padding: '0 2px',
    boxDecorationBreak: 'clone',
  },
  '.cm-md-table .cm-md-link': {
    color: 'var(--syntax-link)',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
  },
})
