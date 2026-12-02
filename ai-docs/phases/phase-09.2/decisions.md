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
