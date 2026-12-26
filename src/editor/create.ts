import { defaultKeymap, history, historyKeymap, indentLess, insertTab } from '@codemirror/commands'
import { indentUnit, syntaxHighlighting } from '@codemirror/language'
import {
  Compartment,
  EditorState,
  type EditorSelection,
  type Extension,
  type StateEffect,
  type Text,
} from '@codemirror/state'
import { Decoration, drawSelection, EditorView, keymap } from '@codemirror/view'
import { appKeys, paneEscape, setPaneEscapeHandler, type PaneEscapeHandler } from './appKeys'
import { findSupport } from './find'
import { matchTicks, placedHitsField } from './matchTicks'
import { revealMark } from './revealMark'
import { scrollHold } from './scrollHold'
import { sectionFolding } from './sectionFold'
import { tokenHighlight } from './highlight'
import { listEditing } from './lists'
import { linkComplete } from './linkComplete'
import { hoverHints } from './hoverHints'
import { textDrag } from './textDrag'
import { smartPaste } from './paste'
import { structuralMove } from './structuralMove'
import { tableNav } from './tableNav'
import { wrapSelection } from './wrapSelection'
import { livePreview } from './livePreview'
import { previewSlot, SOURCE_MODE_CLASS, sourceModeAttr } from './previewMode'
import { readingSlot } from './readingView'
import { parseBeforeJumps } from './parsed'
import { markdownSupport } from './markdownSupport'
import { BUILT_IN_BODY_FAMILY, BUILT_IN_CODE_FAMILY, documentFonts } from './documentFonts'

export { SOURCE_MODE_CLASS }
import {
  contentWidthValue,
  CONTENT_PADDING_X,
  FULL_WIDTH_CLASS,
  WIDTH_VARIABLE,
} from './documentWidth'
import { GUTTER_PADDING_X, headingGutterRules, lineNumbers } from './lineNumbers'
import { stickyHeadings } from './stickyHeadings'
import { wordWrap } from './wordWrap'
import { DEFAULT_SETTINGS } from '@/lib/settings'

/** Fills its parent and scrolls inside itself, in the app's own colors. */
const frame = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--foreground)',
    backgroundColor: 'var(--background)',
    // The z-indexes inside the editor (gutter, sticky headings) order only its own layers: every
    // box, menu and hint of the app is drawn above all of them.
    isolation: 'isolate',
  },
  // CodeMirror draws a dotted outline round a focused editor by default. The caret already shows
  // where focus is, and the outline cuts across the top of the pane under the tab strip.
  '&.cm-focused': { outline: 'none' },
  // Room beside the text, on the scroller and not on the content: CodeMirror draws the highlight of
  // a whole selected line from the content box's own edge, inset only by a line's padding, so room
  // inside the content box got painted. The content box is the text column. The scrollbar still
  // stays at the pane's edge. Above and below the room is padding on the content, which CodeMirror
  // counts in its heights.
  '.cm-scroller': {
    overflow: 'auto',
    overscrollBehavior: 'none',
    paddingInline: CONTENT_PADDING_X,
  },
  // The selection and the caret are the browser's own, so a selection covers only the characters
  // (and a stub for each line break it takes), as in Obsidian: CodeMirror's drawn selection fills
  // every selected line to the edge. The theme's Selection and Caret colors apply through
  // `::selection` and `caret-color`. The theme preview, which is never focused, draws its own
  // (`drawnSelection`), and those rules color the drawn parts.
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--caret)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection':
    { background: 'var(--selection)' },
  // Selected text keeps its own colors unless the theme sets Selection foreground, which it may leave
  // out (issue #22); the root has `data-selection-foreground` only while it is set. The preview's
  // drawn selection is behind the text, so it marks the selected text instead (`selectedTextMarks`).
  ':root[data-selection-foreground] & .cm-content ::selection, :root[data-selection-foreground] & .cm-md-selected-text, :root[data-selection-foreground] & .cm-md-selected-text *':
    { color: 'var(--selection-foreground)' },
  '.cm-content': {
    caretColor: 'var(--caret)',
    padding: '1.25rem 0',
    // The text column stops at the width from settings.json and sits in the middle (documentWidth.ts).
    // The fallback is the default, for the moment before the file is read or when it cannot be.
    maxWidth: `var(${WIDTH_VARIABLE}, ${contentWidthValue(DEFAULT_SETTINGS.editor)})`,
    marginInline: 'auto',
    // The document's body font and size, from settings.json (documentFonts.ts). The fallbacks are
    // the defaults, for the moment before the file is read or when it cannot be (a test keeps them
    // equal to DEFAULT_SETTINGS).
    fontFamily: `var(--doc-font-body, ${BUILT_IN_BODY_FAMILY})`,
    fontSize: 'var(--doc-size, 17px)',
    // One line height for everything in the text (headings, lists, quotes, tables inherit it);
    // code blocks and source mode have their own.
    lineHeight: 'var(--doc-line-height, 1.6)',
  },
  // Plain-source files (JSON, code, large files) and Markdown Raw Mode stay in the code font at
  // the code size and line height, rather than the proportional Markdown body font (P9.1-T38).
  [`&.${SOURCE_MODE_CLASS} .cm-content`]: {
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    fontSize: 'calc(var(--doc-code-ratio, calc(14 / 17)) * var(--doc-size, 17px))',
    lineHeight: 'var(--doc-code-line-height, 1.5)',
  },
  // Without wrapping there is no column to keep: a long line runs out of it, so the limit waits for
  // word wrap (documentWidth.ts).
  '.cm-content:not(.cm-lineWrapping)': { maxWidth: 'none', marginInline: '0' },
  // The app's own JSON files keep the whole width (documentWidth.ts).
  [`&.${FULL_WIDTH_CLASS} .cm-content`]: { maxWidth: 'none', marginInline: '0' },
  // The line-number gutter (lineNumbers.ts). Off, it takes no room. On, the gutter comes before the
  // text column, which would be centered in what is left of the pane with the gutter at the edge of
  // the window. The column steps off the left margin and the gutter takes that free space instead,
  // so the pair sits in the middle with the numbers against the text.
  '&:not(.cm-lineNumbersOn) .cm-gutters': { display: 'none' },
  // The gutter stays at the pane's edge and the column keeps its room from it as a margin, in every
  // mode (wrapped, not wrapped, full width), so the scroller gives up its room on that side.
  '&.cm-lineNumbersOn .cm-scroller': { paddingInlineStart: '0' },
  '&.cm-lineNumbersOn .cm-content': { marginInlineStart: CONTENT_PADDING_X },
  '&.cm-lineNumbersOn .cm-gutters': {
    marginInlineStart: 'auto',
    backgroundColor: 'var(--gutter)',
    color: 'var(--gutter-foreground)',
    border: 'none',
    fontFamily: `var(--doc-font-code, ${BUILT_IN_CODE_FAMILY})`,
    // 0.9 times the code size (`fonts.codeSize` as a ratio of the text size, times the text size).
    fontSize: 'calc(var(--doc-code-ratio, calc(14 / 17)) * var(--doc-size, 17px) * 0.9)',
    // The height of one line of body text, as a length: a number sits on the middle of the line it
    // names at any line height, however small the number's own size is.
    lineHeight: 'calc(var(--doc-line-height, 1.6) * var(--doc-size, 17px))',
    userSelect: 'none',
  },
  // In plain-source and Raw Mode, each line is `codeLineHeight * codeSize`, so the gutter matches.
  [`&.cm-lineNumbersOn.${SOURCE_MODE_CLASS} .cm-gutters`]: {
    lineHeight:
      'calc(var(--doc-code-line-height, 1.5) * var(--doc-code-ratio, calc(14 / 17)) * var(--doc-size, 17px))',
  },
  // The same room on both sides of the digits (CodeMirror's own is 5px on the left and 3px on the
  // right, and the numbers are right-aligned).
  '&.cm-lineNumbersOn .cm-lineNumbers .cm-gutterElement': {
    paddingLeft: GUTTER_PADDING_X,
    paddingRight: GUTTER_PADDING_X,
  },
  ...headingGutterRules(),
  '&.cm-lineNumbersOn .cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'var(--foreground)',
  },
})

/**
 * Keys the app's own commands use, taken out of CodeMirror's default keymap so they reach the
 * command registry. The app listens in the bubble phase and leaves a key the editor handled alone,
 * so an editor binding for the same key would win. Alt+Left and Alt+Right are CodeMirror's
 * syntax-wise caret moves on Windows. They were history until P9.3-T89 and now do nothing, rather than
 * move the caret for someone who still expects to go back.
 */
export const APP_KEYS: ReadonlySet<string> = new Set([
  'Alt-ArrowLeft',
  'Alt-ArrowRight',
  // CodeMirror's "select parent syntax"; here it is italic (P5-T4).
  'Mod-i',
])

/** CodeMirror's default keys, less the ones the app takes. */
export const editorKeymap = defaultKeymap.filter(
  (binding) => binding.key === undefined || !APP_KEYS.has(binding.key),
)

/**
 * Tab and Shift+Tab stay in the editor, as in other Markdown editors: Tab inserts a tab at the caret
 * (or indents the selected lines) and Shift+Tab outdents. List items get their own Tab first
 * (`lists.ts`, at a higher precedence). A read-only document lets the key move focus.
 */
const tabKeys: Extension = [
  keymap.of([{ key: 'Tab', run: insertTab, shift: indentLess }]),
  // One tab is one level, so Shift+Tab takes back exactly what Tab put in.
  indentUnit.of('\t'),
]

/**
 * A mark on the text of each selected range, for a view that draws its own selection: the drawn
 * selection lies behind the text, so `::selection` never colors it, and Selection foreground reaches
 * the text through this mark instead.
 */
const selectedTextMark = Decoration.mark({ class: 'cm-md-selected-text' })
const selectedTextMarks = EditorView.decorations.compute(['selection'], (state) =>
  Decoration.set(
    state.selection.ranges
      .filter((range) => !range.empty)
      .map((range) => selectedTextMark.range(range.from, range.to)),
    true,
  ),
)

/**
 * CodeMirror's own selection and caret, drawn in layers. Only the theme preview takes it: that view
 * is never focused, so the browser would draw nothing, and it must show a selection and a caret.
 */
export const drawnSelection: Extension = [drawSelection(), selectedTextMarks]

/** What every document gets, with or without the Markdown parser. */
const common: Extension = [
  appKeys,
  history(),
  keymap.of([...editorKeymap, ...historyKeymap]),
  wordWrap,
  lineNumbers,
  documentFonts,
  frame,
  tabKeys,
  textDrag(),
  findSupport(),
  revealMark(),
  paneEscape,
  matchTicks(),
  stickyHeadings,
  scrollHold(),
]
const withParser: Extension = [
  common,
  markdownSupport(),
  sectionFolding(),
  syntaxHighlighting(tokenHighlight),
  tableNav(),
  listEditing(),
  linkComplete(),
  structuralMove(),
  wrapSelection(),
  smartPaste(),
]

export interface StateOptions {
  /**
   * False gives plain source: no Markdown parser and no highlighting, which is what a file above
   * the size cutoff opens as. Live preview joins the parser in Phase 3.
   */
  parser?: boolean
  /** True adds live preview. It needs the parser, so plain source never gets it. Off by default here. */
  preview?: boolean
}

/** A document's state: its text, undo history and extensions. One per open file. */
export function createState(
  doc: string,
  extensions: Extension = [],
  options: StateOptions = {},
): EditorState {
  const parsing = options.parser !== false
  const preview = parsing && options.preview === true ? livePreview() : []
  return EditorState.create({
    doc,
    extensions: [parsing ? withParser : [common, sourceModeAttr], preview, extensions],
  })
}

/**
 * The headless state that owns a document: its text, undo history and line endings. No view ever
 * shows it. Views show follower states, which hand their edits to this one.
 */
export function createMasterState(doc: string, extensions: Extension = []): EditorState {
  return EditorState.create({ doc, extensions: [history(), placedHitsField, extensions] })
}

/** What every follower gets: the default keys without history, which lives on the master. */
const followerBase: Extension = [
  // The app's own shortcuts first, so a rebinding wins over a key of the editor's own (ISC-402).
  appKeys,
  keymap.of(editorKeymap),
  wordWrap,
  lineNumbers,
  documentFonts,
  frame,
  tabKeys,
  // Drag-to-move for selected text, on pointer events (P5-T7).
  textDrag(),
  // Find and replace: the query lives on the state, the bar in the pane (P7-T1).
  findSupport(),
  // The match a search result jumped to, until the caret moves.
  revealMark(),
  // Pane-level Escape (e.g. closing the Find/Replace bar) after editor states, before search marks.
  paneEscape,
  // Ticks along the scrollbar for the find matches and the folder search hits (P7-T6).
  matchTicks(),
  // Hints for things drawn in the editor, in the shadcn tooltip's colors (ISC-226).
  hoverHints(),
  // The headings over the top visible line; it draws only where a document gives it a source.
  stickyHeadings,
  // The height stays while the scrollbar is pressed, so the thumb follows the pointer.
  scrollHold(),
  // Reading view, off until the tab is switched to it (P9.2-T29).
  readingSlot(),
]

/** The parser and all that needs it, which a tab above the size limit gets only on request. */
const parsingSlot = new Compartment()

/** Live preview rides with the parser, so a tab drawn as plain source gets neither. */
function parsingExtensions(parser: boolean, needingIt: Extension): Extension {
  return parser
    ? [
        markdownSupport(),
        sectionFolding(),
        previewSlot(),
        parseBeforeJumps,
        tableNav(),
        listEditing(),
        linkComplete(),
        structuralMove(),
        wrapSelection(),
        smartPaste(),
        needingIt,
      ]
    : sourceModeAttr
}

/**
 * Gives a follower's state the Markdown parser and live preview, or takes both away (P9.1-T64).
 * The text, the caret and the undo history are not touched.
 */
export function parsingEffect(parser: boolean, needingIt: Extension): StateEffect<unknown> {
  return parsingSlot.reconfigure(parsingExtensions(parser, needingIt))
}

export interface FollowerOptions {
  /** The master's text. The follower shares it rather than copying it. */
  doc: Text
  /** Where the caret starts. Defaults to the start of the document. */
  selection?: EditorSelection | undefined
  /** False gives plain source, as for a file above the size cutoff. */
  parser?: boolean | undefined
  /** Extensions that do nothing without the parser, so plain source leaves them out. */
  needingParser?: Extension
  extensions?: Extension
}

/**
 * The state one tab shows in a view. It has no undo history: it is wired to its document with
 * `followerSync` (passed in `extensions`), which sends its edits to the master.
 */
export function createFollowerState(options: FollowerOptions): EditorState {
  const parsing = parsingSlot.of(
    parsingExtensions(options.parser !== false, options.needingParser ?? []),
  )
  return EditorState.create({
    doc: options.doc,
    ...(options.selection === undefined ? {} : { selection: options.selection }),
    extensions: [followerBase, parsing, options.extensions ?? []],
  })
}

/** The empty, untypeable state a pane shows while a tab's text is being parsed. */
export function blankState(): EditorState {
  return EditorState.create({
    extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false)],
  })
}

export interface ViewOptions {
  /** Called on Escape after higher-priority editor states and before folder-search marks. */
  onEscape?: PaneEscapeHandler | undefined
}

/** A view that shows `state` inside `parent`. One per pane. */
export function createView(
  parent: HTMLElement,
  state: EditorState,
  options?: ViewOptions,
): EditorView {
  const view = new EditorView({ state, parent })
  if (options?.onEscape !== undefined) setPaneEscapeHandler(view, options.onEscape)
  return view
}
