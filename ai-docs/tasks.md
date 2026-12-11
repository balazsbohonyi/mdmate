# Tasks

Mark `[x]` only when the task's "Done when" in its phase plan holds. Each task lists the ISA claims it closes; claims live in `ISA.md`.

## Phase 0: Spike and scaffold ([plan](phases/phase-00/plan.md))

- [x] P0-T1: Scaffold Tauri, Vue, Tailwind and shadcn-vue (ISC-169 closes in P0-T3, see decisions)
- [x] P0-T2: Add lint, type and format configs with both gates — closes ISC-22, ISC-23
- [x] P0-T3: Build `scripts/check-arch.mjs` — closes ISC-9, ISC-12, ISC-13, ISC-21, ISC-24, ISC-73 (and ISC-169, see decisions)
- [x] P0-T4: Build `scripts/check-isa.mjs` — supports ISC-22
- [x] P0-T5: Add CI for gates and macOS and Linux compiles — closes ISC-10, ISC-11
- [x] P0-T6: Generate test fixtures — supports all fixture probes
- [x] P0-T7: Build the perf harness and raw IPC file read — supports ISC-4 to ISC-7
- [x] P0-T8: Measure the baseline with throwaway decorations — supports ISC-4, ISC-5, ISC-7
- [x] P0-T9: Answer the fog questions — resolves `## Not yet specified` entries

## Phase 1: Workbench ([plan](phases/phase-01/plan.md))

- [x] P1-T1: Design tokens and built-in theme files — closes ISC-14
- [x] P1-T2: App shell with titlebar, sidebar frame and status bar — closes ISC-25, ISC-26, ISC-27
- [x] P1-T3: Split tree model — closes ISC-28, ISC-29, ISC-30, ISC-31
- [x] P1-T4: Pane rendering and resize handles — closes ISC-34
- [x] P1-T5: Pointer-based tab dragging — closes ISC-32, ISC-33, ISC-176
- [x] P1-T6: Command registry, split shortcuts and sidebar toggle — closes ISC-35, ISC-171, ISC-172

## Phase 2: Documents ([plan](phases/phase-02/plan.md))

- [x] P2-T1: File layer with encoding detection and atomic save — closes ISC-1, ISC-39, ISC-40 (ISC-37 moves to P2-T2, see decisions)
- [x] P2-T2: Host interface and open flow — closes ISC-36, ISC-37, ISC-98, ISC-174
- [x] P2-T3: Master state and follower views — closes ISC-6, ISC-38, ISC-41, ISC-42, ISC-43
- [x] P2-T4: Line-ending preservation and edit isolation — closes ISC-2, ISC-3
- [x] P2-T5: Watcher and conflict handling — closes ISC-44, ISC-45, ISC-46
- [x] P2-T6: Hot exit and session restore — closes ISC-47, ISC-48, ISC-49
- [x] P2-T7: Large-file mode and open speed — closes ISC-5, ISC-8

## Phase 3: Inline preview ([plan](phases/phase-03/plan.md))

- [x] P3-T1: Inline layer and headings — closes ISC-50, ISC-63
- [x] P3-T2: Emphasis and inline code — closes ISC-51.1, ISC-51.2, ISC-51.3, ISC-52
- [x] P3-T3: Links, lists, blockquotes and rules — closes ISC-53, ISC-54, ISC-55, ISC-56
- [x] P3-T4: Caret reveal — closes ISC-57, ISC-58, ISC-59, ISC-60
- [x] P3-T5: Source toggle and raw copy — closes ISC-61, ISC-62
- [x] P3-T6: Typing and startup targets with preview on — closes ISC-4, ISC-7

## Phase 4: Block preview ([plan](phases/phase-04/plan.md))

- [x] P4-T1: Block layer and tables — closes ISC-64, ISC-65, ISC-183
- [x] P4-T2: Images — closes ISC-66, ISC-67, ISC-72, ISC-180, ISC-181, ISC-182
- [x] P4-T3: Frontmatter and checkboxes — closes ISC-68, ISC-69, ISC-184
- [x] P4-T4: Code highlighting — closes ISC-70, ISC-71
  - [x] Follow-up to P4-T4: code block container (`c85e3c7`) — closes ISC-185, ISC-186, ISC-187, ISC-188, ISC-189
- [x] P4-T5: Editor content padding (`9bf2af0`) — a UX fix from your screenshot of two side-by-side panes; closes no ISC

## Phase 5: Links and editing ([plan](phases/phase-05/plan.md))

- [x] P5-T1: Link guard — closes ISC-16, ISC-17, ISC-18
- [x] P5-T2: Link navigation — closes ISC-74, ISC-75, ISC-76, ISC-77, ISC-78, ISC-82
- [x] P5-T3: Broken links and history — closes ISC-79, ISC-80, ISC-81
- [x] P5-T4: Format commands — closes ISC-83, ISC-84, ISC-85, ISC-86, ISC-87, ISC-88, ISC-89
- [x] P5-T5: List editing — closes ISC-90, ISC-91, ISC-92, ISC-93, ISC-94
- [x] P5-T6: Smart paste and single selection — closes ISC-95, ISC-96
- [x] P5-T7: Drag selected text — closes ISC-177, ISC-178, ISC-179 (spike passed in P0, see decisions)

## Phase 6: Workspace ([plan](phases/phase-06/plan.md))

- [x] P6-T1: File tree, Open and Remove Folder — closes ISC-97, ISC-99, ISC-105, ISC-132, ISC-192, ISC-193, ISC-194, ISC-195
- [x] P6-T2: File operations and copy on drop — closes ISC-100, ISC-101, ISC-102, ISC-103, ISC-104, ISC-196, ISC-197, ISC-198, ISC-199
- [x] P6-T3: Text and image tabs, drop to open — closes ISC-106, ISC-107, ISC-108, ISC-109, ISC-110, ISC-111, ISC-112, ISC-200, ISC-201, ISC-202
- [x] P6-T4: Link scanner — closes ISC-116, ISC-117, ISC-118, ISC-119, ISC-120, ISC-121, ISC-124
- [x] P6-T5: Rewrite engine — closes ISC-113, ISC-114, ISC-115, ISC-122, ISC-125, ISC-128
- [x] P6-T6: Rewrite UI — closes ISC-123, ISC-126, ISC-127, ISC-129, ISC-175
- [x] P6-T7: Quick open and command palette — closes ISC-130, ISC-131
- [x] P6-T8: Untitled files, Save As, Revert, Close All, Open Recent — closes ISC-203, ISC-204, ISC-205, ISC-206, ISC-207, ISC-208, ISC-209, ISC-210, ISC-211, ISC-212
- [x] P6-T9: Tab context menu and Find File References — closes ISC-213, ISC-214, ISC-215, ISC-216, ISC-217, ISC-218
- [x] P6 follow-ups from the owner's UAT walk (one commit each, no task tag) — closes ISC-223 to ISC-233: tab menu and hints, tooltip arrow, editor hints, delete confirmation and tab closing, sidebar path items and Open Folder, resizable sidebar, images up to the workspace folder, image zoom kept
- [x] P6 follow-ups from the owner's second UAT walk (one commit each, no task tag) — closes ISC-236 to ISC-248: status bar without the OS name, menu shortcut baseline, plain frontmatter pill, pointer cursor over followable links, tree drag cursors, resize handles that take the keys, no WebView context menu, one path separator in both copies, plain file errors, scroll position per tab, the same file in two panes, a scrolling tab strip with + and a tab list, thin scrollbars. F12 as a setting moved to P8-T1 (ISC-249)

## Phase 7: Search and outline ([plan](phases/phase-07/plan.md))

- [x] P7-T1: Find and replace — closes ISC-133, ISC-134, ISC-135, ISC-136 (and ISC-258 to ISC-265)
- [x] P7-T2: Folder search — closes ISC-137, ISC-138, ISC-139, ISC-140
- [x] P7-T3: Outline panel — closes ISC-141, ISC-142, ISC-143, ISC-144
- [x] P7-T4: Folder search filters, toggles in the box, a visible Stop — closes ISC-295 to ISC-303 (Find in Folder, the pattern grammar, bad patterns, the Stop button)
- [x] P7-T5: Close All closes only its own pane, and Close to the Right — closes ISC-307, ISC-308
- [x] P7-T6: Search and Find matches as ticks along the editor scrollbar — closes ISC-309, ISC-310

## Phase 7.1: Workspace index ([plan](phases/phase-07.1/plan.md))

- [x] P7.1-T1: The index (build, exclusion list, disk cache, reconcile, watcher, own-op updates, status bar) — closes ISC-281, ISC-282, ISC-283, ISC-284, ISC-285, ISC-286, ISC-287, ISC-288, ISC-289, ISC-292
- [x] P7.1-T2: Quick Open from the index — closes ISC-290, ISC-291
- [x] P7.1-T3: Link scans and folder search from the index — closes ISC-293, ISC-294
- [x] P7.1-T4: Ctrl+P matches names as typed, and only the name unless the query has a slash — closes ISC-313, ISC-314
- [x] P7.1-T5: Rename and move ask before they read, or do not look for links at all (`links.onRename`: ask, update, never) — closes ISC-315 to ISC-319 and ISC-321; ISC-320 is P8-T1

## Phase 8: Configuration ([plan](phases/phase-08/plan.md))

Phase 9 runs before this phase (owner's decision, 2026-11-13): image paste ships with a built-in `assets` folder and P8-T1 makes it a setting.

**Phase 8 is done (owner, 2026-11-17).** Every task below is closed. ISC-146 (built-in themes copy no SublimeText assets) was a review the owner does by hand, and they passed it on the same day.

- [x] P8-T1: Settings core: the file, its validation, live apply, the typed settings object — closes ISC-147, ISC-148, ISC-320, ISC-384, ISC-386
- [x] P8-T1b: The behaviour behind each key (paste folder, word wrap, large-file size, recent caps, excluded folders, devtools and F12) — closes ISC-330, ISC-359, ISC-364, ISC-365, ISC-366. ISC-368 moved to P8-T1d (it names the row) and ISC-249 was closed after P8-T1f, with the palette toggle and a release build the owner allowed
- [x] P8-T1c: The Settings tab: new tab kind, singleton, session restore, Ctrl+, , menu, palette, gear — closes ISC-343, ISC-344, ISC-345, ISC-346, ISC-347, ISC-348, ISC-387, ISC-388, ISC-389
- [x] P8-T1d: The screen: one row component, five categories, search, banner, dirty-tab prompt, locked row — closes ISC-349 to ISC-357, ISC-367, ISC-368, ISC-369 and the new ISC-390, ISC-391; ISC-358 stays open (only Dark exists) and moves to P8-T3 with the P8-T1f commit
- [x] P8-T1e: Fonts: three families, base size, code size, heading scale, applied live — closes ISC-360, ISC-361, ISC-362, ISC-363 and the new ISC-392, ISC-393
- [x] P8-T1f: Palette toggles that show their state, and Switch Theme — closes ISC-153, ISC-370 and the new ISC-394, ISC-395; ISC-249 has its Toggle Developer Tools command and was closed afterwards by F12 on a release build the owner allowed; ISC-358 and ISC-371 moved to P8-T3, they need the themes
- [x] P8-T2: Keybindings: the file, the rebind API, the on-screen recorder — closes ISC-149, ISC-372, ISC-373, ISC-374, ISC-375, ISC-376 and the new ISC-402 to ISC-411
- [x] P8-T3: Themes: Dark, Light, Sepia and System, user theme files, Customize, the colour editor — closes ISC-145, ISC-150, ISC-151, ISC-173, ISC-377, ISC-378, ISC-379, ISC-380, ISC-381, ISC-382, ISC-383, ISC-385, ISC-358, ISC-371 and the new ISC-445 to ISC-458; ISC-146 (no SublimeText assets) was left for the owner to review, and they passed it on 2026-11-17
- [x] P8-T4: Portable mode — closes ISC-152 and the new ISC-459 to ISC-461
- [x] P8-T5: Settings polish: sub-group headings in `--primary`, hide-contrast-warnings (on by default), colors shown as hex or OKLCH — the new ISC-462 to ISC-470 (owner request after P8-T3)
- [x] P8-T6: Managing themes (and the follow-ups, ISC-483 to ISC-510 and ISC-532 to ISC-553): names, a list, New theme, rename, duplicate, delete to the Recycle Bin, dark/light switch, per-color reset, scroll to the editor (owner request; plan in the plans folder) — the new ISC-471 to ISC-482
- [x] P8-T7: Theme preview tab beside Settings: a small real app and a rich sample note with a checkbox list (owner request) — closes ISC-511 to ISC-531 (the tab and the miniature in part 1, the gallery and the states strip in part 2)

## Phase 9: Image authoring ([plan](phases/phase-09/plan.md))

- [x] P9-T1: Paste images — closes ISC-154, ISC-155, ISC-160, ISC-329
- [x] P9-T2: Drop images — closes ISC-156, ISC-328
- [x] P9-T3: Draw `<img>` tags — closes ISC-323, ISC-324
- [x] P9-T4: Select, resize and delete images — closes ISC-157, ISC-158, ISC-159, ISC-322, ISC-325, ISC-326
- [x] P9-T5: Images in untitled documents (a draft folder per document) — closes ISC-327, ISC-331, ISC-332, ISC-333

## Phase 9.1: Polish ([plan](phases/phase-09.1/plan.md))

Phase 9.1 collects the small fixes and rough edges found in daily use, between the last feature phase and the release (owner's decision, 2026-11-17). Each fix is one task with a claim in `ISA.md`. New tasks go above Phase 10.

- [x] P9.1-T1: Empty table cells keep their column — closes ISC-554
- [x] P9.1-T2: No browser shortcuts: Ctrl+R, F5, zoom keys and the other WebView2 defaults do nothing, F12 stays on the setting — closes the new claims (owner request)
- [x] P9.1-T3: Zoom the whole window with Ctrl+plus, Ctrl+minus, Ctrl+0 and Ctrl+wheel, kept in a `view.zoom` setting — closes the new claims (owner request)
- [x] P9.1-T4: Sidebar toggle button next to the menu in the title bar — closes the new claim
- [x] P9.1-T5: Inline code uses the code font at the content size; the code size is for blocks — reopens ISC-363 and closes the new claims
- [x] P9.1-T6: Tab strip look: no top edge, rounded tabs, lighter strip, inactive tab colour, separators that hide on hover — closes the new claims
- [x] P9.1-T7: Pin and unpin tabs: pin icon with the dirty dot, pinned tabs first, skipped by the Close commands — closes the new claims
- [x] P9.1-T8: File-type icons in the sidebar (Material Icon Theme subset) — closes the new claims
- [x] P9.1-T9: Select several files in the sidebar; batch delete with one confirmation; move them together — closes the new claims
- [x] P9.1-T10: Drag selected files and folders out to the desktop as copies (spike first; may move to Phase 10) — closes the new claims
- [x] P9.1-T11: Tables inside list items are drawn as tables, at the item's indent — closes the new claims (owner request; independent of T9 and T10)
- [x] P9.1-T12: Ctrl+Tab and Ctrl+Shift+Tab cycle the pane's tab-list menu, Ctrl+PageUp and Ctrl+PageDown switch tabs directly — closes ISC-601 to ISC-604
- [x] P9.1-T13: Space on an outline heading jumps there and keeps focus in the outline — closes ISC-605
- [x] P9.1-T14: Outline layout: taller rows, indent by rank, sizes, bold top level, muted deeper levels, current section marked — closes ISC-606 to ISC-610
- [x] P9.1-T15: No `Failed to unregister class Chrome_WidgetWin_0` error when the window closes — closes ISC-611
- [x] P9.1-T16: Line numbers (setting, off by default), frontmatter counted, collapsed pill unnumbered — closes ISC-612 to ISC-616
- [x] P9.1-T17: Remember window size, position and maximised state — closes ISC-617, ISC-618
- [x] P9.1-T18: Restore the sidebar as it was left: expanded folders, collapsed roots, visibility and active panel — closes ISC-619 to ISC-622
- [x] P9.1-T19: List markers `-`, `*` and `+` are drawn as an en dash — closes ISC-623, ISC-624
- [x] P9.1-T20: Line height settings for the body and for code blocks, beside the size fields — closes ISC-625 to ISC-629
- [x] P9.1-T21: Line numbers: smaller, muted, on a subtle gutter background, in the code font, all themes — closes ISC-630 to ISC-633
- [x] P9.1-T22: Line selections stop at the text edges, not in the padding — closes ISC-634, ISC-635
- [x] P9.1-T23: The sidebar cannot be resized narrower than its tab strip — closes ISC-636 to ISC-638
- [x] P9.1-T24: Outline: the lowest level is always bold, and the next one too when it occurs once — closes ISC-639, ISC-640 (ISC-607 gives up its bold clause)
- [x] P9.1-T25: Searchable font comboboxes for heading, body and code fonts, from an installed-font list — closes ISC-641 to ISC-644
- [x] P9.1-T26: Hide names in the tree (`.git`, `.idea`, `.vscode` and more) through a setting — closes ISC-645 to ISC-648
- [x] P9.1-T27: Git status backend: find git and repositories, read status, `git.enabled` and `git.path` settings — closes ISC-649 to ISC-654
- [x] P9.1-T28: Color tree rows by git status: added, changed, conflicted, ignored; tokens, refresh, many repositories — closes ISC-655 to ISC-660
- [x] P9.1-T29: Tables: taller header, rounded corners, striped rows with a setting — closes ISC-672 to ISC-677
- [x] P9.1-T30: A colour square before inline code that is a hex colour — closes ISC-678 to ISC-681
- [x] P9.1-T31: Stop touchpad overscroll from shifting the whole window — closes ISC-691, ISC-692
- [x] P9.1-T32: Colours: code background visible in all themes (one token for blocks and inline code), neutral inline code and heading text — closes ISC-693 to ISC-697 (owner request)
- [x] P9.1-T33: Code blocks: language label top left, copy button top right that copies the code — closes ISC-698 to ISC-703 (owner request)
- [x] P9.1-T34: The indexing bar in the status bar uses the primary colour — closes ISC-704, ISC-705 (owner request)
- [x] P9.1-T35: Open All for a multi-selection of files in the sidebar (menu and Enter), into the active pane — closes ISC-706 to ISC-709 (owner request)
- [x] P9.1-T36: Inline code and code blocks get a border in a token of their own, and inline code gets padding — closes ISC-710 to ISC-713 (owner request)
- [x] P9.1-T37: Inline code padding 1px 2px, and 0.4em above and below in the body cells of a table — closes ISC-714 (owner request)
- [x] P9.1-T38: Font presets (System default + bundled Editorial, Modern, Journal), live preview cards, optical inline code scale, source/raw code font, OFL-1.1 license notices — closes ISC-715 to ISC-721
- [x] P9.1-T39: Per-preset typography sizes (text/code size & line height, heading scale), preset-inherited size overrides, and Comfort/Compact density toggle — closes ISC-722 to ISC-727
- [x] P9.1-T40: Custom user font presets (`font-presets/*.json`), searchable scrollable preset grid, Built-in badges, card ellipsis menu, and Open font presets folder — closes ISC-728 to ISC-735
- [x] P9.1-T41: Polish: hide native search cancel button + thin clear `X` on Settings searches, fix rename error flash, scroll active preset into view, scroll-only preset scrollbar, 3-col desktop grid at 6+ presets — closes ISC-736 to ISC-740 (owner request)
- [x] P9.1-T42: A drawn checkbox from theme tokens in every theme, with a `checkbox-background` token — closes ISC-741 to ISC-743 (owner request)
- [x] P9.1-T43: Nested list items at twice the indent, and a one-line gap below a list — closes ISC-744 to ISC-747 (owner request)
- [x] P9.1-T44: Fenced code blocks inside list items drawn as code containers — closes ISC-748 to ISC-751
- [x] P9.1-T45: Go to line (`Mod+G`) with live preview of the jump — closes ISC-752 to ISC-756 (owner request)
- [x] P9.1-T46: Links with a line suffix (`file:548`, `#L548`) open at the line — closes ISC-757 to ISC-761
- [x] P9.1-T47: Sticky headings at the top of a scrolled Markdown document — closes ISC-762 to ISC-768 (owner request)
- [x] P9.1-T48: Status bar file info: line and column, selection, words, line ending, encoding, language — closes ISC-769 to ISC-775 (owner request)
- [x] P9.1-T49: Git branch of the focused file in the status bar — closes ISC-776 to ISC-780 (owner request)
- [x] P9.1-T50: Delete engine with progress and Cancel, spike first — closes ISC-781 to ISC-785 and ISC-803 (owner request)
- [x] P9.1-T51: Delete progress dialog after 2 seconds — closes ISC-786 to ISC-792 (owner request)
- [x] P9.1-T52: Permanent delete: `Shift+Delete` and Delete Permanently — closes ISC-793 to ISC-797 (owner request)
- [x] P9.1-T53: Monochrome built-in theme with gray file icons — closes ISC-798 to ISC-802 (owner request)
- [x] P9.1-T54: Refuse to open binary and oversized files — closes ISC-809 to ISC-815, ISC-822 to ISC-826 (owner request)
- [x] P9.1-T55: Hide files by extension with `*.ext` in Hidden names — closes ISC-816, ISC-817 (owner request)
- [x] P9.1-T56: No Delete when workspace folders are selected — closes ISC-818 to ISC-821 (owner request)
- [x] P9.1-T57: No flash of Markdown source on a first tab show or a far jump — closes ISC-839 to ISC-847 (owner request)
- P9.1-T58: Dropped on 2026-11-28 by the owner, replaced by P9.1-T62 (ISA Decisions)
- [x] P9.1-T59: Toggle Developer Tools opens and closes the window, spike first — closes ISC-851 to ISC-858 (owner request)
- [x] P9.1-T60: Arrow keys between the buttons of every question — closes ISC-859 to ISC-867 (owner request)
- [x] P9.1-T61: Bundled fonts load in the built app, with no policy refusal — closes ISC-868 (owner request)
- [x] P9.1-T62: Fixed 10 MB plain-source limit, no setting — closes ISC-869 to ISC-872 (owner request)
- [x] P9.1-T63: Progress bar while a tab is drawn (after T62) — closes ISC-873 to ISC-875, ISC-909 (owner request)
- [x] P9.1-T64: Ctrl+E renders a file above the limit (after T63) — closes ISC-876 to ISC-883 (owner request)
- [x] P9.1-T65: A rendered large tab after a restart (after T64) — closes ISC-884 to ISC-889 (owner request)
- [x] P9.1-T66: Amber strip for plain source (after T65) — closes ISC-890 to ISC-895, ISC-904 (owner request)
- [x] P9.1-T67: Exact find count and complete scrollbar marks — closes ISC-896 to ISC-901, ISC-906 to ISC-908 (owner request)
- [x] P9.1-T68: Scrollbar dragging in large files, time-boxed, last — closes ISC-902, ISC-903, ISC-905 (owner request)
- [x] P9.1-T69: Ctrl+T opens and closes the theme list — closes ISC-912, ISC-913 (owner request)
- [x] P9.1-T70: Folders in Ctrl+P, with folder and file icons (after T69) — closes ISC-914 to ISC-921 (owner request)
- [x] P9.1-T71: Minimap drawing, setting and toggle (after T70) — closes ISC-922 to ISC-929 (owner request)
- [x] P9.1-T72: Minimap shade, press, drag and wheel (after T71) — closes ISC-930 to ISC-934 (owner request)
- [x] P9.1-T73: Minimap marks and speed gates (after T72) — closes ISC-935 to ISC-937 (owner request)
- [x] P9.1-T74: Folder search marks can be dismissed — closes ISC-306, ISC-309, ISC-942 to ISC-945 (owner request)
- [x] P9.1-T75: Measure a throwaway preview minimap against the 1 ms bar (after T74) — no claim closes
- [x] P9.1-T76: Preview minimap in live preview (after T75) — closes ISC-924 to ISC-926, ISC-929, ISC-946 to ISC-959 (owner request)

## Phase 9.2: Mermaid and math ([plan](phases/phase-09.2/plan.md))

Phase 9.2 draws math (KaTeX) and Mermaid diagrams (Pele) in live preview, with zoom in place and a floating preview panel, before the release work (owner's decision, 2026-12-02, which takes both out of Out of Scope). T1 is a go/no-go spike for Pele. The answers behind the plan are in [decisions](phases/phase-09.2/decisions.md).

- [x] P9.2-T1: Spike: Pele against mermaid.js — no claim closes
- [x] P9.2-T2: Lazy-bundle guard (after T1) — closes ISC-1007
- [x] P9.2-T3: Math parser (after T2) — closes ISC-960 to ISC-966
- [x] P9.2-T4: Math rendering (after T3) — closes ISC-967 to ISC-977
- [x] P9.2-T5: Mermaid widget (after T4) — closes ISC-978 to ISC-987
- [x] P9.2-T6: Diagram selection and resize (after T5) — closes ISC-988 to ISC-992
- [x] P9.2-T7: Mermaid source highlighting (after T6) — closes ISC-993
- [x] P9.2-T8: Pan and zoom in place (after T7) — closes ISC-994 to ISC-997
- [x] P9.2-T9: Floating preview panel (after T8) — closes ISC-998 to ISC-1006
- [x] P9.2-T10: Speed, other surfaces and docs (after T9) — closes ISC-1008 to ISC-1013
- [x] P9.2-T11: Diagrams drawn like images (after T10) — closes ISC-1016 to ISC-1026
- [x] P9.2-T12: Minimap diagram boxes and muted marks, centring setting, gallery fixture (after T11) — closes ISC-1027 to ISC-1033 (owner request)
- [x] P9.2-T13: Full-width minimap boxes with corner marks, diagram font setting, Math & Mermaid group, shorter menu, Ctrl+. (after T12) — closes ISC-1034 to ISC-1042
- [x] P9.2-T14: Taking `width=N` out of a diagram's fence resets its zoom and pan (after T13) — closes ISC-1043; ISC-1044 is the owner's
- [x] P9.2-T15: The preview panel follows the edits of its own diagram with the live preview off (after T14) — closes ISC-1045; ISC-1046 is the owner's
- [x] P9.2-T16: The preview panel has two sizes, the whole window and its own, with a maximize button (after T15) — closes ISC-1047; ISC-1048 is the owner's
- [x] P9.2-T17: The live preview setting is changed only from the settings; the preview button shows with it on; closing the panel only closes it (after T16) — closes ISC-1049; ISC-1050 is the owner's
- [x] P9.2-T18: With the live preview off the show-rendered button moves next to the copy button (after T17) — closes ISC-1051; ISC-1052 is the owner's
- [x] P9.2-T19: The centring test reads the theme source with LF, so the Windows CI passes (after T18) — closes ISC-1053
- [x] P9.2-T20: Fit the diagram to the preview panel when it is maximized (up to 3 times its natural size) and when it is restored — closes ISC-1054; ISC-1055 is the owner's
- [x] P9.2-T21: HTML in Markdown, step 1: the `editor.html` setting, the shared tag reader and the allowlist — closes ISC-1056 to ISC-1059; ISC-1060 is the owner's
- [x] P9.2-T22: Inline HTML pairs (`mark kbd sub sup u ins del s strike small abbr q cite dfn samp var tt b i em strong code span a time bdo`), highlight tokens — closes ISC-1061 to ISC-1067; ISC-1068 is closed on the owner's check
- [x] P9.2-T23: HTML comments dimmed; `<br>` spike and its result — closes ISC-1069 to ISC-1072; ISC-1073 is closed on the owner's check
- [x] P9.2-T24: HTML block widget (`div p h1-h6 center img picture hr figure`, `align`, images through the image rules, links) — closes ISC-1074 to ISC-1079; ISC-1080 is closed on the owner's check
- [x] P9.2-T25: `<details>/<summary>` in one block, list-item containers, heights and caret edge cases, the Riftle README header as a fixture — closes ISC-1081 to ISC-1084; ISC-1085 is closed on the owner's check
- [x] P9.2-T26: Documents (architecture, decisions, ISA vision) for HTML, and the owner's three rounds of finishing touches — closes ISC-1086 to ISC-1092 and ISC-1094 to ISC-1097; ISC-1093 and ISC-1098 are closed on the owner's checks

Reading view and developer tools (owner request, 2026-12-05; plan: [T27 to T33](phases/phase-09.2/plan.md), answers in [decisions](phases/phase-09.2/decisions.md)):

- [x] P9.2-T27: One developer tools command: Toggle Developer Tools with F12, "Open or Close" removed — closes ISC-249, ISC-1099 to ISC-1102; ISC-1103 was the owner's, closed 2026-12-06
- [x] P9.2-T28: A view per tab (live, source, reading) in place of the per-pane raw mode; Ctrl+E acts on the tab (after T27) — closes ISC-1104 to ISC-1107
- [x] P9.2-T29: Reading view in the editor: read-only, no revealed syntax, no line numbers or sticky headings, locked blocks, a diagram's expand and panel kept, large files (after T28) — closes ISC-1108 to ISC-1116 and ISC-1137
- [x] P9.2-T30: The view button, its hint and Toggle Reading View (after T29) — closes ISC-1117 to ISC-1120; ISC-1121 was the owner's, closed 2026-12-06
- [x] P9.2-T31: Ctrl+click opens the other view to the right, linked tabs and the link icon (after T30) — closes ISC-1122 to ISC-1128
- [x] P9.2-T32: Linked tabs scroll together by document line (after T31) — closes ISC-1130 and ISC-1131; ISC-1129 and ISC-1132 closed on the owner's review 2026-12-06
- [x] P9.2-T33: Views and links in the session, typing speed with a pair open, documents (after T32) — closes ISC-1133 and ISC-1134; ISC-1135 and ISC-1136 closed on the owner's review 2026-12-06 (typing with a pair measured 16.5 ms against 16, accepted)
- [x] P9.2-T34: The preview minimap's rows keep one thickness alone in the window and in a split pane (owner request) — closes ISC-1138 and ISC-1140 (the empty strip at the top after a jump, owner report); ISC-1139 and ISC-1141 closed on the owner's review 2026-12-06
- [x] P9.2-T35: The Find bar keeps its columns in a reading pane, so Find is no longer the wide column (owner request) — closes ISC-1142; ISC-1143 is the owner's
- [x] P9.2-T36: A more noticeable Reading button: 25% larger, a filled circle in the tab strip colour, half over the minimap's edge (owner request, after T35) — closes ISC-1144; ISC-1145 is the owner's
- [x] P9.2-T37: Sticky headings in the heading colour and at least two rows tall (owner request, after T36) — closes ISC-1146 and ISC-1147; ISC-1148 is the owner's
- [x] P9.2-T38: A quieter minimap: its marks drawn at a lower alpha (owner request, after T37) — closes ISC-1149; ISC-1150 is the owner's
- [x] P9.2-T39: Ctrl+R toggles the reading view (owner request, after T38) — closes ISC-1151; ISC-1152 is the owner's
- [x] P9.2-T40: A wider grab area for the line between split panes (owner request, after T39) — closes ISC-1153; ISC-1154 is the owner's
- [x] P9.2-T41: Drag one or more files from the sidebar onto a pane or a tab strip to open them (owner request, after T40) — closes ISC-1155 to ISC-1160; ISC-1161 is the owner's
- [x] P9.2-T42: A sidebar image dropped on document text inserts a link, as an Explorer drop does (depends on T41) — closes ISC-1162 to ISC-1164; ISC-1165 is the owner's
- [x] P9.2-T43: A click on a tab in a scrolled strip selects that tab (owner finding, after T42) — closes ISC-1166; ISC-1167 is the owner's
- [x] P9.2-T44: Line numbers of headings sit on their lines in source mode (owner finding, after T43) — closes ISC-1168; ISC-1169 is the owner's
- [x] P9.2-T45: Proportional pane sizing on split and close (owner request, VS Code split parity) — closes ISC-1170, ISC-1171; ISC-1172 is the owner's
- [x] P9.2-T46: Double-click tab to maximize and restore panes, with accordion switching and session restore (depends on T45) — closes ISC-1173 to ISC-1176; ISC-1177 is the owner's
- [x] P9.2-T47: Double-click blank tab-strip space to open a new untitled tab (after T46) — closes ISC-1178; ISC-1179 is the owner's
- [x] P9.2-T48: A more visible line between split panes, in every theme (owner request, after T47) — closes ISC-1184; ISC-1185 is the owner's
- [x] P9.2-T49: The sidebar edge is a 1 px line at rest and a 4 px band on hover, focus or drag, like the pane handle (owner request, after T48) — closes ISC-1186; ISC-1187 is the owner's

## Phase 10: Ship ([plan](phases/phase-10/plan.md))

- [ ] P10-T1: Single instance and launch arguments — closes ISC-161, ISC-162, ISC-163
- [ ] P10-T2: Security review with the hostile fixture — closes ISC-15, ISC-19, ISC-20
- [ ] P10-T3: Installer and file association — closes ISC-164, ISC-165, ISC-166
- [ ] P10-T4: Portable zip and release workflow — closes ISC-167, ISC-168
- [ ] P10-T5: README and final claim sweep — closes ISC-170
