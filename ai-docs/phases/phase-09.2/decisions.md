# Phase 9.2 decisions

Deviations from `plan.md` and choices it left open. The same decisions are in the Decisions section of `ISA.md`.

## Planning interview (2026-12-02)

The owner and the agent settled the phase in one interview before any code. The facts behind it came from reading mdmate, reading MarkdownWeave's Mermaid and KaTeX code (`D:/develop/projects/MarkdownWeave`), and web research on renderers and on how other editors zoom diagrams.

### What MarkdownWeave taught

MarkdownWeave draws math with KaTeX (MathML output only) and diagrams with mermaid.js 11 and DOMPurify. The owner does not like how its diagrams look. Reading the code showed why:

- CSS with `!important` paints every node the same fill and stroke, which flattens Mermaid's theme and the author's `classDef` colours.
- DOMPurify is told to drop every `style` attribute, so `style` and `linkStyle` lines do nothing.
- The width is clamped and the SVG fills it, so small diagrams are scaled up and the text rarely matches the page.
- There is no preview while the source is edited.
- Its click selects the diagram and shows a width-only handle, but double-click does nothing, the width lives in memory only, and there is no zoom.

### Answers

| # | Question | Answer |
|---|---|---|
| D1 | Scope | Math and Mermaid leave Out of Scope. ISC-73 is dropped; its rule becomes `math-mermaid-lazy` (T2) |
| D2 | Shape | Phase 9.2, F16 Math and F17 Mermaid diagrams, math first |
| D3 | Math syntax | `$…$`, `$$…$$` on one line, multi-line `$$` blocks, ` ```math ` fences; in tables, lists and quotes. No `\(…\)` or `\[…\]`, which clash with Markdown escapes |
| D4 | Math parsing | A Lezer extension, so `$a_b_c$` is never emphasis |
| D5 | Diagram clicks | The image selection model: click selects with the handle; double-click, Enter or an arrow shows the source; Escape, Delete, copy as for images |
| D6 | Resized width | Written as `width=N` in the info string, one undo step |
| D7 | Math clicks | A click shows the source; no select state, no resize |
| D8 | Preview while editing | Owner's idea: a floating, movable, resizable, closable panel (like T3 Code's browser preview), because a tall source would push a preview drawn under it out of view |
| D9 | Settings | `editor.math` and `editor.mermaid`, on by default, with palette toggles |
| D10 | Source highlighting | In this phase (owner) |
| D11 | Renderer | Pele, pinned, lazy per type, behind the T1 spike; mermaid.js 12 only as plan B, never as a second renderer |
| D12 | Math engine | KaTeX 0.19.1, HTML output, fonts as files, no mhchem |
| D13 | Panel kind | Inside the main window, rounded corners. A second OS window would need a second web view, IPC and focus handling; Out of Scope keeps one window |
| D14 | Panel life | Opens on entering a Mermaid source, hides on leaving, follows the caret's block, redraws 300 ms after typing, keeps the last good drawing. A preview button sits before the copy button |
| D15 | Expand | The same panel is the expand view |
| D16 | Highlighting how | Our own `StreamLanguage` tokenizer; `codemirror-lang-mermaid` is unmaintained since 2023 |
| D17 | Zoom in place | Hover controls (zoom out, zoom in, reset, expand); Alt+wheel, since Ctrl+wheel zooms the app; drag pans when zoomed; double-click stays "show source" |
| D18 | Zoom memory | Per diagram, for the session, never in the file |
| D19 | Look | Theme tokens through `--pele-*`, no `!important`, author colours kept, body font, natural size, never scaled up |
| D20 | Insertion | Pele's DOM output if it has one, else `DOMParser` and DOMPurify in one module; `no-unsafe-html` keeps no exception |
| D21 | Math in diagram labels | Out (in `ideas.md`) |
| D22 | Panel setting | `editor.mermaidLivePreview`, on by default. Closing the panel writes false; the preview button writes true |
| D22a | Closing an expanded panel | Leaves the setting alone. The agent's default, not asked in the interview; the owner approved the plan that carries it |
| D23 | Where diagrams draw | Top level and list items; in blockquotes they stay code |
| D24 | Speed | Entry bundle free of the new code; typing p95 at most 16 ms and stable scrolling on a note with 300 inline formulas, 40 display blocks and 25 diagrams; first diagram within 150 ms of its chunk |
| D25 | Other surfaces | Preview minimap boxes, Theme preview samples, a fixture note |

### Why Pele

Pele is Obsidian's own Mermaid renderer (MIT), and Obsidian 1.15 (2026-10-22) uses it in place of mermaid.js. Its own docs and npm say: it draws every diagram type built into Mermaid 12.1, synchronously; it takes colours from CSS variables, so a theme change needs no redraw; it is about 262 kB gzip for every type, against about 1.6 MB for mermaid.js; and it has zoom built in. Against it: it is weeks old and releases often, its layout is its own (diagrams will not look exactly as on GitHub), and it ignores Mermaid's themes. Hence the pinned version and the T1 spike.

beautiful-mermaid draws only six diagram types and has had no release since February 2026. mermaid.js 12 would also pull in a second KaTeX (it depends on `katex ^0.18`).

### Deviation from the interview

- **No copy-tex.** D12 included it. A copy in the editor takes the document's text (`src/editor/sourceCopy.ts`), so the TeX is copied already; copy-tex only fixes copies of rendered HTML. ISC-974 holds the behaviour.

### Answers to claims

| Answer | Claims | Task |
|---|---|---|
| D1, D24 (bundle) | ISC-1007 | T2 |
| D3, D4 | ISC-960 to ISC-966 | T3 |
| D7, D9 (math), D12 | ISC-967 to ISC-977 | T4 |
| D9 (Mermaid), D11, D19, D20, D23 | ISC-978 to ISC-987 | T5 |
| D5, D6 | ISC-988 to ISC-992 | T6 |
| D10, D16 | ISC-993 | T7 |
| D17, D18 | ISC-994 to ISC-997 | T8 |
| D8, D13 to D15, D22, D22a | ISC-998 to ISC-1006 | T9 |
| D24, D25 | ISC-1008 to ISC-1013 | T10 |
| D2, D21 | none (shape, `ideas.md`) | |

## P9.2-T1: Spike result (2026-12-02): go

The spike ran as a throwaway Vite page outside the repo (Pele 1.13.0, mermaid.js 12.4.1, DOMPurify 3.5.1), production build, real Chrome, all four theme files loaded. The page carried the production `csp` string from `tauri.conf.json` as a meta tag, exactly, with a classic script in the head listening for `securitypolicyviolation` before any module ran. Screenshots of the eight fixture types, a hostile diagram and an invalid one, in all four themes, are kept by the owner's machine only (`~/Downloads/p92-t1/`), not in the repo.

| Question | Result |
|---|---|
| Size, gzip, for the fixture | Pele with DOMPurify: 143 kB, 28 files. mermaid.js 12: 1054 kB, 65 files. Pele's per-type chunks load through `pele/lazy` |
| Render time, 10 diagrams in one run | Pele 98 ms, mermaid.js 1009 ms. Per diagram after load: Pele 4 to 25 ms, mermaid.js 28 to 326 ms. First diagram with its chunk: 31 ms (D24 allows 150 ms) |
| CSP | Pele and DOMPurify on their own page: no `securitypolicyviolation` events. mermaid.js on its page: one, `script-src-attr` (an inline event handler). The built `esm` files hold no `eval`, `Function`, `Worker`, `Blob` or `createObjectURL`. No fonts or styles fetched |
| DOM or string | Both. `mount(el, text, opts)` builds the SVG in the element and re-lays it out to the container width. It sets `innerHTML` by default, but takes `sanitize(svg) => Node`. Passing our `DOMParser` plus DOMPurify module there keeps D20: `no-unsafe-html` gets no exception. DOMPurify kept the `style` attributes Pele needs |
| Hostile diagram | `<script>` and `onerror` in labels come out as plain label text. `javascript:` links are dropped. No `window.__pwned` after load |
| Theme variables | `--pele-bg`, `-fg`, `-muted`, `-line`, `-surface`, `-surface-alt`, `-border`, `-accent`, `-error`, `-critical`, `-radius`, `-font`, `-font-mono`, `-series-1` to `-series-8`, `-fg-on-light`, `-fg-on-dark`, and `-zoom-top/right/bottom/left`, `-zoom-cursor`. All ten from the README map to existing tokens (`--background`, `--foreground`, `--muted-foreground`, `--card`, `--accent`, `--border`, `--primary`, `--destructive`). Switching the theme attribute re-skinned every diagram with no redraw |
| Author colours | `classDef` and `style` fills and strokes are kept (green and red nodes stayed green and red in all four themes) |
| Zoom | Pele's zoom is fixed: Ctrl or Meta + wheel, double-click toggles, `+ - 0` and arrow keys when focused. Only `always`, `maxScale`, `controls` and `labels` are options. Ctrl+wheel zooms the app here (P9.1-T3) and double-click shows the source (T6), so neither can be moved. **Chosen: `zoom: false`, and T8 builds on `zoomAbout` from `src/workbench/imageView.ts`** |
| Invalid diagram | `mount` calls `onError` with the parse error and its line, and draws its own small red error block with the message in the host. T5 decides whether to keep that block or replace it with the error-over-source design |

Against Pele: its layout is its own, so diagrams differ from GitHub's. Its mindmap is plainer than mermaid.js's. Gantt, pie and mindmap all draw. mermaid.js with the `base` theme and no theme variables drew near-invisible text on the dark and monochrome pages; it would need its own colour mapping on top.

**Recommendation:** go. Pele 1.13.0 is pinned when T5 adds it. mermaid.js 12 stays unused. T8 uses our own zoom. The owner's choice, after reading the numbers and screenshots, is recorded below.

**Owner's choice (2026-12-02):** go with Pele. The recommendation above stands.

## P9.2-T2: Lazy-bundle guard

- **Tokenizer path.** The rule names the Mermaid tokenizer as `src/editor/mermaidLanguage.ts` (and the import `./mermaidLanguage`), the file T7 creates. If T7 picks another name, T7 changes the pattern in `scripts/check-arch.mjs`.
- **Stylesheets too.** `katex/dist/katex.min.css` counts as a KaTeX import, so T4 loads it with `import()` from its lazy module like the code.
- **Fixed on the way: the bundle scan failed on every real build.** `inspectBundle` stopped at the bundler's runtime stub (`rolldown-runtime-*.js`, 158 bytes, no map, no `sourceMappingURL` line), so `languages-lazy --dist` on a real `--sourcemap` build failed, and the plain run only printed "build not inspected". A chunk with no map and no `sourceMappingURL` line is now skipped; one that names a map it lacks still fails. Both rules now pass on a real build.

## P9.2-T3: Math parser

- **`@lezer/markdown` is a direct dependency now** (`^1.8.1`, the version already installed through `@codemirror/lang-markdown`), for the extension's types only. Nothing is imported from it at run time.
- **The multi-line `$$` block reads three lezer internals.** A block that may not exist without its closing line must know it has one before it takes the first line, and `@lezer/markdown` gives a block parser no way to look more than one line ahead or to undo a line it took. `src/editor/mathParser.ts` therefore reads `scanLine`, `absoluteLineEnd` and `to` of the block context and `depth` of the line, all marked `@internal` in 1.8. If a later version removes them the block degrades to "not math" and `tests/editor/mathParse.test.ts` fails on the first `$$` case. Dead ends: a leaf-block parser (a `- b` line inside an aligned equation would interrupt the paragraph and end the block), and an eager parser that takes lines until a closing one (an unclosed `$$` would swallow the rest of the note while it is being typed).
- **The look-ahead is approximate inside containers.** It strips leading `>` and spaces, stops at a blank line in a block quote, and stops at a line less indented than a list item's text. If it says closed and the real parse finds the container ended first, the block ends at the last line it took, with no closing mark.
- **Blank lines are allowed inside a `$$` block**, since D3 says "the lines from a `$$` line to the next `$$` line"; an unclosed `$$` never takes anything. The look-ahead reads at most 4000 lines.
- **An unclosed math fence runs to the end of its container**, as a code fence does. Only `$$` needs a closing line, because it has no other marker of intent.
- **`$$` inside a line of text is plain text**, not two empty formulas or a formula between dollars. `$$x$$` is display math only when it is alone on its line.
- **A `$$` line, one-line `$$…$$` and a math fence end a paragraph**, so a note can say "where:" and put the formula on the next line.
- **Closing dollar:** the first unescaped `$` after the opener that does not follow a space or tab. Inline math stops at the end of its line, because T4 draws it with a replace decoration from the inline layer, which cannot span a line break.
- **Names:** `InlineMath` and `InlineMathMark`; `MathBlock` and `MathMark` (the `$$` pair, or the two fence lines). A math fence is a `MathBlock`, never a `FencedCode`, so the code layers skip it.
- **Old trees lend nothing from their first open `$$` line (found by the advisor's review, fixed before T4).** Whether a `$$` line is math depends on lines after it, and lezer reuses an old block that ends before the edit without asking. Typing the closing `$$` below an open one left the old paragraph in place: a fresh parse and the editor's tree disagreed, so the formula would not have drawn until something forced a full reparse. `markdownSupport.ts` now wraps the parser's `createParse` (`trackOpenMath` in `mathParser.ts`): each finished tree remembers where its first open `$$` line is, and the fragments handed to the next parse are cut there. Cost: an edit below an open `$$` reparses from that line to the edit (nothing before it); with no open `$$` in the note nothing changes. T10 measures a note with 40 display blocks. A wrapper in the parser config does not work for this: `@codemirror/lang-markdown` puts its own wrapper (the code parser) inside ours, which returns a new tree, so the tracking sits outside everything.
- **A stray `$$` pairs silently.** Blank lines are allowed inside a block and the look-ahead reaches 4000 lines, so a lone `$$` pairs with the next `$$` line anywhere below it, and nothing shows it until they pair. A stray code fence shows at once; this does not. For the owner to judge in T4's review.

## P9.2-T4: Math rendering

- **Display math in lists and quotes: the block scan was extended; no second mechanism.** A `MathBlock` is a block widget like a table, so selection-touching, `stepIntoBlock`, rescans and the height estimate all work unchanged. Three contexts draw: the top level, a chain of list items only (the widget keeps the item's indent with the invisible stand-in a table uses), and a chain of block quotes only (the widget draws the quote bar and quote colour itself, because the lines that carried them are replaced, and the quote marks are read out of the TeX). A block that cannot keep what is around it stays source: a list marker on the opening line (`- $$`), a list inside a quote or a quote inside a list. Only closed blocks draw; an unclosed `$$` or fence stays source, as T3 decided.
- **How a formula is drawn.** `src/editor/math.ts` loads KaTeX and `katex/dist/katex.min.css` with `import()` on the first formula. A formula met before the load shows its source in the muted colour and draws when it ends (`view.requestMeasure()` after, since the size changes). `katex.render` builds DOM nodes and sets styles through the CSSOM, so no markup string is parsed and the CSP needs no change. Options: `throwOnError: true` with a catch (KaTeX's own error output carries a native `title`), `trust: false`, `strict: 'ignore'`, `maxSize: 30`, `maxExpand: 500`, `output: 'html'`. With `trust` off `\href`, `\url` and `\includegraphics` are not errors: KaTeX draws the command's name as red text, and there is no `a`, `img`, `href` or `src` (test).
- **An error shows the source as typed, delimiters included**, in `--destructive`, with `rawMessage` of KaTeX's `ParseError` in `data-hint` (no position pointer). `a_b_c` is invalid TeX ("Double subscript"), so the fixture uses `a_i + b_j`.
- **A press puts the caret just inside the opening delimiter** (`from + 1` inline, after `$$` on a one-line block, the first line of TeX on a multi-line one). That touches the formula, so the drawing gives way at once. In a table cell the table's own press handler takes it (the cell's offset), and the formula has none.
- **The setting.** `editor.math`, on by default: a state field and an effect carry it into every state (`src/editor/math.ts`), so every scan reads one answer and a state with no layer draws nothing. `refreshMath()` (called from `features/settings/store.ts` when the value changes) gives each view the effect; a view built later from a state that was out of reach catches up in a microtask. Row in Editor after "Striped table rows", command "Toggle Math" in View, palette only, as line numbers are (the File menu lists word wrap and the minimap only).
- **KaTeX's stylesheet names three formats per font, and Vite emits all three** (20 fonts each: woff2 254 KB, woff 296 KB, ttf 502 KB, 1,052 KB in all). The webview fetches only woff2 (six requests for six new fonts, none for the others), so the cost is about 800 KB of installer that is never read, not load time. Pruning woff and ttf would need a CSS rewrite or a plugin; left for T10's size check.
- **Minimap.** A drawn formula block is a whole-block widget the minimap tints and draws no text for; inline formulas show their source letters. Not worth a drawing of their own.
- **Not done on purpose:** display math inside a table cell (T3 parses inline math there only), copy-tex and mhchem (D12).
- **Stray `$$`, for the owner's review.** A lone `$$` pairs with the next `$$` line anywhere below it (blank lines allowed, 4000 lines of look-ahead), so one forgotten dollar pair can turn the prose between two formulas into a formula, and nothing marks it until the pair closes. An unclosed fence shows itself at once; this does not.
- **How the real window was checked.** A release build (`pnpm tauri build --no-bundle`) driven over the WebView2 DevTools port (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`) by a small CDP script kept outside the repo, for screenshots, scripts and real mouse and key events. The dev window (`cargo run` against Vite) enforces no CSP, so it cannot show a violation. In the real app the fixture goes into a new untitled tab, never into a restored one.
- **An empty `>` line in a quote stays drawn as `>`**, with or without math. A quote of two paragraphs and no math does the same, so it was there before T4 and is not changed here; the quote with a formula shows it as the line between the text and the formula.
- **Screenshots** are in `Downloads/p92-t4/`: the fixture note in dark, light, sepia and monochrome (top of the note and the list, quote and table part), a real press that shows the source, and the error hover.

## P9.2-T5: Mermaid widget

- **Packages.** `pele` 1.13.0 and `dompurify` 3.5.1, both exact. `src/editor/diagram.ts` loads them with `import()`; the `math-mermaid-lazy` rule rejects even a static import inside a lazy module, so the types come from `import type` and the code from the two `import()` calls. The rule passes on a real `vite build --sourcemap`, with the entry bundle inspected (no "not inspected" note).
- **How a diagram goes into the page.** `mountAsync` from `pele/lazy` with `sanitize` set to one function: parse the SVG with `DOMParser` (`image/svg+xml`), clean it with DOMPurify (the `svg` and `svgFilters` profiles), import the nodes. `zoom`, `links` and `images` are off: a link in a diagram must never take the webview away, and T8 builds the zoom. `foreignObject`, scripts, event attributes and `javascript:` links do not survive (test with a planted SVG), and a label holding a `<script>` or `<img onerror>` is drawn as plain text.
- **Which fences draw.** A closed fence whose first info word is `mermaid` (case does not matter; `mermaid width=300` is still one), at the top level or in a list item, with some text. Stays code: a quote (also a list in a quote, a quote in a list), an unclosed fence, an empty one, a fence on a list marker's line, and `mermaid` with anything glued to it (`mermaidish`). The text between the fences has the fence's own indentation taken off, as CommonMark does.
- **Errors.** Pele's own small error block is not used. A diagram it cannot read shows its message above its source in `--destructive`; a type it has no drawing for (`unsupported-diagram`) shows the source under a muted note, since that is not the author's mistake. Both keep the container.
- **Look.** The ten `--pele-*` variables come from existing tokens (`--box-background`, `--foreground`, `--muted-foreground`, `--card`, `--muted`, `--border`, `--primary`, `--destructive`) and the document fonts. **Charts use eight new tokens, `--diagram-series-1` to `--diagram-series-8`** (group Editor), because no existing token gave eight colours that tell slices apart; every other Pele variable maps to an existing token. They are set in all four theme files, mapped in `tokens.css`, listed in `themeTokens.ts` with a 3:1 contrast floor against the page (a graphic, not text), and described in `themeTokenUsage.ts`. Monochrome sets them as grays, alternated (0.97, 0.75, 0.86, 0.64, 0.915, 0.695, 0.805, 0.585) so neighbouring slices differ by at least 0.1 of lightness. A first version of this record said Pele's own series stayed; the advisor review showed that left charts coloured in Monochrome, so it was replaced.
- **Size.** Pele states the size of its SVG and sets `max-width: 100%; height: auto`: a diagram is drawn at its natural size and only shrinks to the column (real window, release build: 269 x 448 drawn at 269 x 448; a 3328 px wide one at 990 px in a 1024 px column).
- **Height.** The size a diagram came to is remembered by its text (200 kept), so a rebuilt widget starts at the height it will have. The first guess is 220 px.
- **A change of the body font** re-skins a drawn diagram at once (the variable), but Pele measured its labels with the old font, so they may not fit until the diagram is drawn again (an edit, or reopening the tab). Left for T10, with the font settings.
- **A press** puts the caret on the first line of the diagram, which shows the source. T6 replaces this with the selection model (click selects, double-click shows the source).
- **One switch helper.** `src/editor/viewSwitch.ts` holds the state field, effect and view tracking that math had alone; math now uses it too, and `editor.mermaid` is the second user. Behaviour of math is unchanged (its 31 tests pass).
- **Other code that knows block kinds.** The preview minimap draws a diagram as a muted box. `lineNumbers.ts` and `textDrag.ts` work on any block widget already, so they needed nothing. `perf/scrollStability.ts` only hands sizes to pictures; diagrams join the perf note in T10.
- **Fixture.** `tests/fixtures/math-mermaid.md` has the eight types, a diagram in a list item, one in a quote (stays code), an invalid one and an unsupported one.
- **Real-window checks** ran in the release build (CSP enforced; the dev window enforces none): no violation event and no request outside `tauri.localhost` and `ipc.localhost` while 11 diagrams drew; the screenshots are in `Downloads/p92-t5/` (four themes, a click that shows the source, the failure states).

### P9.2-T5 follow-up (advisor review)

- **Deviation from the plan: no `MutationObserver` re-skin.** The plan asked for one so a drawn diagram follows a theme switch. Every colour reaches Pele through `var(--…)`, so the browser re-skins the drawn SVG with no redraw; the real window showed the computed text colour changing with `data-theme` and the pie slice fills changing too (dark `oklch(0.72 0.12 250)`, light `oklch(0.52 0.13 250)`, sepia `oklch(0.48 0.1 250)`, Monochrome `oklch(0.97 0 0)`, all with no redraw). A body font change is the one case that still needs a redraw (above).
- **Markup path of a failed or unsupported diagram.** `drawDiagram` calls Pele's `mountAsync`, and the T1 spike showed that `mount` draws its own error block into the host. Pele's code could not be read, so this was measured: in `tests/editor/mermaid.test.ts` a valid, an invalid and an unsupported diagram, each holding `<img onerror>` and `<script>`, are drawn with spies on `innerHTML` and `outerHTML` setters, `insertAdjacentHTML`, `createContextualFragment` and `document.write`, and a `MutationObserver` on the host. None was called, no `script`, `img`, `foreignObject` or `on*` attribute arrived, and `window.__pwned` stayed unset; a control test shows both probes fire when markup is written. So `mount` is kept and nothing is pre-checked with `renderAsync`. The limit: this is jsdom, not WebView2.
- **Height memory.** It now stores the diagram's own height and the block chrome apart, so the gap under a list's last item is counted once (before, it was stored and added again), and a pending diagram reserves only its own height. The first guess for an unknown diagram is 220 px in all, with 29 px of chrome (measured in the real window: shell 477 px around a 448 px diagram, 29 around 204). A diagram in a list item has its own key, since its column is narrower.
- **`untested.md` row 40 of phase 4** (the whole-element container) is closed, with the computed borders as evidence.

## P9.2-T6: Diagram selection and resize

- **The image selection model is reused as it stands.** A diagram is selected through the same state field, effect and keys as an image (`imageSelect.ts`), so Escape, Enter, the arrows, Delete, Backspace, copy, cut, typing and paste behave the same and the caret layer hides through the same editor class. Only the widget differs: it takes a `selected` flag, which is part of `eq`, and its `updateDOM` shows a change of selection on the drawing already there, so selecting does not draw the diagram again.
- **Showing the source by double click.** The second `mousedown` of a double click (`detail` 2) puts the caret on the first line of the diagram, because the first press has already selected it. The count is read from the press itself, so no separate `dblclick` listener is needed; a real double click in the window showed the source (caret at the first line of the diagram).
- **The width word.** `width=N` is the first word after the language word that reads exactly that (any case, digits only, 1 to 100000). Resizing replaces that word’s number, or puts ` width=N` right after the language word; every other byte of the fence stays. The info string is found through the parser’s `CodeInfo` node, so tildes, list indents and other words are handled by it.
- **Deviation from T5 ("never scaled up").** A fence with `width=N` draws the svg at N pixels even above its natural width (it is a vector drawing, and the owner asked for the size), held to the room inside the box. Without `width`, T5’s rule stands: natural size, only shrinking to fit.
- **A centred drawing grows twice as fast as the pointer.** The drawing is centred in its box, so a drag of 1 px changes the width by 2 px to keep the handle under the pointer. The shared drag (`resizeHandle` in `imageHandle.ts`) takes this as `growth`; the image handle keeps 1.
- **A figure holds the drawing (changed in the fix for ISC-991, see P9.2-T8).** First `cm-md-diagram-figure` was as wide as the svg (`fit-content`), so the outline and the handle sat on the drawing. That let a narrower drawing narrow the box Pele measures, which made Pele lay the diagram out again. Now the figure and the host are the full width of the block, and the outline, handle and controls lie in an overlay (`cm-md-diagram-chrome`) whose box is as wide as the drawing, kept so by `diagramDrawing.ts`.
- **Reuse of an element (advisor review).** `updateDOM` first compared only the fence text, so a diagram whose list began to end with it (text typed right under the list) kept the old element with no `cm-md-list-end` class while `estimatedHeight` counted the gap. It now compares the same four things `eq` does besides the selection (text, indent, shift, place at a list’s end). A test for this failed first.
- **Drawing waits.** The tests of the two diagram files wait up to 10 s for a drawing (`settle`) instead of the default second, since Pele loads lazily and 226 test files share the machine. One of the first full runs had one failure that did not come back in the two runs after it; I did not see which test it was, so this is a guess at the cause, not a finding.
- **Deleting a diagram leaves its blank lines**, as deleting an image does: `remove` takes `[from, to)` of the fence and nothing around it.
- **The remembered height is keyed by the width too**, since a width of its own draws to a height of its own.
- **Owner review: "Looks right".** Asked once (2026-12-03) with the screenshots in `Downloads/p92-t6/` and the one deviation named (`width=N` can draw above the natural size); the owner chose "Looks right" over a cap at the natural size and over a change. Nothing changed after the answer.

## P9.2-T7: Mermaid source highlighting

- **Our own `StreamLanguage`, found through `codeLanguages.ts`.** The fence word `mermaid` (in any case) resolves to `mermaidLanguage.ts`, which is loaded with a dynamic `import()` the first time a fence asks, like every other language; `languageName` then says "Mermaid". Nothing matches by file name: no `.mmd` file opens as colours here.
- **No new tokens.** The tags are the ones every language uses, so the four themes colour them already: the diagram type is `typeName` (the type colour), keywords `keyword`, `%%` comments `comment`, directives and front matter `processingInstruction` (the marker colour), arrows and links `operator` (the punctuation colour), the text of labels, quoted strings and message text `string`, numbers and dates `number`, a direction (`LR`) and `[*]` `atom` (the number colour). Arrows are therefore dim by design: the punctuation colour is close to the muted text.
- **Keywords by diagram type.** Each type has its own list, because a word is a keyword in one diagram and a node name in another (`loop`, `participant`, `done`); a first word that is no known type takes the flowchart list and gets no type colour.
- **Free text is one `string`.** After a colon in the sequence, state, class and entity diagrams, and after `title`, `section`, `as`, `loop` and the like, the rest of the line is a string, so a message that says "the end" does not colour `end`. In gantt, pie and the charts a colon is punctuation, since there it separates data.
- **Brackets are labels only where a diagram labels its nodes.** In sequence, gantt, pie, journey, git and the chart types a bracket is plain punctuation, so `bar [5, 8]` colours the numbers.
- **A hyphen joins two words only in a name Mermaid knows** (`stateDiagram-v2`, `x-axis`, `cherry-pick`); otherwise `U-xE` is a name, a link and a name.
- **Only `mermaid`, not `mmd`.** The drawing (`mermaidItem`) takes only a `mermaid` fence, so colouring `mmd` would label a fence "Mermaid" that is never drawn. The advisor flagged it and it was dropped.
- **The arrow pattern is anchored** (`^`). `StreamString.match` ignores a hit past the start, so an unanchored pattern scanned to the line end on every token. A 50,000-character line parses in time either way (the stream language caps long lines), so the test is a guard, not a fail-first.
- **Limits.** It is a tokenizer, not a parser. A bracketed label that runs over lines without quotes ends at the line end (a quoted one runs on), and an unusual link shape may show plain. Neither changes the text or the drawing.
- **Real-window checks** ran in the debug build in an untitled tab: eight sources in blockquotes (a quote keeps a fence as code) and one top-level fence with the caret in it, the computed colours in all four themes (in the ISA) and the screenshots in `Downloads/p92-t7/`.

## P9.2-T8: Pan and zoom in place

- **Our own zoom, as T1 chose** (`zoom: false` for Pele). The numbers of `zoomAbout` in `workbench/imageView.ts` are kept in `blocks/diagramZoom.ts` instead of imported, because that module imports the workbench store (`onTabClosed`, which brings Vue state into the editor) and its limits (0.02 to 32) are an image tab's. A diagram is held to 0.25 to 8 times its fitted size.
- **Only the `<svg>` is transformed**, never the figure or the shell: the host already clips, so the block's height, its outline and its handle keep their size and the remembered heights and scroll stability are untouched. The origin is the drawing's top-left corner (in CSS, `.cm-md-diagram > svg`), so a view is `translate(x, y) scale(s)` and the point under the pointer is `client - rect.left + x`.
- **The pan never leaves the box empty.** A larger drawing always covers the box and a smaller one stays inside it. A view within a hair of the fitted one is the fitted one (no transform at all), so a diagram nobody zoomed keeps the style attribute Pele wrote byte for byte (a test of T5 reads it).
- **A press at the fitted view selects at once, as in T6, which the owner approved. At any other view it is decided on release**: 3 px or more is a pan, less is a click (select, or show the source for the second press of a double click). The handle's `stopPropagation` still wins, and the controls stop their own presses, so using a control never selects or deselects.
- **The view is kept by the diagram text** in a map in memory (200 at most, fitted views not stored), like the remembered sizes. Editing the text starts that diagram from its fitted view; the info string (`width=N`) is not part of the text, so a resize does not reset it. Two diagrams with the same text share a view.
- **Pele draws again when the width of its box changes** (its README: it adapts the layout to the container width), which replaces the `<svg>` and drops what was set on it. A `MutationObserver` on the host puts the view and the fence width on the new drawing. The same replacement is why the `width=N` of T6 came out other than N: see the next point.
- **Found while verifying, not caused by T8, and fixed on the owner's call ("fix before T9"):** the `width=N` of T6 did not always draw at N. A narrower box made Pele lay the diagram out again for that width, so in the real window a six-node `flowchart LR` with `width=500` came out 313 px wide and turned top to bottom, `width=795` and `width=695` came out 847 px wide, and a sequence diagram (which Pele does not reflow) came out at exactly 500 px. The drag showed N while it ran and the committed drawing then differed. **The fix keeps Pele's box at the full width of the block** (the figure and the host no longer shrink to the drawing) **and scales the drawing inside it**, so its layout never depends on N and a `width=N` diagram is that diagram, smaller or larger, not another layout. What is drawn over it lies in an overlay whose box is as wide as the drawing, and the host is clipped to that box so a zoom stays inside the drawing. A width of N above the layout's natural width scales it up, as T6 allowed. ISC-991 is closed again on this evidence.
- **The handle measures the drawing unscaled** (the rectangle width divided by the view's scale), so dragging it on a zoomed diagram writes the width the drawing has, not the width the zoom makes it look.
- **Alt+wheel zooms by `exp(-deltaY * 0.0015)`, held between a half and double per event**, so a mouse notch is about a fifth and a touchpad adds up. The plain wheel and Ctrl+wheel are not touched (`zoomWheel.ts` acts only on Ctrl). Nothing else in the app listens for the wheel with Alt.
- **A tap on Alt after a zoom is kept from the window** (the `keyup` of Alt is cancelled once, on the editor, when the last Alt press zoomed), since Alt alone can focus a window menu. Only the cancelled event is tested; a physical Alt release was not.
- **The expand control shows, dimmed and doing nothing, until T9.** Hiding it would leave three controls where ISC-994 says four. `diagramExpand` is a facet T9 fills with the function that opens the panel; with one given, the control is enabled and hands on the diagram text. The wording of its hint ("Expand") is the final one.
- **The controls are a small card at the figure's top right** (`--card`, `--border`, the copy button's size and hover), shown while the pointer is over the figure and hidden otherwise; they are in the figure beside the host so the clip does not cut them and the zoom does not move them. A dimmed control (reset at the fitted view, expand until T9) still gets the pointer: with `pointer-events: none` its press fell through to the diagram and it never showed its hint. A press on the card's padding is stopped too.
- **The overlay watches the width of the host, not its height,** since the host gets taller or shorter as the drawing scales, and a drawing that already has a width (a drag of the handle) keeps it when the fence still says the old one. A first version watched every resize and put the fence width back during a drag, which kept the preview at N until the button was released.
- **The view is held to the box again when Pele redraws,** since the redraw is for a new width and may have turned the diagram, and a pan ends when a move arrives with no button down.
- **Owner review: "Looks right".** Asked once (2026-12-03) with the screenshots in `Downloads/p92-t8/`, a scratch tab open in the debug window, the dimmed expand named, and the one check I could not make (releasing Alt after Alt+wheel, then typing) put to the owner. The owner chose "Looks right" and nothing changed after it. The same question asked what to do about the `width=N` gap: **fix it before T9**, as the next change (ISC-991 stays open until it is fixed).

## P9.2-T9: Floating preview panel

- **The editor and the panel meet at a facet** (`blocks/diagramPanel.ts`), as `codeCopy` hands the app the clipboard: `diagramPanel` holds a host with `follow(code, owner, entered)` and `open(code, how, owner)`. A view without one has no panel, no preview button, and an expand control that does nothing. The panel is a Vue component in `features/diagramPanel/` (`no-vue-in-editor`), mounted once in `AppShell.vue`, and the store behind it is handed to `documents/store.ts` with `provideDiagramPanel` because the settings, which the store needs, import the documents.
- **Follow, don't poll.** A `ViewPlugin` looks at the Mermaid fence the caret is in on every selection or text change and says something only when what it would say changes. `entered` is true when the fence is another one (its start is not where the last one started, after the edits are mapped) and false for an edit of the same fence, so the panel can keep its zoom while someone types and start again at the fitted view for a new diagram. A fence in a quote has no panel (D23), a fence with another language word has none, and with `editor.mermaid` off the plugin says nothing, since the diagrams are then plain code on purpose.
- **Two reasons to be open** (D14, D22, D22a). A live panel follows the caret, goes when it leaves, and closing it writes `editor.mermaidLivePreview: false` (otherwise the next key would open it again). An expanded panel stays until closed and closing it writes nothing. The caret entering another diagram's source while the live preview is on turns an expanded panel into a live one, since the caret is where the owner is looking. Turning the setting off elsewhere (palette, Settings, the file) takes a live panel away, and turning it on opens the diagram the caret is in.
- **Redraw 200 ms after the last key**, not 300: the plan says "within 300 ms of the last keystroke" and a drawing costs 4 to 25 ms (Pele measurements in this file), so a wait of 300 would miss it. Measured in the real window as 211 and 217 ms from the key to the changed panel. A new diagram is drawn at once.
- **Two hosts, one in front.** Pele draws into the host that is not showing, and when it has drawn the hosts swap and the old drawing is destroyed, so a text that fails never takes the last good drawing away. A text that fails shows its error in a strip under the drawing: Pele's message, or "This diagram type is not supported." for a type it has no drawing for.
- **The panel lays the diagram out for its own width** (Pele adapts to its container), at its natural size and never larger (D19). A diagram taller than the panel is fitted by scaling it down so it can be seen whole, and the wheel, the drag and the double click (back to fitted) work from there, within 0.25 and 8 times that, as in the page. `placement.ts` has these numbers apart from the component. A flowchart written `LR` therefore comes out top to bottom in a narrow panel, as Pele does for any narrow box.
- **It cannot take the focus.** Every press on the panel has its default prevented (`@mousedown.prevent`), so the field that had the focus keeps it, and the panel has no field of its own. It has no keyboard use for that reason; the close button, the header and the edges are for the mouse.
- **Where it is** is a rectangle in the window's pixels, kept in `features/diagramPanel/rect.ts` apart from the store so that `documents/session.ts` can write it as `workspace.diagramPanel` and read it back without importing the settings. It opens there, clamped to the window it finds, and in the bottom right of the pane of the view it follows (the view's box, or the editor area for an expand) the first time. **Found while verifying:** the first version held it to the whole window, so it could be pushed over the window's minimise, maximise and close buttons; it is now held between the title bar and the status bar.
- **The preview button** is its own item in the scan (`diagramPreview`), drawn before the copy button whether or not there is a clipboard, so the left-of-copy place is a CSS offset (26 px) and not a property of the copy button.
- **Fonts and colours** are Pele's `--pele-*` variables on the panel's viewport, the same list as a diagram in the page (`blocks/theme.ts`); the first version left them out and the labels of a sequence diagram were dark on a dark card. The two font variables come from `editor/diagram.ts` (`DIAGRAM_FONT_VARIABLES`), since `ISC-392` keeps the `--doc-font-*` names inside `src/editor`.
- **Not done, left for the owner to say:** zoom buttons in the panel (the wheel, the drag and the double click are there, the buttons of the page's diagrams are not), a keyboard way to close it (it takes no focus), and the whole-window bounds of a second window.
- **Owner review is open** (ISC-998 to ISC-1006): the owner is asked once, with the screenshots in `Downloads/p92-t9/`.
