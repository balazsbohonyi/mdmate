# Phase 9.2: Mermaid and math

**Goal:** formulas and Mermaid diagrams written in a note are drawn where they are written, in every theme, and a diagram can be read at any size: zoomed and panned in place, or watched in a floating panel while its source is edited.

**Why now:** the owner decided on 2026-12-02 to add both before the release work in Phase 10, which reverses the scope line of 2026-11-07 ("Math and Mermaid. Later, as separately loaded chunks."). The design was settled in one interview the same day; `decisions.md` keeps every answer and its reason, and the ISA's Decisions section has the same choices.

## How the phase runs

- **One task, one commit.** Tasks are `P9.2-T1` to `P9.2-T49`, with the subject `[P9.2-Tn] Short imperative description`.
- **Claims first.** F16 (Math) and F17 (Mermaid diagrams) are written open in `ISA.md` with this plan (ISC-960 to ISC-1013). Each task's commit sets its claims to `[x]`. A probe fails on the old code first.
- **Order:** T1 first, then T2, then the rest in order. Math (T3, T4) comes before diagrams because it is smaller and tests the parser and widget plumbing the diagrams then use. T2 lands before any of the new packages is added. **Phase 9.2 is done: T1 to T49 are closed, and every claim it wrote is `[x]` (the owner's real-window checks included).**
- **T1 is a gate.** If Pele fails the spike, the owner decides on mermaid.js 12 as plan B before T5 starts, and this plan and the F17 claims that name Pele are reworded with a `refined:` Decisions row.
- **Lazy by rule.** KaTeX, Pele, DOMPurify and the Mermaid tokenizer load only when a document needs them. The startup and typing gates (ISC-4 to ISC-7) must hold.
- **Branch:** `feat/phase-09.2-mermaid-and-katex`.

## P9.2-T1: Spike: Pele against mermaid.js

**The question:** does Pele (`pele` on npm, Obsidian's Mermaid renderer, MIT) draw our diagrams well enough to replace mermaid.js inside mdmate?

**How:** a throwaway page under `pnpm dev`, never committed, draws the fixture diagrams (flowchart, sequence, class, state, ER, gantt, pie, mindmap) with Pele and with mermaid.js 12, in all four themes. Record:

- gzip size of what each loads for the fixture, and Pele's per-type chunks through `pele/lazy`;
- render time per diagram;
- whether each runs under our CSP: no `eval`, no `blob:` workers, fonts and styles from our own files;
- whether Pele can build DOM (`mount()`) or only return an SVG string, which decides how much of the D20 insertion path T5 needs;
- the list of `--pele-*` variables, for the theme mapping in T5;
- Pele's zoom options. Its built-in zoom uses Ctrl+wheel, which zooms the app here (P9.1-T3), and double-click, which shows the source here. T1 decides between setting Pele's zoom to Alt with double-click off, and turning it off and building T8 on `zoomAbout` from `src/workbench/imageView.ts`;
- how author `classDef` and `style` colours come out.

**Decisions:** go or no-go, with the numbers, in `decisions.md`. Pin Pele's exact version on go; it moves fast.

**Done when:** the owner has read the spike notes and screenshots and chosen. No claim closes.

## P9.2-T2: Lazy-bundle guard

**The change:** the `no-math-mermaid` rule in `scripts/check-arch.mjs` (ISC-73, dropped) becomes `math-mermaid-lazy`: KaTeX, Pele, DOMPurify and the Mermaid tokenizer may be dependencies, but nothing in the entry bundle may import them statically. Model it on `languages-lazy`. README line 47 stops saying mdmate has no math or diagrams.

**Tests:** `tests/scripts/checkArch.test.ts`. The rule fails on a planted static import of each package and passes on a dynamic `import()`.

**Done when:** `pnpm check` and `pnpm test:web` are green. Closes ISC-1007.

## P9.2-T3: Math parser

**The change:** a small `@lezer/markdown` extension, registered in `src/editor/markdownSupport.ts`, makes math a real node. Inline: `$…$`. Block: a line that is only `$$…$$`, and the lines from a `$$` line to the next `$$` line. A fence whose language word is `math` counts as display math. `\(…\)` and `\[…\]` are not math.

**Why a parser and not a scan:** with a scan, `$a_b_c$` would still be emphasis to the parser, and the live-preview layer would hide and style marks inside the formula. As a node, every other layer skips it.

**Rules:** `\$` is not a delimiter. A `$` followed by a space or a digit opens nothing (`$5`, `costs $ 3`). Dollars in inline code and fenced code are not math. An unclosed `$$` block is not math.

**Tests:** `tests/editor/mathParse.test.ts`. Every form, every rule above, and math inside table cells, list items and blockquotes.

**Done when:** `pnpm check` and `pnpm test:web` are green. Closes ISC-960 to ISC-966.

## P9.2-T4: Math rendering

**The change:** KaTeX 0.19.1, loaded lazily on the first math node, with HTML output. Its fonts ship as files: the CSP has `font-src 'self'` and `vite.config.ts` inlines nothing.

- Inline math is a replace widget in the inline layer. Display math is a block kind `math` in `blocks/scan.ts` and `blocks/widgets.ts`, centred, with `eq()` and `estimatedHeight`.
- A selection touching math shows its source, edges included, as everywhere else. A click on drawn math puts the caret in its source. There is no select state and no resize.
- Invalid TeX: the source in the error colour, and KaTeX's message in a `data-hint` (`src/editor/hoverHints.ts`). No native `title`.
- Setting `editor.math`, on by default: `src/lib/settings.ts`, `settingsFile.ts`, a Settings row, a palette toggle in `quick.ts`, and a live refresh in `features/settings/store.ts`.
- Colours come from the theme's text tokens.

**Decisions:** no copy-tex. A copy in the editor takes the document's text (`src/editor/sourceCopy.ts`), so the TeX is copied already; copy-tex only fixes copies of rendered HTML. No mhchem (in `ideas.md`).

**Risk:** D3 promises display math in list items and blockquotes, but the block layer draws only top-level blocks and tables in lists. T4 either extends the block scan to these two cases or draws them with a replace decoration outside the block field, and records which in `decisions.md`.

**Tests:** `tests/editor/math.test.ts` (drawn and shown states, click, errors, tables, lists, quotes, the setting), `tests/lib/settingsFile.test.ts`. Real window in all four themes, with the network log open for ISC-973.

**Done when:** `pnpm check` and `pnpm test:web` are green, the screenshots in all four themes are taken, and the owner has reviewed them. Closes ISC-967 to ISC-977.

## P9.2-T5: Mermaid widget

**The change:** a fence whose language word is `mermaid`, at the top level or in a list item, with no selection touching it, is a block widget drawn by Pele inside the shared container (`cm-md-box cm-md-box-whole` from `src/editor/livePreview/box.ts`). The phase-04 note that this class was never drawn (`untested.md` row 40) is closed. In a blockquote it stays code.

- **Look:** the `--pele-*` variables are set from theme tokens, plus new `--diagram-*` tokens where no token fits, in all four theme files, `tokens.css`, `src/lib/themeTokens.ts` and `src/lib/themeTokenUsage.ts`. No `!important`. Author `classDef` and `style` colours are kept. Text uses the document's body font.
- **Size:** natural size, never scaled up; wider than the column, it shrinks to fit.
- **Theme change:** re-skin through the variables, with the MutationObserver pattern of `src/editor/minimap.ts`.
- **States:** an invalid diagram shows the error over its source in the error colour. A type Pele cannot draw shows its source with a "not supported" note.
- **Safe insertion:** use Pele's DOM output if T1 found one. Otherwise one module parses the SVG string with `DOMParser` (`image/svg+xml`), cleans it with DOMPurify and imports the nodes. `no-unsafe-html` keeps no exception.
- **Setting:** `editor.mermaid`, on by default, the same way as `editor.math`.
- **Widget kind:** the other code that knows widget kinds learns the new one: `minimapPreview.ts`, `lineNumbers.ts`, `textDrag.ts` and `perf/scrollStability.ts`.

**Tests:** `tests/editor/mermaid.test.ts`. A planted `<script>` and `onload` in a label are absent from the page.

**Done when:** `pnpm check` and `pnpm test:web` are green, and the fixture diagrams are screenshotted in all four themes. Closes ISC-978 to ISC-987.

## P9.2-T6: Diagram selection and resize

**The change:** diagrams use the image selection model (`blocks/imageSelect.ts`).

- A click selects: the diagram stays drawn, with the selected frame and the resize handle, and the caret is hidden.
- Double-click, Enter, or an arrow key stepping in shows the source.
- Escape deselects. Delete and Backspace remove the whole fence as one undo step. Copy and cut take the source.
- The handle (`blocks/imageHandle.ts`) changes the width live and, on release, writes `width=N` after the language word as one undo step (` ```mermaid width=480 `). A fence with `width=N` opens at that width. GitHub and Obsidian read only the first word of the info string.

**Tests:** `tests/editor/mermaidSelect.test.ts`.

**Done when:** `pnpm check` and `pnpm test:web` are green, and the owner has tried it in the real window. Closes ISC-988 to ISC-992.

## P9.2-T7: Mermaid source highlighting

**The change:** our own `StreamLanguage` tokenizer for Mermaid, resolved lazily for the word `mermaid` in `src/editor/codeLanguages.ts`. `@codemirror/language-data` has no Mermaid, and `codemirror-lang-mermaid` was last published in 2023. It colours the diagram keyword on the first line, `%%` comments and `%%{…}%%` directives, arrows and links, bracketed labels and strings, and common keywords (`subgraph`, `end`, `participant`, `class`, `state`, `section` and the like), with the existing `--syntax-*` tokens.

**Tests:** `tests/editor/mermaidLanguage.test.ts`.

**Done when:** `pnpm check` and `pnpm test:web` are green, and a screenshot of a source in all four themes is taken. Closes ISC-993.

## P9.2-T8: Pan and zoom in place

**The change:** what T1 chose, either Pele's zoom set up as below or our own transform built on `zoomAbout`.

- Controls appear at the top right on hover: zoom out, zoom in, reset, expand. Icons are Lucide shapes built with `createElementNS`, as in `livePreview/codeCopy.ts`, with `data-hint`s.
- Alt+wheel zooms about the pointer. The plain wheel scrolls the editor, and Ctrl+wheel zooms the app as before (`src/workbench/zoomWheel.ts`).
- Dragging a zoomed-in diagram pans it. A press that moves less than 3 px is a click, so it still selects.
- Double-click stays "show source" (T6).
- Zoom and pan are kept per diagram while the app runs and never written to the file.

**Tests:** `tests/editor/diagramZoom.test.ts`.

**Done when:** `pnpm check` and `pnpm test:web` are green, and the owner has tried it in the real window. Closes ISC-994 to ISC-997.

## P9.2-T9: Floating preview panel

**The change:** a floating panel inside the main window, with rounded corners, that shows one diagram.

- **Live preview:** with `editor.mermaidLivePreview` on (the default), the caret entering a Mermaid source opens the panel on that diagram, and the caret leaving it hides the panel. It follows the block the caret is in. It redraws within 300 ms of the last keystroke. While the source is invalid it keeps the last good drawing and shows the error in a strip.
- **Expand:** the expand control (T8) opens the same panel on its diagram, whatever the setting.
- **Inside the panel:** the plain wheel zooms about the pointer, and dragging pans.
- **Window:** it moves by its header, resizes from its edges and corner, and stays inside the window. It opens again where it was left, at the size it had. Its first place is the bottom right of the editor pane.
- **Close and reopen:** closing a panel that live preview opened writes `editor.mermaidLivePreview: false`. A preview button in the raw Mermaid block, before the copy button and with a `data-hint`, writes `true` and opens the panel. Closing a panel the expand control opened leaves the setting alone. The setting also has a Settings row and a palette toggle.
- **Focus:** the panel takes no focus when it opens or redraws, so typing stays in the editor.

**How:** the panel is a Vue component outside `src/editor/` (`no-vue-in-editor`). The editor tells it which diagram to show through a facet, as `codeCopy` hands the app its clipboard.

**Out:** a separate OS window for the panel (in `ideas.md`).

**Tests:** `tests/editor/diagramPanel.test.ts` for the editor side, and a jsdom test for the component.

**Done when:** `pnpm check` and `pnpm test:web` are green, and the owner has used it in the real window. Closes ISC-998 to ISC-1006.

## P9.2-T10: Speed, other surfaces and docs

**The change:**

- **Perf:** a fixture note `tests/fixtures/math-mermaid.md` with every math form and diagram type. A perf note built from it with 300 inline formulas, 40 display blocks and 25 diagrams gets a typing scenario and a scroll-stability run. The first-diagram time is measured too.
- **Preview minimap:** paints math and diagrams as boxes at the height they take on the page.
- **Theme preview:** the note (`src/features/themes/preview/previewNote.ts`) gets a formula and a small diagram.
- **Docs:** `ai-docs/architecture/architecture.md` (live preview table, the Security section on rendered SVG, the Settings section), the `AGENTS.md` status, and the README feature list.

**Done when:** the release perf numbers are in Verification, `pnpm check` and `pnpm test:web` are green, and the owner's review in all four themes is done. Closes ISC-1008 to ISC-1013.

## P9.2-T11: Diagrams drawn like images

**Why:** in the owner's review of T10 (ISC-1013) a rendered diagram sat centred inside a full-width code box, which looked wrong beside an image and beside MarkdownWeave. The design was settled in an interview on 2026-12-03 (owner answers Q1 to Q8, in `decisions.md`).

**The change:**

- **No box:** a drawn diagram has no border, fill or padding of its own. It is left-aligned at its natural width on the page background, shrunk only when wider than the column. The container with the fences shows only while the source is shown. The diagram colours are tuned against the page background and not against the box.
- **Hover and selection:** a faint border on hover; a click shows the selection outline and the resize handle only. The zoom controls stay hover controls at the top right, with a new edit-source (`</>`) control after expand. Alt+wheel zoom and drag pan are clipped to the diagram's own rectangle.
- **Escape:** from the source, Escape moves the caret out and selects the drawn diagram; a second Escape deselects it; Delete removes it; Enter or an arrow goes back into the source. Search marks and popups take the first Escape. A source has a show-rendered button before its preview button.
- **Errors:** a diagram that cannot be drawn is a small bordered note in place of the drawing, the only box left.
- **Gantt:** the odd section bands get a faint tint (`--muted`) only if removing the box does not already fix the unfilled bands.
- **Minimap:** a sigma in the box of display math and a three-node flowchart glyph in the box of a diagram, centred, fixed size up to 20 px in the text colour, none in a box too short for it.

**Out:** small rendered diagrams in the minimap (a possible later option).

**Done when:** `pnpm check`, `pnpm test:web` and the scroll scenario are green, the real window shows it in four themes, and the owner's combined review of T10 and T11 is done. Closes ISC-1016 to ISC-1026.

## P9.2-T12: Minimap boxes, muted marks, centring setting and the gallery fixture

**Why:** after the owner's "everything looks great" on T10 and T11 (2026-12-03), four follow-ups in one message: the minimap should show diagrams as fill-width boxes like formulas; its marks are too loud; some editors (VS Code) centre diagrams and others (Obsidian) do not, so make it a setting; and a bigger fixture is wanted to judge how every diagram type and heavier math looks.

**The change:**

- **Minimap:** a diagram box takes the formula box's geometry (half the text column, centred, the same padding). The sigma and the flowchart glyph are drawn in `syntax-marker`, the dim punctuation colour of each theme, not the text colour.
- **Setting:** `editor.centerDiagrams`, off by default, a switch in the Editor category, live. It sets `--doc-diagram-align` (`flex-start` or `center`) with the other document variables; the host and the overlay line up by it, `fitChrome` clips the host to the drawing with half the spare room each side, and the resize handle grows the width twice the pointer's move when centred. The widget's own measure of the drawing's width (`drawnWidth`) was never read and is gone.
- **Fixture:** `tests/fixtures/math-mermaid-gallery.md`: heavier math (several expressions one under another in one block, aligned, gathered, matrices, cases, arrays, long and nested forms, math in a list, a quote and a table) and all 58 sources of https://pele.run/examples (MIT) in the gallery's order, the beta types last. `galleryFixture.test.ts` keeps it whole.

**Out:** a per-diagram alignment; centring the preview panel's drawing; styling and colour changes the gallery may suggest (the owner judges the look first).

**Done when:** `pnpm check`, `pnpm test:web` and the scroll scenario are green, the real window shows the setting on and off and the minimap in four themes, and the owner has looked at the gallery. Closes ISC-1027 to ISC-1033.

## P9.2-T13: Full-width boxes, corner marks, diagram font, group, menu and Ctrl+.

**Why:** the owner passed ISC-1033 ("the gallery looks great") and sent eight follow-ups on 2026-12-04: "fill width" meant the full column; the minimap marks should be smaller, in the top right corner, and the diagram's should be the Mermaid logo; the centring switch belongs in the command launcher; a diagram font setting (Code font is better); a group for the math and Mermaid settings; a shorter app menu; and a key to open the menu.

**The change:**

- **Minimap:** boxes take the whole column. Marks are 13 px, in the top right corner with 2 px of room that shrinks to fit a short box. The diagram mark is the Mermaid logo (Simple Icons path, 24 unit square), drawn by a new `brush.shape` that fills a cached `Path2D`; the sigma stays rectangles.
- **Commands:** Toggle Center Diagrams (`view.toggleCenterDiagrams`, no key); Open Menu (`app.openMenu`, `Mod+.`) sharing `menuOpen` from `src/shell/menuState.ts` with the title bar menu, which is now controlled and hands the focus to the editor when the key opened it.
- **Setting:** `editor.diagramFont` (`code` default, `body`, `system`), a dropdown, `--doc-diagram-font` from `documentFonts.ts`, which `--pele-font` takes in the page and the preview panel.
- **Settings page:** the five math and diagram rows are the group "Math & Mermaid", after the other Editor rows.
- **Menu:** Find Next and Find Previous are out of `MENU_LAYOUT`; the commands and keys stay.

**Out:** per-diagram fonts; changing the math font; a shrink-to-fit box for short formulas.

**Done when:** `pnpm check`, `pnpm test:web` and `pnpm check:rust` are green and the real window shows the changes. Closes ISC-1034 to ISC-1041; ISC-1042 is the owner's.

## P9.2-T14: A width taken out of the fence resets the view

**Why:** the owner passed the T13 changes ("everything looks great") and asked that a diagram whose fence loses its `width=N` word, which a resize wrote, also resets its view.

**The change:** `noteDiagramWidth(code, width)` in `diagramZoom.ts` remembers the width each diagram text was last drawn with; the widget calls it before `attachZoom`, and a width that was there and is now null forgets the remembered view, so the diagram is drawn fitted at its natural size. A changed width keeps the view.

**Out:** a reset when the width is changed by hand; the preview panel, which has its own view.

**Done when:** `pnpm check` and `pnpm test:web` are green; ISC-1043 closes on the test, ISC-1044 is the owner's.

## P9.2-T15: The panel follows its own diagram with the live preview off

**Why:** the owner found that the preview panel did not show edits typed in the source of a Sankey and a requirement diagram.

**The change:** with the live preview off, a panel opened by the expand control followed nothing. `store.ts` now tracks the view whose caret is in the source of the diagram the panel shows (`followExpanded`) and takes that diagram's edits into the same entry. It still does not follow the caret to other diagrams with the setting off.

**Out:** a setting to make an expanded panel follow the caret; the two sizes of the panel (T16).

**Done when:** `pnpm check` and `pnpm test:web` are green; ISC-1045 closes on the tests, ISC-1046 is the owner's.

## P9.2-T16: Two sizes for the preview panel, and a maximize button

**Why:** a double click on the panel header went to the first (small) size before the whole window, and there was no button for it, as a window has.

**The change:** `sizing` is `free` or `full`. A button before the close button (Square and Copy as in the title bar, hints Maximize and Restore) and a double click of the header toggle them. `full` is never saved, so the own size stays the dragged one, or the first place and size until a drag.

**Out:** a third size; saving the whole window as a size.

**Done when:** `pnpm check` and `pnpm test:web` are green; ISC-1047 closes on the tests, ISC-1048 is the owner's.

## P9.2-T17: One clear model for the live preview setting

**Why:** the owner did not understand how the live preview is turned on and off: the setting was changed by the settings, by the preview button and by closing the panel.

**The change:** only the settings change `editor.mermaidLivePreview`. With it on, the preview button of a Mermaid source is drawn (a new view switch, `livePreviewEnabled`), and the panel opens when the caret enters a source and follows it between diagrams. Closing the panel closes it and nothing else; it stays closed while the caret stays in that diagram (`dismissed` in `store.ts`). The expand control is always there; with the setting off its panel still shows the edits of its own diagram (T15). The Settings row says all this.

**Out:** a toggle button or a "Live" label in the panel header (the owner chose neither).

**Done when:** `pnpm check` and `pnpm test:web` are green; ISC-1049 closes on the tests, ISC-1050 is the owner's.

## P9.2-T18: No gap where the preview button was

**Why:** with the live preview off the preview button is not drawn, but the show-rendered button kept the place two steps from the right edge, leaving a gap before the copy button (owner screenshot).

**The change:** `.cm-md-rendered` sits one step from the right edge, and two steps when a preview button follows it (`:has(+ .cm-md-preview)`), in `livePreview/theme.ts`.

**Done when:** `pnpm check` and `pnpm test:web` are green; ISC-1051 closes on the test, ISC-1052 is the owner's.

## P9.2-T19: A CI failure from CRLF line ends

**Why:** the Windows CI job failed on the first push: the centring test of T12 reads `blocks/theme.ts` and looks for a string with `
`, and the CI checkout has CRLF.

**The change:** the test makes the line ends LF after reading. No source changed.

**Done when:** the Windows CI job is green.

## P9.2-T20: Fit the diagram on maximize and on restore

**Why:** a diagram is mostly smaller than the whole window, and a zoom made in one size does not suit the other (owner).

**The change:** `toggleMaximized` forgets the zoom and fits again after the size changes; the fit in the maximized panel may enlarge a diagram up to three times its natural size (`fitPlacement` takes the limit; `DiagramPanel.vue` passes it).

**Done when:** `pnpm check` and `pnpm test:web` are green; ISC-1054 closes on the tests, ISC-1055 is the owner's.

## P9.2-T21 to P9.2-T26: HTML in Markdown

**Why:** mdmate draws a single-line `<img>` and shows every other HTML as source. `<mark>TODO:</mark>` stays literal, and a README that opens with `<div align="center"><img …><h1>…</h1></div>` is a block of source. The owner asked for the minimum that makes real documents look as they do on GitHub, Obsidian and VS Code (2026-12-04).

**The tasks (the approved plan, in order):**

- **T21:** the `editor.html` setting, `editor/htmlTag.ts` (the one tag reader, which the `<img>` reader now uses) and `editor/htmlAllowlist.ts` (the tags and attributes, as data).
- **T22:** inline pairs: a stack by name over the `HTMLTag` nodes of a paragraph, a mark over the content, the tags hidden unless the caret touches the pair; unpaired and unsupported tags stay source; the highlight tokens for `<mark>`.
- **T23:** HTML comments dimmed; a spike for `<br>` as a real line break, falling back to a dimmed marker.
- **T24:** an `HtmlBlockItem` and `HtmlBlockWidget` for an `HTMLBlock` that is not only `<img>` lines, built by an allowlist walker over an inert `DOMParser`, never `innerHTML`; images through the image rules; `align`; links as Markdown links.
- **T25:** `<details>/<summary>` inside one block; list-item containers; heights and caret edge cases; the Riftle README header as a fixture.
- **T26:** documents.

**Decided with the owner:** see the section of `decisions.md` of the same name. Not in this phase: folding the split `<details>`, a `style` subset, HTML tables, lists and quotes.

## P9.2-T27 to P9.2-T33: Developer tools and Reading view

**Why:** the owner asked on 2026-12-05 for one developer tools command instead of two, and for an Obsidian-style Reading view: a read-only rendering of a Markdown tab, switched per tab by a button, that can be opened to the right of an editing tab with the two linked so they scroll together. Claims: ISC-1099 to ISC-1136 (F12 block and F18). Every answer and its reason: `decisions.md`, section "Reading view and developer tools".

**The model:** a view (`live`, `source`, `reading`) belongs to a tab, in a new `src/workbench/viewMode.ts` that replaces the per-pane `rawMode.ts`. Ctrl+E (Toggle Raw Markdown) flips `source` and `live`, and from `reading` goes to `source`. The button flips `reading` and the last editing view the tab had. A link is a pair of tab ids in `src/workbench/tabLinks.ts`, used only by scrolling and the tab strip; it never reads or writes a view.

- **T27: Developer tools.** Delete the `openDevtools` command and `openOrCloseDevtools`; `toggleDevtools` takes `F12`. Reword the tests of ISC-249 and ISC-853, and drop the old command id from the menu and palette lists. Check what `keybindings.json` does with an id that no longer exists (ISC-1102). Closes ISC-249, ISC-1099 to ISC-1102; ISC-1103 is the owner's.
- **T28: A view per tab.** `viewMode.ts` and its use in `PaneView.vue` and `EditorHost.vue` (`raw` becomes the tab's view); Toggle Raw Markdown acts on the active tab; a moved tab keeps its view. No reading view yet: the type has it and nothing sets it. Closes ISC-1104 to ISC-1107.
- **T29: Reading view in the editor.** `src/editor/readingView.ts`: a compartment that holds `EditorState.readOnly` and `EditorView.editable` false, hides the caret, keeps the live preview from revealing syntax at a selection, drops line numbers and sticky headings for the tab (a root class, as `cm-lineNumbersOn` does), and turns off block selection, resize, the show-source and preview buttons, the checkbox toggle and replace in find; a plain click follows a link. A diagram keeps pan and zoom in place and its expand control, so the preview panel opens and zooms, fits and pans (the panel has no editing control; the follow and edit-source paths of `store.ts` need a caret and never run). A tab above the size limit goes through the render of Show Rendered, then to reading. Closes ISC-1108 to ISC-1116 and ISC-1137.
- **T30: The view button.** `ViewToggle.vue` over the top right of the content, left of the minimap and scrollbar, only for a Markdown tab, with `HoverHint` (three lines) and the Lucide `Glasses` and `Pencil` icons; the Toggle Reading View command in the palette and the View menu. Closes ISC-1117 to ISC-1120; ISC-1121 is the owner's.
- **T31: Split and link.** Ctrl+click on the button opens a second tab of the same document in a new pane to the right (`splitPane`, `after`), in the other view. `tabLinks.ts` holds the pairs and the rules of ISC-1125 to ISC-1128; `TabStripItem.vue` draws the link icon before the close icon, the broken link icon on hover, and unlinks on click. Closes ISC-1122 to ISC-1128.
- **T32: Scrolling together.** Each linked view reports its top document line (`lineBlockAtHeight` on `scrollTop`) and the partner scrolls to that line; a guard keeps the answering scroll from going back; a partner that is not mounted catches up when it is shown. Closes ISC-1129 to ISC-1131; ISC-1132 is the owner's.
- **T33: Session, speed and documents.** The session writes each tab's view and each link and reads a session without them; a link whose partner is gone is dropped. A typing run with a pair open. The architecture document gets the per-tab view, reading view and links; the ISA Vision names them. Closes ISC-1133 to ISC-1135; ISC-1136 is the owner's.

**Order:** T27 stands alone and can go first. T28, T29, T30, T31, T32, T33 follow in order. T34 stands alone. Each task's commit sets its claims to `[x]`, and the probe fails on the old code first.

## P9.2-T34: The preview minimap's rows keep one thickness in every pane

**Why:** the owner saw the text rows of the minimap about twice as thick when a tab moves from alone in the window to a split pane (screenshots, 2026-12-05).

**The cause (read from the code, to be measured first):** `paintPage` in `src/editor/minimapPreview.ts` sets the stroke to `max(1, round(lineHeight × scale × GLYPH))`, with `scale` the minimap's width over the text column's. A tab alone has a column near 1010 px under 120 columns (scale 0.119, 1.3 px, drawn 1 px); in a half-width pane it has a column near 740 px under 111 columns (scale 0.15, 1.65 px, drawn 2 px). The text grew a quarter, the stroke doubled by whole-pixel rounding.

**The change:** the stroke comes from a fixed reference scale, `GLYPH_SCALE = 0.12`, not the pane's: `max(1, round(lineHeight × GLYPH_SCALE × unit × GLYPH))`, with `unit = max(1, round(ratio))` as in `minimapSize`. It still follows the line height and the display scale. The pitch between rows (`y()`), the heading's extra pixel and every other proportion stay as they are. A stroke proportional to the minimap's width was not chosen (it rounds to 1 px nearly everywhere) and neither was an anti-aliased fractional stroke (it blurs the sharp blocks).

**First step:** measure the strokes in the real window, alone and in a split, to confirm the numbers above before the change.

**Tests:** `tests/editor/minimapPreview.test.ts` paints one text with two reads (scale 0.119 and 0.15) and a recording brush; the heights are equal. It fails on the old code (1 and 2).

**Done when:** `pnpm check` and `pnpm test:web` are green; ISC-1138 closes on the test, ISC-1139 is the owner's.

## P9.2-T35: The Find bar keeps its columns in a reading pane

**Why:** in a split pane the Find button is far wider than it should be and the input is short (owner screenshot, 2026-12-06: the right pane, a reading tab).

**The cause (read from the code):** `FindBar.vue` is a grid `grid-cols-[auto_auto_minmax(0,1fr)_auto_auto_auto]`. The replace chevron has `v-if="!reading"`, so in a reading tab the first item is gone and every item moves one column left: the switches take the first column, the input an `auto` column, and the Find button the `1fr` column. An editing tab has the chevron, which is why the left pane is right.

**The change:** the bar's items sit in fixed columns whether or not the chevron is drawn (an explicit `col-start-2` on the switches group, or an empty placeholder in column 1). The replace row and the problem lines already use `col-start-3` and stay.

**Tests:** `tests/workbench/findBar.test.ts`: a reading tab and an editing tab give the switches, input, Find, Find Prev and Close the same column starts. It fails on the old code. jsdom has no layout, so it checks the placement classes; the real window checks the pixels.

**Done when:** `pnpm check` and `pnpm test:web` are green and a reading pane and an editing pane in a split show the same bar in the real window. ISC-1142 closes on the test; ISC-1143 is the owner's.

## P9.2-T36: A more noticeable Reading button

**Why:** the button is easy to miss (owner).

**The change**, in `src/workbench/ViewToggle.vue`:

- **Size:** 25% larger: the button 28 px to 35 px, the icon 16 px to 20 px.
- **Chrome:** a filled circle (`rounded-full`), a subtle border line (`border-border`), the fill the tab strip's colour (`bg-tabstrip`, the token `--tabstrip`), opaque (no `/80` and no blur).
- **Place:** with a minimap, the circle's centre sits on the minimap's left edge, so half of it covers the minimap and the text column gets that room back. `right` (scrollbar plus minimap, from `PaneEditor.watchRoom`) is the offset to measure from. With the minimap off it keeps today's 8 px gap beside the scrollbar. It stays above the minimap, and a press on it never reaches the minimap.
- The hint, Ctrl+click and the icons are unchanged.

**Tests:** `tests/workbench/viewToggle.test.ts` for the classes and the offset with and without a minimap. Real window in four themes with and without the minimap.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1144 closes on the test; ISC-1145 is the owner's.

## P9.2-T37: Sticky headings: heading colour and a two-row minimum

**Why:** the sticky rows are plain foreground colour while the headings below use the configured heading colour, and one heading alone leaves a thin strip (owner).

**The change**, in `src/editor/stickyHeadings.ts`:

- **Colour:** `.cm-md-sticky-row` takes `var(--syntax-heading)`, the token the document's headings use (`livePreview/theme.ts`), so a theme or Settings override reaches both.
- **Height:** with at least one heading the area is at least two rows tall (a `min-height` of two row heights, set in `write()` before the early return for unchanged rows, since the row height can change with no change of rows). With no headings it stays hidden, as now (owner's answer). `scrollMargins` counts `max(depth, 2)` rows so a jump still lands below what is drawn.

**Tests:** `tests/editor/stickyHeadings.test.ts`: one heading gives a two-row area, none gives no area, the row colour is the heading token, the margin counts two rows. They fail on the old code.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1146 and ISC-1147 close on the tests; ISC-1148 is the owner's, in four themes.

## P9.2-T38: A quieter minimap

**Why:** the minimap draws too much attention (owner).

**The change:** one constant, `MARK_ALPHA` (start at 0.6), applied to the strokes and marks `paintPage` draws in `src/editor/minimapPreview.ts` (text rows, headings, code, formula, diagram and HTML marks), so the page reads as a soft shape. The viewport band and the search marks keep full strength, since they say where you are. The first step finds the brush call that fills the rows and applies the alpha there, not mark by mark.

**Tests:** `tests/editor/minimapPreview.test.ts`, with its recording brush: the marks are drawn below alpha 1, the band is not. It fails on the old code.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1149 closes on the test; ISC-1150 is the owner's, in four themes. If the value is wrong the owner says a number; it is one constant.

## P9.2-T39: A key for Toggle Reading View

**Why:** the command has no key (the owner asks whether Ctrl+R works).

**The change:** `keybinding: 'Mod+R'` on `view.toggleReadingView` in `src/workbench/defaultCommands.ts`. Checked: no command in `src` uses it. At build time also check that no CodeMirror keymap binds `Mod-r`, that the key shows in the palette and the View menu, and that ISC-555 still holds (a bound key is taken by `takeShortcut`; an unbound Ctrl+R is still blocked, so the app never reloads). `ai-docs/other/ideas.md` offers Ctrl+R for a future "Go to Heading"; `decisions.md` notes that the key is now taken.

**Tests:** `tests/workbench/readingKey.test.ts`: the shortcut runs the command on a Markdown tab and does nothing where the command is disabled; no reload.

**Done when:** `pnpm check` and `pnpm test:web` are green and Ctrl+R toggles in the real window. ISC-1151 closes on the test; ISC-1152 is the owner's.

## P9.2-T40: A wider grab area for the split handle

**Why:** the line between two split panes is hard to hit; the sidebar's handle is easy (owner).

**The cause (to be measured first):** the pane handle is drawn 1 px (`ResizableHandle.vue`, `w-px`), and its hit area is an `after` pseudo-element of about 6 px (`after:min-w-1.5` in `SplitNodeView.vue`) with no `z-index`, so the pane content beside it (scrollbar, minimap) may paint over it. The sidebar's handle is 4 px with `z-10` (`SidebarFrame.vue`).

**First step:** in the real window, `elementFromPoint` from -6 to +6 px around the line in a row split and a column split, to see what is hit.

**The change:** the visible line stays 1 px. The hit area becomes about 8 px centred on it, above the neighbouring panes (a `z-index` on the handle), in both orientations. The hover highlight keeps working. The panes' own scrollbar and minimap edge lose at most 3 to 4 px of grab; the first step shows whether that is acceptable.

**Tests:** `tests/workbench/splitHandle.test.ts` for the handle's classes in both orientations; the real window measures the hit width.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1153 closes on the test; ISC-1154 is the owner's.

### P9.2-T41: Drag files from the sidebar into a pane

**Why:** files dragged from Explorer open in the app, but a file dragged from the sidebar cannot be opened on a pane or a tab strip (owner). Today a tree drag only moves rows between folders, or copies them out past the window's edge, and shows "not allowed" over the editor.

**The behaviour (owner, 2026-12-06):**

- **Zones, as for a dragged tab:** a pane's tab strip inserts the files at that spot (after the pinned tabs); the middle of a pane opens them in that pane; an edge opens them in one new split on that side. The drop preview of the tab drag shows where. The one exception is an image over editable text (T42).
- **Several rows:** all selected files open. Grabbing an unselected row takes that row alone, as a move does.
- **Order:** top to bottom as the sidebar shows them, not the order they were selected.
- **Shown afterwards:** the file that was grabbed.
- **Folders** (and workspace roots) in the selection are skipped, not opened file by file. A selected file inside a selected folder still opens. A drag of folders only shows "not allowed" over a pane.
- **No second tab in one pane:** a file the target pane already shows keeps its tab, and on a strip drop that tab moves with the group. A tab in another pane does not count.
- **No confirmation**, however many files.
- **Unchanged:** a drop on a sidebar folder still moves, past the window's edge still copies, Escape cancels, and drops from Explorer stay as they are.

**The change:** the tree drag (`FileTree.vue`, pointer events) also asks for a pane target while it is outside the tree. `resolveDrop` (`tabDropTarget.ts`) assumes a dragged tab with a source pane; a file drag has none and is never pinned, so it needs its own input rather than a made-up tab. Pane geometry and the preview come from the tab drag (`tabDrag.ts`, `TabDragLayer.vue`). Files open through `openPath` with the target pane, so images get image tabs and refused binaries their toast, as from a tree click. That alone covers a drop on the middle of a pane: a strip drop also moves each tab to its index, and an edge drop makes the split and puts the tabs in it. An edge drop whose files all fail or are refused leaves no new pane. The files taken from the selection are every selected file, not `selectedTargets()`, which drops what lies inside a selected folder.

**Tests:** pure tests for the targets of a file drag; a mounted tree and workbench driving the drag with pointer events for each zone, several rows, folders, an already open file, and the move that must not change. Every drag moves in many small steps, in jsdom and in the browser: a single jump hid a drag that died on its second step (T40). Real window.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1155 to ISC-1160 close on the tests; ISC-1161 is the owner's.

### P9.2-T42: A sidebar image dropped on document text inserts a link

**Why:** an image dragged from Explorer onto a document's text becomes a link where it is released; the same gesture from the sidebar must do the same (owner, option B).

**Depends on:** T41.

**The behaviour:**

- **On the text of an editable document, the text wins over the edge zones** (owner, 2026-12-07): a drag holding an image inserts one link per image at the drop point, anywhere on the text, and opens no tab for it. Text is what an Explorer drop treats as text (`.cm-content`). The other dragged files open in that pane, as in a mixed Explorer drop.
- **A tab in reading mode** opens a dragged image as a tab of its own (owner), as do a tab strip and a read-only document. An untitled document copies it into its draft folder, as for an Explorer drop.
- The edge zones still split everywhere else: outside the text, and over a read-only document or a reading view.
- While a drop would link, the preview shows the insertion point in the text, not the pane tint that means "opens here".
- The link rule is the one for Explorer drops: in place when the image is inside the document's workspace folder, else a copy in its images folder.

**The change:** Rust's `drop_image` accepts only a path that a native drop recorded (`state.drops().lookup`), so it would refuse a sidebar file. Add a command for a file of the workspace that shares the linking and copying and instead requires `state.access().check(path)`, the test for what the page may already read. `drop_image` keeps its guard. The page side reuses `insertDropped` (`imagePaste.ts`) with a sink call for the new command, on `platform/` and the mock host too.

**Tests:** Rust tests (linked in place, copied from another root, refused outside what the page may read, `drop_image` still refuses an unrecorded path); page tests for each landing place and a mixed drag.

**Done when:** `pnpm check`, `pnpm check:rust` and `pnpm test:web` are green. ISC-1162 to ISC-1164 close on the tests; ISC-1165 is the owner's.

### P9.2-T43: A click on a scrolled tab strip selects the tab clicked

**Why:** with several panes, scrolling a strip to its last tab and clicking it selected nothing, and the strip showed other tabs (owner).

**The cause:** the strip's watcher returned a fresh array, so it ran on every redraw. A press on a tab of a pane without the focus redraws that strip, which scrolled back to the active tab before the release.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1166 closes on the test; ISC-1167 is the owner's.

### P9.2-T44: Heading line numbers in source mode

**Why:** with line numbers on, switching to the raw Markdown (Ctrl+E) drew the number of each heading over the next one (owner).

**The cause:** the gutter moves a heading's number down to the middle of the taller heading row of live preview, and did so in source mode too, where a heading line is as high as any other.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1168 closes on the test; ISC-1169 is the owner's.

### P9.2-T45: Proportional pane sizing on split and close

**Why:** adding a 3rd pane in a row or column halves only the target pane (`50 / 25 / 25`), and closing one hands its space only to the adjacent sibling (`33 / 67`). Owner wants VS Code's proportional split and close resizing (`33.3 / 33.3 / 33.3` on 3rd split, `50 / 50` on close, preserving ratios after manual drags).

**The change:** in `src/workbench/splitTree.ts`:
- `insertBeside`: when joining an existing split of `N` children running in the same direction, give the new pane `100 / (N + 1)` and scale existing siblings by `N / (N + 1)` (preserving relative ratios; equal `[50, 50]` -> `[33.33, 33.33, 33.33]`, custom `[20, 80]` -> `[13.33, 53.33, 33.33]`).
- `removePane`: when a split keeps two or more children, scale remaining sizes proportionally to sum to 100 (`size / remainingTotal * 100`) instead of handing the removed child's size to the previous/next sibling.
- Covers all split and close paths automatically (`splitPane`, `moveTabToEdge`, `closeTab`, `closePane`, `splitActivePane`, `splitPaneAtEdge`, `openTabToTheRight`, Theme preview).

**Tests:** update `tests/workbench/splitTree.test.ts` (replacing the old `[50, 25, 25]` and neighbour-absorbs assertions) with equal and custom-resized row/column splits, edge drops, closes, and the random fuzz.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1170 and ISC-1171 close on tests; ISC-1172 is the owner's.

### P9.2-T46: Double-click tab to maximize and restore panes, with accordion switching and session restore

**Why:** in multi-pane layouts, double-clicking a tab should maximize its pane across every ancestor split while keeping other panes visible at compact VS Code-style floors, single-clicking a minimized pane should accordion-switch maximize to it, and double-clicking the maximized tab should restore exact pre-maximize sizes — surviving restarts (owner grilling, 2026-12-10).

**Depends on:** T45.

**The behaviour:**
- **Double-click tab:** toggles maximize/restore for that pane (no-op on a lone pane). Expands along every ancestor split (both horizontal and vertical in nested layouts).
- **Minimized sibling floors:** horizontal (`row`) minimized siblings shrink to a compact readable width (~150 px floor, converted to percentage of the split's measured width); vertical (`column`) minimized siblings collapse to tab-strip height (~40 px / `h-tabstrip`, converted to percentage of the split's measured height). Cap total minimized share (e.g. at most 50% of a split) when many siblings exist so the maximized pane always gets a healthy share.
- **Accordion switching:** while pane A is maximized, focusing a minimized pane B (tab click, pane body click, or jumping via Quick Open / Search / Find References) switches maximize directly to B while keeping the original pre-maximize snapshot.
- **Button & bounce guards:** clicking `X` close, pin/unpin, unlink, `+` new tab, or chevron on a minimized pane does not jump-maximize before the click completes. Double-clicking a tab in a minimized pane (where click 1 accordion-switches to it) leaves it maximized instead of snapping back to restored.
- **Layout changes while maximized:**
  - Dragging a split handle (or keyboard handle resize) exits maximize keeping the new dragged sizes.
  - Adding a split restores the saved sizes first, exits maximize, then runs the proportional split.
  - Closing a pane exits maximize if 1 pane remains; if 2+ panes remain, removes the closed pane proportionally from the saved snapshot (handling split collapse/merge) and keeps maximize active on the resulting `activePane`.
- **No command or shortcut:** mouse gesture only.
- **Session restore:** optional `maximized` state (`paneId` + `savedSizes` by split id) lives on `Layout` (omitted when not maximized), round-tripped by `serialize`/`deserialize` (damaged data dropped safely on load like `pinned`).

**The change:**
- `src/workbench/splitTree.ts`: optional `maximized?: MaximizedState` on `Layout`; pure `maximizePane`, `restoreMaximized`, `toggleMaximizePane`, and layout-mutation integration in `setSizes`, `splitPane`, `moveTabToEdge`, `closeTab`, `closePane`, `moveTab`, `activatePane`, `activateTab`, `openTab` (or store-driven accordion sync), plus `validateLayout`, `serialize`, `deserialize`.
- `src/components/ui/resizable/ResizablePanel.vue`: binds `useForwardExpose`'s `forwardRef`, so a holder of the wrapper reaches the panel's `resize` and `getSize` (the group exposes no layout setter, see decisions).
- `src/workbench/SplitNodeView.vue`: watches the model's sizes and the maximize, and sets the live panels through `resize` (no remount); registers each split with `splitMeasure.ts` for the pixel floors; computes each panel's `:min-size` so a 40 px collapse is not lifted back to 6%; ignores what the splitter reports while it sets the panels.
- `src/workbench/store.ts`, `PaneView.vue`, `TabStrip.vue`, `TabStripItem.vue`: wire tab `dblclick` -> toggle maximize, accordion switching on pane focus with action-button and double-click-bounce guards.

**Tests:**
- Pure model tests in `tests/workbench/splitTree.test.ts` (maximize, restore, nested multi-axis, accordion switch, handle drag exit, split restore-then-split, close while maximized with collapse/merge, serialize/deserialize including damaged/legacy payloads, fuzz with maximize ops).
- Mounted workbench tests in `tests/workbench/splitMaximize.test.ts` (pixel-floor calculation, `setLayout` without remounting editors, accordion click, action-button guard, double-click bounce guard, lone-pane no-op).
- Session round-trip test in `tests/documents/session.test.ts`.

**Done when:** `pnpm check` and `pnpm test:web` are green, verified in `pnpm dev` / real window. ISC-1173 to ISC-1176 close on tests; ISC-1177 is the owner's.

### P9.2-T47: Double-click blank tab-strip space to open a new untitled tab

**Why:** double-clicking empty space in a pane's tab strip (away from tabs and action buttons) should create a new untitled tab in that pane, in both single-pane and split layouts (owner grilling, 2026-12-10).

**Depends on:** T46 (keeps tab double-click and blank-strip double-click wired cleanly together).

**The change:** `src/workbench/TabStrip.vue`: handle `@dblclick` on the tab-strip scroller element only when `event.target === scroller` (not inside any `[data-tab-id]` or strip action button), emitting `'new'` so `PaneView.vue` runs `newUntitledTab(pane.id)`.

**Tests:** `tests/workbench/tabStripDblClick.test.ts`: blank-strip double-click opens a new untitled tab in that pane (single pane and split); double-clicking a tab or `+` / chevron / `X` / pin / link never opens one.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1178 closes on the test; ISC-1179 is the owner's.

### P9.2-T48: A more visible line between split panes

**Why:** the line between two panes is too faint, most of all in the dark and monochrome themes, and still too faint in light and sepia (owner, 2026-12-11). Against the page its contrast ratio is 1.15 in dark and monochrome, 1.29 in light and 1.28 in sepia.

**The cause:** in every built-in theme `--handle` is the same colour as `--sidebar-border`, a step under `--border`. It was meant as a quiet divider and ended up almost invisible. T40 widened the grab strip and left the colour alone.

**The change (colour only):** a little more contrast at rest, in the four theme files (`dark.css`, `light.css`, `sepia.css`, `monochrome.css`), aiming at a ratio near 1.6 against `--background`. Starting values, tuned on screenshots:

| Theme | `--handle` now | Starts at | Ratio |
|---|---|---|---|
| Dark | `oklch(0.29 0.013 262)` | `oklch(0.37 0.013 262)` | about 1.55 |
| Monochrome | `oklch(0.29 0 0)` | `oklch(0.37 0 0)` | about 1.55 |
| Light | `oklch(0.9 0.007 85)` | `oklch(0.83 0.008 85)` | about 1.6 |
| Sepia | `#e6dac2` | `#d1c3a2` | about 1.6 |

The line stays 1 px, `--handle-active` (hover, drag) stays, and the grab strip from T40 is untouched. No new token. Monochrome keeps chroma 0.

**First step:** screenshot two panes side by side in all four themes under `pnpm dev` (a port other than 1420), at the starting values, and settle the final ones by eye. Look at two other users of the token while there: the sidebar's 4 px edge (`SidebarFrame.vue`, `bg-handle`) and the theme preview (`MiniApp.vue`). Check that a custom theme which does not set `--handle` follows its base theme.

**Tests:** new `tests/styles/handleContrast.test.ts`: reads the four theme files, resolves `--handle` and `--background` as `tests/styles/themes.test.ts` does, takes `contrast(parseColor(…), parseColor(…))` from `src/lib/color.ts`, and asserts 1.5 to 1.7 in each theme. It fails on today's values first. `tests/workbench/splitHandle.test.ts` and `tests/styles/monochrome.test.ts` stay green unchanged.

**Done when:** `pnpm check` and `pnpm test:web` are green and the four screenshots look right. ISC-1184 closes on the test; ISC-1185 is the owner's.

**Unresolved:**
- Should the sidebar edge get the same lift? It shares `--handle`, so by default it does. It is 4 px wide, so it may look heavy; the screenshots decide. The fallback is `bg-sidebar-border` at rest, which keeps today's look, with `tests/styles/tokenUse.test.ts` (ISC-505) and the token's description in `themeTokenUsage.ts` updated.
- Is a ratio near 1.6 "a little"? The range 1.5 to 1.7 in the test moves if the owner wants more or less (a `refined:` Decisions row).

### P9.2-T49: The sidebar edge draws like the pane handle

**Why:** after T48 the sidebar's 4 px edge was lighter and wider at rest, and it covered the right 2 px of the sidebar's own scrollbar (owner, 2026-12-12, who also settled the open question of T48: the edge follows the new colour, but thin).

**The change:** in `SidebarFrame.vue` the handle element keeps its 4 px grab box (`absolute inset-y-0 -right-0.5 w-1`, unchanged) and paints nothing itself. A `before:` pseudo-element draws a 1 px line in `--handle` on the sidebar's border pixel (`before:left-0.5 before:w-px`). On hover, keyboard focus or press it becomes a 4 px band in `--handle-active` over the whole box (`before:left-0 before:w-1`), as the pane handle does. The theme preview's inert edge (`MiniApp.vue`) is 1 px to match. Nothing about dragging, keys or double-click changes.

**Tests:** new `tests/shell/sidebarEdge.test.ts` reads the classes (grab box 4 px in every state, nothing painted on the box, 1 px line at rest, 4 px band on hover, focus and press); `tests/styles/tokenUse.test.ts` (ISC-505) now reads the pseudo-element classes. Checked in a browser: the box is 4 px (237 to 241) at rest and on hover, the line is 1 px at 239 and the band 4 px.

**Done when:** `pnpm check` and `pnpm test:web` are green. ISC-1186 closes on the test; ISC-1187 is the owner's.

## Checks for the phase

- **Page tests:** the parser, math and diagram widgets, selection and resize, highlighting, zoom, the panel, and the three settings.
- **Real debug window:** the fixture note in all four themes, with the network log open (no request), Ctrl+wheel still zooming the app, and typing while the panel redraws.
- **Release perf run:** the new typing and scroll scenarios, the first-diagram time, and the existing startup and typing gates (ISC-4 to ISC-7).
