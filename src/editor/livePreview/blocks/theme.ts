import { EditorView } from '@codemirror/view'
import { BUILT_IN_BODY_FAMILY, BUILT_IN_CODE_FAMILY } from '../../documentFonts'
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
  },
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
  // A Mermaid diagram: the shared container, in a row with the item's invisible indent, the room
  // around it padding (no margin). Pele colours itself from the --pele-* variables, which come from
  // the theme's tokens, so a theme change re-skins a drawn diagram with no redraw.
  '.cm-md-mermaid-block': { display: 'flex', alignItems: 'flex-start', padding: '0.55em 0' },
  '.cm-md-mermaid-block.cm-md-list-end': { paddingBottom: LIST_GAP },
  '.cm-md-mermaid-block > .cm-md-box-mermaid': {
    flex: '1 1 auto',
    minWidth: '0',
    '--pele-bg': 'var(--box-background)',
    '--pele-fg': 'var(--foreground)',
    '--pele-muted': 'var(--muted-foreground)',
    '--pele-line': 'var(--muted-foreground)',
    '--pele-surface': 'var(--card)',
    '--pele-surface-alt': 'var(--muted)',
    '--pele-border': 'var(--border)',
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
    '--pele-font': `var(--doc-font-body, ${BUILT_IN_BODY_FAMILY})`,
    '--pele-font-mono': `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    color: 'var(--foreground)',
    fontFamily: 'var(--pele-font)',
    cursor: 'default',
  },
  // A diagram is never drawn larger than it is; one wider than the column shrinks to fit it.
  '.cm-md-diagram': { display: 'flex', justifyContent: 'center', overflow: 'hidden' },
  // A sequence diagram's lifelines are drawn in the border colour, which a theme keeps close to the box's
  // own background (a contrast of 1.1 to 1.2 in all four themes). They are the line colour, softened, so
  // they can be followed from a participant down: 2.5 to 4.2 against the box. The panel has the same rule
  // (DiagramPanel.vue).
  '.cm-md-box-mermaid .pele-lifeline': { stroke: 'var(--pele-line)', strokeOpacity: '0.75' },
  // A Gantt task that is under way. Pele fills it with the accent at a quarter of its strength, which is
  // 1.35:1 to 1.9:1 against the box in the four themes, and Sepia's accent is brown. It is the fifth chart
  // colour instead (a teal in Dark, Light and Sepia, held to 3:1 against the background by every theme),
  // solid, with its label in the background colour. The panel has the same rule (DiagramPanel.vue).
  '.cm-md-box-mermaid .pele-gantt .pele-active rect': {
    fill: 'var(--diagram-series-5)',
    fillOpacity: '1',
    stroke: 'var(--diagram-series-5)',
  },
  '.cm-md-box-mermaid .pele-gantt .pele-active .pele-label': { fill: 'var(--background)' },
  // A task that is done keeps its quiet fill, but its outline was the border colour, 1.2:1 to 1.5:1 against
  // the section band: in Dark and Monochrome the bar could hardly be seen. It is the line colour, softened.
  '.cm-md-box-mermaid .pele-gantt .pele-done rect': {
    stroke: 'var(--pele-line)',
    strokeOpacity: '0.6',
  },
  // The figure, and the host in it, are the whole width of the box, so Pele lays a diagram out for that
  // width whatever width the drawing is given. Over the host lies the chrome, a box as wide as the drawing
  // (diagramDrawing.ts) that carries the outline of a selected diagram, its handle and its controls.
  '.cm-md-diagram-figure': { position: 'relative' },
  '.cm-md-diagram-chrome': {
    position: 'absolute',
    inset: '0',
    display: 'flex',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  '.cm-md-diagram-chrome-box': { position: 'relative', width: '100%', height: '100%' },
  '.cm-md-diagram-chrome-box > *': { pointerEvents: 'auto' },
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
  '.cm-md-diagram-figure:hover .cm-md-diagram-controls, .cm-md-diagram-controls:hover': {
    opacity: '1',
  },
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
  // The reason over the source, left-aligned, not centred like a drawing.
  '.cm-md-diagram-failed > .cm-md-diagram': { display: 'block' },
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
  '.cm-md-image-label': { overflowWrap: 'anywhere' },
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
