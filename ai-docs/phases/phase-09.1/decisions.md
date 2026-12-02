# Phase 9.1 decisions

Deviations from `plan.md` and choices it left open. The same decisions are in the Decisions section of `ISA.md`.

## P9.1-T50: delete spike (ISC-781)

Progress and Cancel are too coarse during the move, so the plan's "stop and ask" applies. The owner read these notes (2026-11-27) and chose option 1 and guard B below. ISC-782, ISC-783 and ISC-788 are reworded to match.

**For a file or folder too big for the Recycle Bin, Windows shows a warning.** Yes destroys it. No keeps it whole and the operation reports that it was cancelled.

- **Setup.** A copy of this repository's `node_modules` in `D:\mdmate-spike\` (18,209 files, 2,318 folders, 281.6 MB). The copy leaves out pnpm's junctions (`robocopy /XJ`). A throwaway program outside the repository queued the one folder in an `IFileOperation` with the flags of `trash` 5.3.0 (`FOF_NO_UI | FOF_ALLOWUNDO | FOF_WANTNUKEWARNING`) and logged every progress sink call. Windows 11 Pro 10.0.26200, NVMe SSD, NTFS.
- **Time, three recycles of the whole folder:**

| Run | Shell counts | Shell moves | After the move | Total |
|---|---|---|---|---|
| 1 | 20.7 s | 78.1 s | 1.6 s | 100.6 s |
| 2 | 9.3 s | 4.3 s | 1.2 s | 14.9 s |
| 3 | 4.1 s | 3.2 s | 0.4 s | 7.7 s |

  Why the runs differ so much was not looked for. A plain `std::fs` walk that counts the same tree took 0.06 to 0.35 s.
- **Progress.** While counting, `UpdateProgress` comes about once per item (20,529 calls), with 0 done of 0, and the last of them gives the total. Then one `PreDeleteItem` for the top folder. During the move there is no call at all. Then one `PostDeleteItem` and one `UpdateProgress` with all done.
- **Recycle Bin.** One entry for the folder, 281,643,702 bytes. Restoring it took 6.0 s and gave back the same files, folders and bytes.
- **A normal recycle.** `PreDeleteItem` received the flags `0x282`, which include `TSF_DELETE_RECYCLE_IF_POSSIBLE` (`0x80`), and `PostDeleteItem` `0x270008` with a new item inside `$Recycle.Bin`.
- **Too big for the bin** (limit 3,749 MB, a dummy file of 4,773 MB). Windows showed warnings although `FOF_NO_UI` was set, and the owner answered Yes to each. Which cases showed one was not recorded. Every result below is after a Yes. The bin did not change.

| Case | What the sink saw | Result |
|---|---|---|
| The file, refusing when `0x80` is missing | `0x282`, then `0x270008` with no new item | Destroyed |
| The file, `trash` flags | The same | Destroyed, `Ok` |
| A folder holding it, refusing | The folder: `0x282`, then `0x270003` (not handled) with no new item. The file: `0x2` | Refused, file kept, operation aborted |
| The same folder, `trash` flags | The same calls, then `0x270008` with no new item for the file | File and folder destroyed, `Ok` |

  So `0x80` was missing only for what is inside a folder too big to recycle. The item queued as a file carried it and was destroyed. `0x270003` also comes with no new item and by itself lost nothing.
- **Answering No** (a second test, the same flags):

| Case | Warning | Result |
|---|---|---|
| A file of 4,773 MB | Asked to delete it permanently | Kept |
| A folder holding it and a small file | Asked the same for the folder | Folder and both files kept |
| A folder of two 2,500 MB files | Asked the same for the folder | Folder and both files kept |
| A file of 3,685 MB, with 281 MB already in the bin | None (0.1 s) | In the bin. Both older entries were still listed, and the bin held more than its limit |

  After No, `PostDeleteItem` and `PerformOperations` returned `0x80270000` (`COPYENGINE_E_USER_CANCELLED`) and `GetAnyOperationsAborted` said true. The results are consistent with "too big" meaning over the bin's limit (3,749 MB) rather than over the room left in it, with a folder counted as a whole. The exact cutoff between 3,685 and 4,773 MB was not measured.
- **Today's app.** `trash` 5.3.0 sets the same flags, `FOF_WANTNUKEWARNING` among them, so mdmate should show the same warning. By its source `trash` returns an error after No and success after Yes. mdmate's own question still says the files move to the Recycle Bin. Not tried through the app.
- **Guard (ISC-784).** The owner chose B. The choice was between:
  - A. Keep the warning. Windows decides what is too big, and the owner can still delete such an item for good. ISC-784 needs new wording.
  - B (recommended). Refuse it. With the sizes from the counting walk, leave out what the bin cannot take before queuing, and report it as kept. ISC-784 stands. It rests on the bin's limit read from the registry (`MaxCapacity`), so the warning stays on behind it for what the check misjudges or cannot size, a `PreDeleteItem` without `0x80` is still refused, and anything destroyed is reported.
  - Not measured, and in favour of B: in A, a No may cancel the rest of a selection (ISC-786), and the warning comes in the move, where the app's Cancel cannot act, while the progress dialog is up (ISC-788).
- **Links.** A folder with a junction to 200 files: the shell counted the junction as one item (13 calls for 12 items), recycled the folder, and left the 200 files in place. Restoring it was not tried.
- **Not measured.** A drive with no bin (also unchecked in the app for theme and font preset files, ISC-477 and ISC-728), whether a No stops the other items of a selection, and where the warning appears when the operation has no owner window.
- **Cancel while counting works.** Returning `E_ABORT` from the 5,000th `UpdateProgress` (at 1.22 s) ended the operation 8 ms later, with no further callback. All 18,209 files stayed in place and the bin stayed empty.
- **Cancel during the move does nothing.** Asked 0.5 s after `PreDeleteItem`, it was first read 2.9 s later in `PostDeleteItem`. The whole folder was already in the bin as one entry.
- **The result does not say what happened.** Both cancelled runs returned `0x80004004` (operation aborted) from `PerformOperations`, the second one although everything had been recycled. `GetAnyOperationsAborted` said false both times. The engine has to look at the disk to know what is gone.
- **Not measured.** Several items in one operation (ISC-786), and splitting a folder into its children.
- **Options, for the owner:**
  1. A percent while the shell counts (its calls so far over our own count), then a bar with no percent for the move. Cancel works only while counting. One bin entry. ISC-782, ISC-783 and ISC-788 need new wording.
  2. A bar with no percent from start to end. Cancel as in 1. The same claims need new wording, and ISC-782 loses more.
  3. Queue a folder's children instead of the folder, for progress and Cancel between them. Many bin entries, which breaks ISC-785, and a cancelled folder is left half deleted. How fine it gets depends on the tree and was not measured.

## P9.1-T12: Ctrl+Tab cycles the tab-list menu

- **Palette run.** The Cycle Tabs commands run from the command palette have no key press, so there is no release to wait for. They switch to the next or previous tab at once, with no menu. The plan did not say.
- **Focus stays put.** The menu the cycle opens does not take focus: the keys that drive it (Tab, the arrows, Escape, Enter, the release of Ctrl) are read by the page, so the editor keeps its caret and CodeMirror never sees them. Committing puts the caret in the editor of the tab switched to.
- **Ways out.** Besides the release of Ctrl and Escape, the cycle ends with no switch when the window loses focus (a release that never arrives) and when another pane takes the focus. A click outside the menu cancels it too.
- **Open risk (ISC-604).** Whether WebView2 hands Ctrl+Tab to the page was not tried; `disable_browser_keys` is set but nothing has used this chord. The owner checks it in `pnpm tauri dev`.

## P9.1-T13: Space on an outline heading

Done as planned. A held Space acts once, like Enter and like the tree. Space with nothing selected only stops the list scrolling.

## P9.1-T14: Outline layout

- **Muting is not a theme token.** The plan said "tokens in `tokens.css` and the theme files". `tests/styles/themes.test.ts` keeps every color function out of `tokens.css`, and a new theme token reaches the color editor and every custom theme. So the steps are two classes in `src/styles/outline.css` (the arch rule allows color literals only in `src/styles/`) that mix `--sidebar-foreground` with `--muted-foreground` (67%, 33%, then the muted token itself). Both ends are checked by `CONTRAST_PAIRS`, which now also holds `muted-foreground` on `sidebar` and on `sidebar-accent` (the selected row), and a mix lies between them.
- **Selected row.** It keeps the selection color and is not muted.
- **Current section.** A 2 px primary bar on the left edge of the row and `aria-current`; no fill, so it reads beside the selection fill.
- **Row height.** `--spacing-outline-row` (1.875rem) in `tokens.css` and `OUTLINE_ROW_HEIGHT` (30) in `layout.ts`; a test holds them equal. `visibleWindow` takes the row height as an argument (default: the tree's 24).

## P9.1-T15: No error 1412 when the window closes

- **Confirmed cause.** `quit_app` ended the process with `app.exit(0)` while the WebView2 window was alive. Reproduced in `pnpm tauri dev` (stderr to a file, a close message to the window), then removed with `end_app`: destroy the windows, let the event loop leave. Three closes afterwards printed nothing; markers showed `CloseRequested`, `end_app` and `RunEvent::Exit` in order.
- **Fallback.** A stuck page still cannot keep the app open: after the grace period `end_app` runs, and a second grace period later `app.exit(0)` ends it for certain.
- **Open (ISC-611).** The release exe was not run, and a dirty document through the close was not tried, because no key presses could be sent to the window with certainty. The owner checks both.

## P9.1-T16: Line numbers

- **Own gutter, not `lineNumbers()`.** CodeMirror's built-in gutter cannot be switched by a setting without rebuilding the state, and it numbers every block widget it finds, the frontmatter pill included. `src/editor/lineNumbers.ts` is a `gutter` of its own: it reads `editor.lineNumbers` per line, and a refresh effect (sent by `refreshLineNumbers()` when the file changes the setting) makes every open view draw its markers again, as `wordWrap.ts` does. The block widgets are numbered through the gutter's `widgetMarker`, skipping `FrontmatterWidget`.
- **Off takes no room.** The editor carries `cm-lineNumbersOn` while the setting is on; the theme gives `.cm-gutters` `display: none` without it.
- **Placement.** With the gutter on, the wrapped column drops its `margin-inline-start: auto` and the gutter takes it, so the gutter and the column sit as a pair in the middle of the pane, numbers against the text. Without word wrap the column already runs from the left edge, and the gutter sits at the left of the pane.
- **Frontmatter.** No extra work was needed to count its lines: numbers come from the source line of each row, so the first body line after five frontmatter lines is 6 whether the pill is drawn or not.
- **Palette only.** The command "Toggle Line Numbers" is in the View group with no default shortcut and no menu entry, as the plan said.
- **Open (ISC-616).** jsdom draws no layout. The owner checks the look, the centring, the caret and arrow keys, and scrolling a long file in `pnpm tauri dev`.

## P9.1-T17: Remember the window size, position and maximised state

- **Rust remembers the normal bounds.** A maximised window reports the whole screen, so `WindowMemory` keeps the last bounds seen while the window was not maximised, minimised or full screen (`window_state::current`, called on every `Moved` and `Resized` and by `window_geometry`). A maximised window is saved as those bounds plus `maximized: true`. The page does not track the normal size itself.
- **Inner size, outer position.** `set_size` takes the content size and `set_position` the outer position, so the saved value is the pair Tauri takes back. The window has no frame, so the two sizes are the same.
- **Where it is in the file.** `window` sits at the top of the snapshot, beside `workspace`, and is left out until the host has answered once. Old files have none and the version stays 1.
- **Reachable, not inside.** The guard keeps a window that is partly off a monitor while at least 100x50 px of it lie on one (enough to grab the title bar). Entirely off every monitor, or larger than the monitor it mostly lies on, it is centred on the first monitor (the primary), at the saved size reduced to fit. The work area is used, so it does not go under the taskbar. A monitor smaller than the minimum cannot hold the window; it starts at that monitor's corner.
- **Placement order.** Position, size, position: moving a window to a monitor with another scale can resize it, and the last move puts it back.
- **Maximise before show.** `restore` maximises while the window is still hidden. Whether WebView2 keeps it hidden through that was not looked at; the owner watches the start for a blank frame.
- **Known limit.** Dragging a window to the top edge to maximise it moves the window first, so the normal bounds saved are where the drag ended, not where it began. Windows keeps its own record of that, which would need Win32 `GetWindowPlacement`; not done.
- **Open (not part of ISC-617/618).** The look in the real window: size, place, maximised, a second monitor, unplugged monitor. The owner checks it in `pnpm tauri dev`.

## P9.1-T18: Restore the sidebar as it was left

- **The marker already existed.** `expandedPlaces` is always written as an array, so "present" already means "saved", and an empty array means everything was collapsed. No new field was needed for the tree. `restoreWorkspace` opens all roots only when `places` is undefined, which is a first start, a missing or damaged session and a session from before places (those keep the bare `expanded` paths).
- **Existing sessions.** A file written by an earlier build already lists the roots that were open, so the new rule reads it correctly. A root that was collapsed in such a file used to be reopened; now it stays collapsed.
- **Gone folders.** `loadRestored` lists each restored folder, and one that cannot be listed (any error) is closed again with no toast. A root is never dropped: it keeps the reason under it, as before. A folder under two roots is two places, and the listing error removes every non-root place with that path.
- **References becomes Folders.** The References tab exists only while a result is on screen, and the result is not saved. Restoring that panel would draw the folders with no tab pressed. So the snapshot writes `references` as the folders, and `restoreSidebar` reads it as the folders. This is narrower than the wording of ISC-621 ("References").
- **Left out when default.** `sidebarVisible` is written only when false and `sidebarPanel` only for Search and Outline, like `sidebarWidth`, so existing snapshots and tests stay byte-identical.
- **Journal.** It watches the sidebar's visibility and panel along with its width.
- **Open (ISC-622).** The owner restarts `pnpm tauri dev` after collapsing roots, opening folders deep in others and hiding the sidebar.

## P9.1-T19: List markers are drawn as an en dash

- **Width.** The widget is a hidden hyphen that sets the width, with the en dash laid over it (`bullet.ts`). In a monospace font the two glyphs are equally wide. In a proportional body font the dash is wider than a hyphen and overhangs into the space after the marker; the text does not move, so continuation lines of a wrapped item still line up. This was not looked at on screen.
- **A new item type.** The scan returns `bullet` (like `checkbox`) instead of the `mark` for `-`, `*` and `+` when the selection is away. The raw marker with `cm-md-list-mark` is the same as before while it is touched, and ordered markers (`1.`, `2)`) never change.
- **Caret.** The bullet is added to the set the caret steps over (`hiddenFor`), like hidden syntax. Because a selection that touches the marker (edges included) shows the raw marker instead, the caret never sits inside a drawn dash; a walk with the arrow keys visits every position.
- **Click.** The widget ignores no events (`ignoreEvent` false), so a click on the dash puts the caret by the marker, which then shows raw.
- **Copy.** Copying reads the document, so it gives the Markdown text. CodeMirror answers a copy only for a focused editor, so the copy tests focus the view.
- **Open.** There is no manual claim for T19. The plan's "the owner finds the dash right in Dark, Light and Sepia" is the owner's look at the real window.

## P9.1-T20: Line height settings

- **Confirmed first.** CodeMirror's injected CSS has `line-height: 1.4` on `.cm-scroller`, so both defaults are 1.4 and the look is unchanged. The plan's guess held.
- **Heading values dropped.** H1 to H3 had 1.35, 1.4 and 1.45. They now inherit the body value, so a default heading is at most 0.05 off from before (as the plan said).
- **Code box label stays at 1.4.** It is an `::after` that is out of the flow of the lines, so its line height changes only its own box. Tying it to either setting would move its text relative to the box corner. A test pins it.
- **Gutter (new claim ISC-661).** The gutter inherited 1.4 from the scroller, so at a taller body line height each number would sit at the top of its taller cell. Its line height is now `body line height * body size` as a length, which gives the number the same line box as the body text whatever the number's own size is. T21 changes the number size and this keeps working.
- **One key per setting, a row for two.** The text size and code size rows are `pair` rows: the second key has its own spec marked `drawnIn` (so the `settings.json` template still has its note, and "every key has a row" still holds) and no row of its own on screen. Search looks into the row that holds a key, so "lineHeight" and "line height" both find it. Each field has its own caption, reset and error; the row's label shows the changed dot while either field differs, with no reset of its own. Both keys are shown under the description.
- **Field width.** `grid-cols-[repeat(2,minmax(4.5rem,1fr))]` with `gap-2`: each field is about half of the 16rem column, and 4.5rem holds two digits with the padding.
- **Step check.** Steps are counted from 1 with a 1e-9 slack, since 1.45 is not exact in binary. All refusals use one sentence: "Use a number from 1 to 3 in steps of 0.05."
- **Rust.** No change: it holds no `fonts` keys.
- **Widget height estimates stay fixed.** `ROW_HEIGHT` (39 since ISC-804), `TABLE_PADDING`, `PILL_HEIGHT` and the image estimates in `blocks/widgets.ts` do not read the font size, the font or now the line height; they are the rough first guess the code already calls one, and CodeMirror measures the real height after the first draw. `refreshDocumentFonts` makes every view measure again on a change, so a live line-height change is corrected there. Scaling only the line-height part would make the estimate follow one input of three. The scroll jump on a long file after a live change was not checked.
- **Probe first.** None of the planned probe files held a line-height test before this task, so the tests were written first: 29 fail on the old sources (12 in `lineHeight.test.ts`, 4 in `settingsFile.test.ts`, 13 in `settingsView.test.ts`). Five more guard what must not change and pass on both (lists, quotes and tables carry no line height of their own; the code box does not read the body property; inline code has no line height; the label stays at 1.4; the heading sizes row is as it was).
- **Open (ISC-629).** The owner looks at the line heights in the real window in the three themes.

## P9.1-T21: Line-number look

- **Probe first.** The planned probes did not exist (the tokens were not there), so the tests were written first; 10 of them fail on the old sources. Three more guard what already held.
- **Colours.** Dark, Light and Sepia have a strip a little darker than the page (contrast against the page 1.05 to 1.12, held between 1.03 and 1.3 by a test) and numbers that read at 4.5:1 or more on it without being the body text. Sepia's numbers are the muted brown the theme already has.
- **0.8 times the code size.** The plan said "0.8 times the code size (`--doc-code-ratio`)". The ratio is code size over text size, so the size is `ratio * text size * 0.8` (11.2 px at 14 over 15). The old `0.85 * text size` was 12.75 px. A test pins that `create.ts` has one use of the ratio and that it is this one.
- **Strip only.** The background is on `.cm-gutters`, which holds the numbers, and nothing wider; with the centred column it sits against the column's left edge as before (T16).
- **Active number.** It keeps `--foreground` on a transparent background, so the strip shows through.
- **Open (ISC-633).** The owner's look in the real window.
- **Probe files.** The Test Strategy rows of ISC-630 and ISC-631 named `themeColors.test.ts` and `colorPairs.test.ts`, which hold none of the new checks (colorPairs scans class pairs in sources). The rows now name `tests/lib/themes.test.ts` and `tests/styles/themes.test.ts`, where the tests are. The claims are as they were.

## P9.1-T22: Line selections

- **Reproduced and measured first.** The cause in the plan is right: CodeMirror measures a whole-line highlight from the content box and insets it by the first line's padding (6 px, 2 px), so the 24 px of content padding was painted (highlight 622.6 to 1562.6 against text from 646.6 and a line box to 1540.6). The owner's 7 px and 50 px did not show as numbers here. The 50 px is the 22 px past the line box plus the ragged end of a wrapped paragraph (about 28 px), because a whole-line highlight runs to the end of the line by design. Nothing beyond the padding is involved, so no scope signal: the gutter, the scroller and the wrap width are not part of it.
- **Fix differs from the plan's preferred one.** The padding is not on `.cm-line`; the room beside the text moved from `.cm-content` to `.cm-scroller`, so the content box is the text column. Padding on the lines would have needed new horizontal room on the quote bar, the rule's border, the code panel (`inset: 0` of the line), the table and image block widgets and the frontmatter pill, which are children of the content and not lines, and a change to the image width code. The scroller keeps every line and widget where it was (the code panel and a table line measured 630 to 1530 before and after).
- **Gutter on.** The gutter has to stay at the pane's edge, so the scroller gives up its left room and the content takes it as a margin (`marginInlineStart`), in every mode. The gutter (595.4 to 616.6) and the text (646.6) measure the same as before.
- **`--doc-content-max` changed meaning.** The room is outside the content box now, so the variable is the column width (`900px`, or `none`), not `calc(width + 2 * 1.5rem)`. The closed claim ISC-443 (the fallback equals the defaults) holds; only the value its Test Strategy row names changed. `contentWidth.test.ts` and `contentPadding.test.ts` were updated for it.
- **Highlight inside a code box or quote.** CodeMirror reads the first line's padding only, so on a quote or a code box the highlight starts at the plain text edge, not at the box's own text. That was already so and is not changed here.
- **Open (ISC-635).** The owner's look in the real window, with Shift+Down and Ctrl+A.
- **Mouse presses in the room.** The room beside the text is outside the content element now, which is where CodeMirror handles presses. Checked in `pnpm dev`: a click left of a line's text puts the caret at that line's start and a drag from there selects whole lines, with line numbers off and on, so no handler was added. The end of a long line without word wrap still has the room in the scrollable width (26 px past the text).

## P9.1-T23: The sidebar cannot be narrower than its tabs

- **Measured first.** Folders 56.6, Search 50.8, Outline 54.4 px, strip padding 12 px each side, gap 12 px: 209.8 px of strip, 210.8 with the frame's border, so 211 after rounding up. With References (80.2 px) and its 20 px close button: 335. The plan's estimates (210 and 330) were close. At the old 192 px the end of OUTLINE stuck out 5.8 px, which is the bug.
- **Minimum is the strip, the fallback is 12rem.** `SIDEBAR_MIN` stays as the value before the frame has measured anything (a window with no sidebar, the unit tests of the pure clamp). Once measured, the minimum is what the strip needs, even if that is under 12rem at a small zoom. The Tailwind `min-w-48` on the frame is gone, replaced by an inline `min-width` of the same measured value, so there is one number.
- **Measured from the items.** The strip's width is read from its padding, the items' own widths, the gaps and the border, not from `scrollWidth`, which is no more than the strip when there is room. The tabs cannot shrink under their text, so their widths are natural. The measure runs on mount, when a font arrives, on a window resize (which is also when browser zoom changes), when `ResizeObserver` sees a tab change size, and after the References tab appears or goes.
- **A width already set below a new minimum is raised, and stays raised.** Opening References lifts a 250 px sidebar to 335; closing it leaves 335. The alternative, remembering the width the user chose and giving it back, is more state for a case that is not in the claims. The default width (no drag) has nothing to raise, since the page holds it up with the same `min-width`.
- **`windowWidth` is reactive now.** It was a snapshot taken at setup and fed the handle's `aria-valuemax` only; it follows the window as it is resized (the same listener as the measure). The clamp itself already read `window.innerWidth` at each use.
- **`aria-valuenow`.** At the default width the handle reported 240 while the page held the frame at the new minimum (335 with References), which is a value under its own `aria-valuemin`. It now reports the larger of the two. Advisor finding, applied.
- **ISC-545** (the error bubble fits a narrow sidebar) was checked at the old 191 px floor. It says the text fits in a narrow sidebar, which a wider floor keeps true; no change.
- **Hidden sidebar.** `AppShell` unmounts the frame with `v-if`, so no zero-width measure can happen while it is hidden; unmounting sets the minimum back to the fallback.
- **Dev page limit.** The References tab could not be made through the dev page (a dynamic import of the store gave a second module instance), so its elements were added to the strip by hand and a resize was fired. The reactive path (`referencesState` to the minimum) is covered by `sidebarFrame.test.ts`.
- **Open (ISC-638).** The owner's look in the real window, with and without References.

## P9.1-T24: Outline bold

- **The `layout.ts:46` diagnostic is the editor's, not the code's.** `tsc --noEmit -p .` and `vue-tsc --noEmit` (what `pnpm check` runs) both report nothing for `layout.ts` and for the other editor-only diagnostic, `treeRestore.test.ts:80`. They use TypeScript 6.0.3, which is the only TypeScript installed, with `strict`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`. The editor's service is another TypeScript version or an inferred project with other options; I did not find which. Line 46 is the signature of `rowStyle`, whose return type had `fontWeight?: string` and a conditional spread, the shape those options disagree on. `rowStyle` is rewritten here for the bold rule, so it now assigns `fontWeight` to a typed object and has no spread: a plain assignment with no spread for versions to disagree about, no `!` or cast. Whether the editor still flags the line is not verified: the LSP tool has no diagnostics call.
- **The rule is `boldLevels(headings)`,** a pure function in `layout.ts` that returns the set of bold levels: the lowest level used, plus the next level used when the lowest occurs exactly once. It counts headings of the lowest level, not rows on screen, so it does not depend on scrolling. `rowStyle(level, levels, bold)` takes the set; `OutlinePanel.vue` computes it next to `levels`.
- **The next level is the next one used.** One H2 with H4 and no H3 bolds H4 (the next level in the document), which follows the planned "the next level used". One step, never chained: one H1 with one H2 and H3 bolds H1 and H2 and not H3.
- **Old tests replaced.** "Top rank bold only when more than one level is present" and "bolds H2 when it is the top of H2 and H4" described the rule this task reverses. The sizes test of ISC-607 stays under its own name.
- **Not changed:** sizes, indent and the muted inks.

## P9.1-T25: Searchable font comboboxes

- **`fontdb` 0.24.0, pinned with `=`.** Approved by the owner. Licences (from `cargo metadata`): fontdb MIT, fontconfig-parser MIT, libc, log, memmap2 and roxmltree MIT or Apache-2.0, slotmap Zlib, tinyvec Zlib or Apache-2.0 or MIT. All are permissive and fit the project's MIT. Default features are kept (the fontconfig reader matters on Linux only). Five crates are new in `Cargo.lock`.
- **Where it sits.** `Platform::font_families` has an Unsupported default, as the plan said. The three OS implementations all call one shared helper (`platform/fonts.rs`), because `fontdb` reads the system font folders on Windows, macOS and Linux alike; a future platform with no such folders keeps the default and the page shows no list. The command is `list_font_families`, run with `spawn_blocking` like the other slow reads.
- **One family name per face.** A face carries its family in several languages (the English one first where the font has it). Only the first is listed, or a font named in six languages would appear six times. Names that differ only in case are one entry.
- **Cost, measured.** The four Rust tests, including one load of all this machine's fonts, took 0.99 s. That is why nothing asks at startup: the page reads the list on the first open of a font field and keeps it (`fontList.ts`). A failed read answers an empty list and is not kept. `pnpm perf` was not run, since nothing on the startup path changed.
- **The field stays a text field (differs from the plan).** The plan had a trigger button and a search box in a popup, like "Add a language". That would take the typed value away from the field, and ISC-393 (closed: the sample follows what is typed before it is accepted) and the "a typed name or a stack is the value" rule both depend on the typed text being the draft. So the picker is the same text input with a list under it (`FontPicker.vue`): every family when it opens, narrowed by what is typed, Built-in first (it clears the field), each option in its own family, at most 60 drawn with a count of the rest, arrow keys and Enter, Escape reverts. The existing accept-on-Enter and accept-on-leaving still do the saving. The list is a plain listbox of ours and not the shadcn Combobox, whose search box is separate from its trigger.
- **No fixture-folder test.** There is no font file in the repo, so the row's "fixture font folder" is covered by the pure functions (`unique_sorted`, `families_of` on an empty database) and by a test of this machine's fonts, which checks sorted, unique, named, and not empty on Windows and macOS (a Linux build machine may have none).
- **Mock.** The browser mock answers a fixed list (`MOCK_FONT_FAMILIES`), so the pickers work under `pnpm dev`.
- **Checked.** No permission entry is needed: `build.rs` has no app manifest and the capability file lists core permissions only. `fontdb` reads the per-user font folders on Windows (Local and Roaming `Microsoft\Windows\Fonts`). ISC-643 already held with the old text field, so its tests are guards. The task was built before its tests; fail-first evidence is the three test files run against the old sources, all failing.
- **Found by a test.** ArrowUp with nothing selected landed one short of the last option; fixed.
- **Not looked at.** The real window. Port 1420 and the single-instance app are the owner's, and there is no separate rig in `scripts/`, so `pnpm tauri dev` was not started.
- **Open (ISC-644).** The owner's pick in the real window.

## P9.1-T26: Hide names in the tree

- **Page-only setting.** `workspace.hiddenNames` has its own entry in the settings chain (type, default, value rule, row) and is not in `AppliedSettings`: Rust is never told. A test pins that a change sends nothing to the host.
- **Filter at the rows, not at the listing (differs from the plan).** The plan filtered in `loadFolder` and refiltered when the setting changed. Instead `flatten` skips hidden children when the rows are built, from a computed lower-case set. The listings stay whole, so the setting changes the tree at once with no new `listDir`, there is nothing to refilter, and whatever else reads the listings (and T27's repository discovery) still sees `.git`. A root is never filtered because only children go through the check.
- **Value rule.** Blanks and repeats are dropped without a word, as ISC-645 says (the excluded-folders rule refuses a blank). A path, `.`, `..`, a non-string and a list over 200 names are refused. The folder-name check took a noun so the messages read "name" here and "folder name" there; the excluded-folders messages are as they were.
- **One chips editor for both lists.** `SettingsView.vue` keeps a draft per list, and `addName`, `removeName` and `sortedNames` take the key. The markers changed from `data-excluded-*` to `data-name-*` (the old ones would match both rows); three existing tests were scoped to their row.
- **ISC-647's probe was vacuous.** `pnpm test:rust list_dir` matches no test name. It now runs `pnpm test:rust workspace::tree`, and a Rust test pins that every hidden-by-name entry is still listed. The page-side half of ISC-647 can only pass on the old code, so its tests are guards.
- **Advisor review, accepted.** (1) A selected row that becomes hidden stayed selected, so Delete and F2 would have acted on a row nobody sees. Collapsing a folder already leaves a selection under it, but a hidden row cannot be seen or reached at all, so `store.ts` now drops the hidden rows from the selection when the setting changes. (2) `revealPath` on a file inside a hidden folder opened the folders, selected an undrawn row and asked for a scroll that finds nothing; and Rename from a tab opened a name box on that row. `revealPath` now returns early for a hidden path (`isHiddenByName`, which counts only what is below the root), and the tab menu's Rename and Reveal show one warning, `HIDDEN_BY_NAME`, that points at the setting. Quick Open and the index are not changed: they still list the file, and opening it still works; only the tree has no row for it. (3) The test that a root is never hidden now proves the second root is open.
- **Not done.** The tab menu's Reveal item is still enabled for such a file (it explains instead of being disabled), and a tree that follows the active file, if one is added later, will need the same check.
- **Demo fixture.** The browser mock's demo folder got `.git`, `.idea`, `Thumbs.db`, `.gitignore` and `.github` entries so `pnpm dev` shows the feature. No test counted the old demo files.
- **Not looked at.** The real window (port 1420 is the owner's session). A name list far longer than the default.
- **Open (ISC-648).** The owner opens a root with `.git`, `.idea`, `.vscode`, `.gitignore` and `.github` and adds a name.

## P9.1-T27: Git status backend

- **Git is a program, not a crate.** `git --no-optional-locks -c core.fsmonitor=false -C <repo> status --porcelain=v2 -z --ignored=matching`; no new dependency. `--no-optional-locks` is a global option, so it sits before `status`; a test pins the order.
- **`core.fsmonitor` forced off (advisor, accepted; not in the plan).** A repository's `.git/config` can name a program for `core.fsmonitor`, and `status` runs it, so opening a downloaded folder would start it with no click. `-c` beats the repository's config. A test sets one on a real repository (after a control run of plain git, which proves this git does run it) and checks the marker is not written; with the argument removed it fails. Not closable by one option: the clean and process filters a repository can name run for a file whose stat data is stale. That is written in the architecture doc's Git section; `git.enabled` off closes it.
- **A `git.path` that names no file falls through** to the PATH and the standard folders. The plan said "when set"; a stale setting costing all the colours while git is installed seemed worse than a quiet fallback.
- **Statuses.** A deletion has no row to colour, so it is modified (it colours the folders above); a type change is modified; an intent-to-add file and a copy are added. Every `u` record is conflicted. An untracked or ignored folder is one entry with `folder` set.
- **The answer** is `{repos, entries}` with each entry's repository as an index; paths use `/` and never the \\?\ prefix. An outer repository's entry that lies at or inside an inner repository is dropped (the innermost decides), but its entry for a folder that merely contains the inner repository stays, since it describes the rest of that folder; T28 must use an entry only for paths whose innermost repository is its `repo`. A repository above the root reports only what is under the root, plus a whole folder that holds the root.
- **Discovery limits.** Depth 3, at most 5000 folders looked at, links not followed, the built-in excluded names skipped, listed folders reach one level further. These are constants in `discover.rs`.
- **One spelling of `git.path`** on both sides, with `tests/data/git-paths.json` read by the page tests and the Rust tests. The values go to Rust inside `settings_apply` (`Applied.git_enabled`, `git_path`); `Runtime::set_git` stores them.
- **No page-side call yet.** `git_status` is registered but `host.ts` has no method for it: T28 adds it with the colours, so nothing in the page would be dead code now. The Rust items are used by the command.
- **Probes.** `pnpm test:rust git::locate` and the four others matched 0 tests before the module existed (vacuous, like ISC-647's); they now match 5, 8, 9, 10 and 9.
- **Platform.** `hide_console` and `standard_git_paths` are trait methods with do-nothing and empty defaults; Windows sets `CREATE_NO_WINDOW` and lists the Git for Windows folders; macOS and Linux list their usual folders (compiled only). `write_fake_program` (test-only) writes a `.cmd` or `sh` stand-in for git.
- **Advisor review, accepted.** (1) The fsmonitor guard above. (2) The Windows console-window test would pass with or without the flag when the run has no console (the control showed handle 0), so it now skips with a visible note in that case and is not cited; ISC-652's console part rests on the flag value and the `hide_console` call. (3) `a_root_in_no_repository_answers_with_nothing_and_runs_nothing` used an empty-output callback, so it could not tell "no repository found" from "found, said nothing"; it now returns a real record and asserts nothing under the root was found. (4) Probe and fail-first record as above; `architecture.md` got the layout line, the settings keys, a Git status section and the two trait methods.
- **Not done.** No page call, no refresh, no colours (T28). Nothing watches `.git/`. The timeout of 20 s and the four-run cap are not tuned against a big repository.
- **Not looked at.** A real window (port 1420 is the owner's); a console window being absent; macOS and Linux runs; one `pnpm test:rust` run that hung once and was not reproduced in nine more.

## P9.1-T28: Git colours in the tree

- **Two new files, not more code in the tree store.** `features/tree/gitModel.ts` is pure (a report becomes an index; a row is a few lookups, nothing is recomputed per row), `features/tree/gitStore.ts` holds the triggers and the per-root state, and `platform/git.ts` holds the report types and `parseGitReport`. The page asks `git_status(root, folders)` once per open root, with the folders open under it.
- **Colour rules.** Untracked red, added green, modified and renamed blue, a conflict orange, ignored muted (the first version had untracked and added green and a conflict in the destructive colour; the owner changed it on 2026-11-22, see the last bullet). Everything inside an untracked or ignored folder takes the folder's status, including a folder entry above the root (a root inside an outer repository's ignored folder is muted). Every status but ignored makes the folders above it blue (untracked and added count too: the plan only said "a change"; a test pins it); a folder with a status of its own keeps it. **Root rows are never blue** for what is below them, only coloured by a status of their own or an inherited one. An entry counts for a path only when its repository is the path's innermost one, so the outer repository's untracked `projects/` colours `projects` and not what is in the inner repository (the T27 contract; tested).
- **Triggers.** A watch on the workspace roots (open, restore, add, remove), the window focus, a save or save as, a create, rename, move, delete and copy-in through the tree, a tree-watcher event, and `git.enabled` or `git.path` changing. Bursts become one question after `GIT_DEBOUNCE_MS` (250). **Opening a folder is not a trigger** (as in the plan), so a repository deeper than three levels is found at the next trigger; the open folders are sent with each question, so it is found then.
- **Stale answers.** Each root has a question counter; an answer older than the newest question, or for a root that is no longer open, is dropped. Removing a root drops its report at once; `resetTree` clears the reports, the counters and the timer.
- **Git off.** The host is not called and the colours are cleared when the debounce runs (not at the instant of the switch). The page waits for the settings to reach Rust first (`settledRuntime`), so turning git on is never answered with the old `git.enabled`. A rejected call and a report that does not parse are the same as git saying nothing: no colour, no toast.
- **Three hooks.** The host allows one tree listener, so `onTreeChanged` and `onTreeReset` live in the tree store; `documents/store` cannot import the tree, so `onDocumentSaved` lives there (called after `saveFile` and `saveAs` succeed). The mock host never says a folder changed in the trigger tests, or its events would ask after every file and hide a missing trigger.
- **Mock.** `gitStatus` answers what a test gives it, empty while the settings last given have git off (as Rust does), logs its calls (`gitCalls`), and refuses a root that is not open. The browser mock has a made-up report for `/demo`, so the colours show under `pnpm dev`.
- **Tokens.** `git-added`, `git-modified`, `git-ignored` in the five places (three theme files, `tokens.css`, `themeTokens.ts` sidebar group, `themeTokenUsage.ts`) and contrast pairs against the sidebar and its selected row. Two `destructive` pairs on the sidebar and the selected row go beyond the plan (a conflict uses that colour). Light and Sepia values moved after the visual check: first guesses were too close to the body text; chroma is capped by the sRGB gamut at the lightness the 4.5:1 pairs need, so hue 140 (not 150) gives green the most room. Light: added `oklch(0.47 0.15 140)`, modified `oklch(0.52 0.15 255)`, ignored `oklch(0.58 0.012 262)`. Sepia: added `oklch(0.46 0.15 140)`, modified `oklch(0.5 0.14 255)`, ignored `#8a7760`. Dark: `oklch(0.8 0.15 150)`, `oklch(0.78 0.11 235)`, `oklch(0.62 0.02 262)`. **Green is still the weakest of the three in Light and Sepia.**
- **Vacuous probes.** `treeGit.test.ts` did not exist, so ISC-656 to ISC-659 were vacuous before; ISC-655's row named `colorPairs.test.ts`, which has no token checks (as in T21), and now names `tests/lib/themes.test.ts` and `tokenUse.test.ts` too.
- **Fail-first.** The tree file cannot load on the old sources, so 13 mutants of the new code are the evidence (see the Verification stub); five survived until the trigger tests ran on a silent host.
- **Not done.** No colour on tabs or the title; no staging section; `.git/` is not watched; a copy-in and a `git.path` change ask for the status but have no test of their own; the real `git_status` call is untested apart from Rust's shape test and the page's parser test.
- **Not looked at.** The real window (port 1420 is the owner's); a commit in a terminal and the switch back; the selected row in Dark; real repositories.
- **ISC-660 closed (2026-11-22).** The owner looked in the real window and found it right, first with the green-for-untracked colours, then, after the recolour below, with red and orange.
- **Recolour (2026-11-22, owner request).** After passing the real window the owner asked: untracked red, conflicts orange, the rest as it was. Untracked is a look of its own (`untracked`) with the token `git-untracked`; a conflict has `git-conflicted` and no longer borrows `destructive`, so the two `destructive` contrast pairs went and the two new tokens have 4.5:1 pairs on the sidebar and its selected row. Staged-added stays green (`git-added`). Dark: untracked `oklch(0.72 0.17 25)`, conflicted `oklch(0.8 0.15 65)`. Light: `oklch(0.5 0.19 27)`, `oklch(0.52 0.13 55)`. Sepia: `oklch(0.5 0.18 27)`, `oklch(0.5 0.12 60)`; the existing contrast and sRGB gamut tests pass with these. A folder that is untracked itself, and what is in it, is red. Folders above any change stay blue. In Light and Sepia an orange dark enough for 4.5:1 is brownish, so red and orange are closer there than in Dark. The owner then saw the new colours in the real window and found them right, so ISC-660 is closed.

## Follow-ups of 2026-11-22

- **F1: no Open settings.json in the hamburger menu (P8-T1c).** The owner asked for it. One line goes from `MENU_LAYOUT` in `src/shell/menuEntries.ts`. The command (`tools.openSettingsFile`), its palette row, the Settings error banner button and the Advanced page button stay, because the Settings screen and the palette use them. ISC-347 is reworded and closed again; the phase 8 plan and the architecture doc say the same now. Not looked at: the real window menu.
- **F3: content width default 1024 (Phase 8).** `editor.contentMaxWidth` defaults to 1024 (was 900) in `settings.ts`; the Settings row text, the width tests and the `selectionEdge` fallback literal follow. 1024 px is about 114 to 124 characters of the built-in monospace body font at 15 px (Consolas 0.55 em, Courier New 0.6 em), so the row says about 120. Only the default changes: a user who has 900 (or anything) in `settings.json` keeps it, and a value equal to the new default is removed from the file as before. The older 900 figures in earlier decisions and Verification lines are history and stay.
- **F2: black box behind some file icons (P9.1-T8).** The Material icons `diff`, `document`, `log`, `readme` and `settings` begin with an unfilled `M0 0h24v24H0z` path. It is invisible on a dark sidebar and a black square on Light and Sepia, which is the owner's "dark background" on `.txt` and README (also `.log`, `.ini`, `.cfg`, `.conf`, `.editorconfig`, `.diff` and `.patch`). Nothing in the app overrides the icons. The box is removed in the sprite and in the packing script (a bare box path only, not any path with a fill). ISC-578 said the icons were readable in the three themes and was wrong; it is closed again on the Light screenshot, and ISC-662 pins the cause (no unfilled path that covers its view box). ISC-579 stays open until the owner looks again.
- **F8: list marker gap in proportional fonts (P9.1-T19).** The owner said the dash sits too close to the first character in a non-monospace font. The T19 decision had recorded the cause as not looked at: the width span held a hyphen and the dash was laid over it, so a dash wider than a hyphen overhung the space after it. The width span now holds the en dash itself, so the dash fills its box and the gap to the text is a full space. In monospace the hyphen, the dash and the space are one cell each and nothing moves. The owner asked for the gap "a bit" larger, and this restores the full space and no more; if it still looks tight in a proportional font, add a margin after the box (a decision for ISC-671). The pinned test in `listMarker.test.ts` now expects the en dash in the width span.
- **F7: gutter on the page background, 0.9, 10px each side (P9.1-T21).** The owner asked for the gutter background to be the tab content background (or transparent), the numbers at 0.9 and the same room on both sides, double the old one. `--gutter` is now `var(--background)` in Dark, Light and Sepia instead of a separate colour, so the token stays (a custom theme can tint the strip) and a custom theme that changes its background changes the strip with it; the sentence in the colour editor says so. The numbers are 0.9 of the code size (12.6px at the defaults, was 11.2px). CodeMirror's own padding on a number is 5px left and 3px right; both are 10px now through a rule on `.cm-lineNumbers .cm-gutterElement` (more specific than CodeMirror's). The T21 test that wanted the strip to show against the page (contrast between 1.03 and 1.3) is replaced by one that wants them equal; ISC-632 is reworded, ISC-633 stays open for the owner, and ISC-669 pins the padding. The gutter is now 12 px wider, which the column offset takes as it did before (the gutter takes the free space on its left).
- **F6: the font list opens on the selected font (P9.1-T25).** The pickers are our own listbox (`FontPicker.vue`), not the shadcn Combobox, so there was no built-in scroll-to-selected. Two things: the list drew at most 60 options, so a family later in the alphabet was not in the DOM at all; and nothing scrolled. Now, while the list is only opened (no typing yet), it draws up to 20 options past the family that is the field's value when that comes later than the 60th (a few hundred rows at most, each in its own family), and `reveal()` sets the list's `scrollTop` so that option sits in the middle (clamped at 0). It runs when the list opens and when the font list arrives after the field opened (the first open asks the host for the list). It sets `scrollTop` on the list and does not call `scrollIntoView`, which would also scroll the Settings page behind it. Typing narrows the list and the user is steering then, so it is left alone. A saved stack (`Inter, sans-serif`) matches no option, so it is not revealed; an empty value reveals Built-in at the top. A mutation check was not needed beyond the three failing tests.
- **F4: Browse beside the Git program field (P9.1-T27).** New host method `pickExecutable()` (null on cancel) with Tauri command `pick_executable` beside `pick_files`, on `rfd` like it (`tauri-plugin-dialog` stays out). Unlike `pick_files` it does NOT call `grant_file`: the path is only text for a setting, and `git.path` is checked on both sides before it is run, so the dialog adds no access. The filter is a platform trait method `program_extensions()` (`exe` on Windows, nothing elsewhere, where programs have no extension), plus All files. The row keeps its `text` control and gains `browse: true`; the picked path goes through `onType` then `accept`, i.e. the same `checkGitPath` as typing, so a bad pick shows the usual error and writes nothing. A dialog that fails to open shows an error on the row.
- **F5: the pane handle widens to a 4px band on hover and while dragging (P1-T4, P8-T6).** The element stays 1px (`w-px`) so the layout never moves; a `::before` pseudo-element 4px wide (4px high in a column split), in `--handle-active`, is laid over it and fades in with `hover`, `data-state=drag` and keyboard focus, so it is the same width as the sidebar edge. `hover:bg-handle-active` and `data-state=drag:bg-handle-active` stay on the line itself (ISC-502). The shadcn `focus-visible:ring-1` is turned off for this handle: a ring around a 1px element is a visible 3px outline, the likeliest reading of the second line; the band is the focus mark now. The suspicion that reka-ui's `data-state` outlives `:hover` could not be tested here (its source is not readable from the sandbox, and the automation's pointer does not set `:hover`), so both states drive the band and a state left behind would show as a band, not as a second line. The ARIA hit area (`after:min-w-1.5`) is unchanged.
- **T29: table styling (P9.1-T29).** Header cells take `0.55em 0.8em` against `0.3em 0.8em`, and `HEADER_EXTRA = 7` px (0.5em of a 0.95 table in a 15 px text) is added to the estimated height of a table; the body rows and the spacer of a progressive table still use `ROW_HEIGHT = 33`. The table is `border-collapse: separate; border-spacing: 0` so its corners can be rounded: each cell draws its right and bottom edge, the first row the top edge and the first column the left edge, which gives the same grid as before, and the four corner cells take `var(--radius)`. While a long table is drawn in two steps its last body row is the spacer, so the bottom corners are square until the rest arrives, a moment. The stripe is the setting `editor.stripedTables` (switch, on by default, Editor category) and the token `table-stripe`: faint tints of each page colour (Dark `oklch(0.235 0.012 262)`, Light `oklch(0.968 0.005 85)`, Sepia `#f8f0dc`), quieter than the header's `--muted`, with the text at 4.5 or more on them. The setting reaches the editor as `--doc-table-stripe` (`var(--table-stripe)` or `transparent`), set in the same pass and with the same change check as the font variables (`documentFontVariables` takes the editor settings as a second argument), so a toggle re-measures every view and needs no restart. A custom theme without the token takes the base theme's.
- **T30: colour square before hex inline code (P9.1-T30).** The test is on the text between the span's own `CodeMark` children, so a double-backtick fence reads the same; it must be the whole text and exactly `#` then 3, 4, 6 or 8 hex digits, any case, with no blanks (`hexColor`). The square is a point widget at the span's start with `side: -1`, so it is outside the code span and shows whether or not the selection touches it (the backticks appear and disappear next to it). It replaces nothing and is not in `hiddenFor`, so `atomicRanges` never treats it as a step: the arrow-key walk over a colour span is the same as over a span that is no colour (a test compares the two). `ignoreEvent` is false, as for the bullet, so a press on it puts the caret beside the text. The colour reaches the page as the custom property `--swatch` (and `data-color`) on a span, never as markup, and the stylesheet paints with it, so a value that passed the regex is the only thing that can get there. Alpha is drawn plainly over the page, as in an IDE, so `#f80c` shows dimmed. A table cell builds its code through `appendRuns`, which got the same square through `createSwatch`. Fenced code, indented code, links and spans with other text get nothing. No setting: the owner asked for it always on.
- **Owner review round 2: checkbox, Git field, stripe (P9.1-T19, P9.1-T27, P9.1-T29).** The task box is 1em (it was the browser default, about 0.87em; 1.1em was tried and was too big) with `vertical-align: -0.15em`: its middle is then 0.35em over the baseline, the middle of a capital letter or digit, where `vertical-align: middle` used the x-height and left the box low beside text that starts with capitals and digits. The Git program field is `text-align: right` and a small directive scrolls it to its end when it is mounted, updated or blurred and is not the focused element, so typing is never disturbed; a right-to-left field was rejected because it reorders the punctuation of a path. The stripe is raised to a contrast of 1.08 or more against the page (Dark `oklch(0.29 0.014 262)`, Light `oklch(0.95 0.006 85)`, Sepia `#f2e8cf`); that puts it at or past the header fill (`--muted`) in Dark and Light, so the test no longer holds it under the header, and the header is told apart by its bold text and its borders.
- **Owner review round 3: heading line numbers and selections (P9.1-T21, P8-T6 fourth follow-up).** The number of a heading line is moved down by `P*S*text + (S-1)*line height*text/2` (P the heading's top padding in em, S its scale, both from the variables the heading itself reads), so its middle meets the middle of the heading's first row; the gutter element of a heading line carries `cm-gutter-hN`, read from the syntax tree (an ATX heading on the line, also in a quote or a list, or a Setext line that is not the underline; none in the frontmatter) and re-read when the tree grows with no edit. A wrapped heading keeps its number on the first row. The selection: CodeMirror's `drawSelection` fills each selected line to the edge of the column, which is not how Obsidian draws it, so the editors of documents (the base and the follower) went back to the browser's own selection and caret, colored by `::selection` (`--selection`) and `caret-color` (`--caret`); the tokens are still read, so the theme editor's Selection and Caret keep working. This reverses the 2026-11-16 choice of `drawSelection` for documents (P8-T6 fourth follow-up); the theme preview keeps it (`drawnSelection`, passed by `PreviewEditor`) because that view is never focused and must show a selection and a caret. The cost: an unfocused editor's selection is the browser's grey one, and the line selections of P9.1-T22 (ISC-634) need no inset any more, so their rules stay but do nothing for a document.
- **T32: code background and neutral text colours (P9.1-T32).** One token, `syntax-code-background`, stays the background of inline code, table-cell code and code blocks; only its values moved, to a contrast of 1.08 to 1.25 against the page (the range the table stripe already uses). `syntax-code` and `syntax-heading` stay as tokens and now point at `var(--foreground)` in the three themes, so a user theme that set its own colour keeps it and the theme editor still lists them with their contrast pairs. Heading level 6 had its own muted colour (`syntax-marker`); that rule is gone, so all six levels read the heading token. The toast warning icon borrowed `syntax-heading`, which would have turned it neutral, so `styles/toasts.css` and the theme gallery's sample use `--warning` (already 4.5:1 on the page in every theme, `themeTokens.ts`). The gap numbers are the first values, picked from screenshots; the owner's review (ISC-697) may move them.
- **T33: code block label and copy button (P9.1-T33).** The button is a point widget at the start of the opening fence (`livePreview/codeCopy.ts`, side -1), `position: absolute`, so it takes no room and is no step for the caret (not in `hiddenFor`). It is drawn for every fenced block, also inside a list item or a quote, where there is no container: there the first line takes the class `cm-md-copy-host` (`position: relative`) so the button has something to sit in; such a block keeps its plain look and gets no background and no label. The editor knows no clipboard: the document hands in `{ write, notify }` through the `codeCopy` facet (option `copyText` of `Document`, from `host.writeClipboard`; failures go to the error toast), and a view without the facet draws no button, so the theme preview's sample editor has none. The block is found when the button is pressed (`view.posAtDOM`, then the syntax tree), never kept in the widget, so an edit above cannot leave it copying old text. What is copied is the text between the fences, lines joined with `\n` (the editor's own line break: the document's CRLF is kept beside the text, not in it, and `\n` pastes everywhere), without the final break. For a block in a list item or a quote the container's markup is taken off the front of each line, as far as the opening fence was indented (`>` and blanks only; list markers count as blanks). The hint is `data-hint="Copy code"`, drawn by `hoverHints.ts` in the shadcn tooltip's look: the editor is CodeMirror DOM outside Vue, so the shadcn component cannot wrap it, and no native `title` is used. The button is not reachable by Tab (the editor owns the caret and the keys); it has `role="button"` and `aria-label` for a screen reader. Check mark: 1.5 s, then the copy icon again.
- **T34: indexing bar in the primary colour (P9.1-T34).** Only the filled part changed (`StatusBar.vue`, `bg-primary`); the track keeps its faint tint of the status bar text colour and the label keeps the status bar text colour. The 3:1 pair `primary` on `statusbar` joined `CONTRAST_PAIRS` (a graphic needs 3, not the 4.5 of text); it already held in all three themes, so no theme value moved. The theme preview's miniature status bar (`MiniApp.vue`) draws no index bar, so nothing changed there.
- **T35: Open All (P9.1-T35).** `selectedFiles` (tree store) is the selected file rows in the order the tree draws them, each path once, so a selection picked bottom-up still opens top-down and a file selected under two roots opens once; folders and roots are skipped, not expanded. `openAllSelected` opens them one after another through `openInActivePane` (the same path as a click), queued behind `opening` like `activateRow`, then opens the first successfully opened file again, which for an open file only gives its tab the focus: the first file ends active, and no tab is made twice. A file that fails is reported (`Could not open …`) and the loop goes on. As in a click, the tree keeps keyboard focus (`holdingEditorFocus`); Enter (`focusEditor`) puts the caret in the active file. The menu item shows for two or more files (not for a file plus a folder, which has one file) and carries `Enter` as its shortcut, which `onKeydown` handles: `canOpenAll` first, then the old Enter. A file already open in another pane keeps the behaviour `openInActivePane` has today (it shows that tab); Open All does not move tabs between panes. No palette command: it needs a selection.
- **T36: border and padding on code (P9.1-T36).** A token of its own, `syntax-code-border`, so a theme can set the outline apart from the generic `--border` (which is too faint on the dark code background). It is lighter than the background in Dark and darker in Light and Sepia, held to a contrast of 1.15 to 1.6 by the theme test. Inline code gets `border: 1px solid` and `padding: 2px 3px` (3px at the sides is the lower end of the owner's "3-4px"; try 4px if it looks tight), with `box-decoration-break: clone` so a span that wraps keeps its border on both pieces. The selected part hides the border (`border-color: transparent`) and keeps the padding, so the text does not shift when the selection starts. Code blocks take the same token by overriding `--box-border` on `.cm-md-box-code`; other containers (quote, list) keep `--border`. The font size is unchanged: the computed size of inline code and its line is the same 15px. The code family (Cascadia) has a taller x-height than the generic monospace of the body, so it looks larger; an inline-code scale is a separate choice for the owner.
- **T37: inline code padding and table cell padding (P9.1-T37).** Owner, after seeing T36: inline code padding is `1px 2px` (was `2px 3px`), in text and in table cells. A body cell of a table has `0.4em` above and below (was `0.3em`) so a code span, which now has a border and padding of its own, stays clear of the row lines; the header cell keeps `0.55em` and is not changed. The padding is on every body cell, not only on cells that hold code, so the rows keep one height. Measured in `pnpm dev`: body row 32.3px, header 37.6px, so `ROW_HEIGHT` stays 33 and `HEADER_EXTRA` is 5 (was 7).

- **T37 amended: no vertical padding on inline code (P9.1-T37).** Owner, the same day: remove the 1px above and below, so inline code padding is `0 2px`. The 1px border stays and still adds height; the table cell padding of 0.4em is unchanged.

- **T38: font presets and balanced inline code (P9.1-T38).** Four presets live under `fonts.preset` (`src/lib/fontPresets.ts`): `system` (default: restored non-bundled `monospace` headings & body, `var(--font-mono)` code, inline code scale `0.82` to match Windows Courier New ~0.423 x-height against Cascadia Code/Consolas ~0.49–0.53), plus three locally bundled Google Font pairings via `@fontsource*` (`src/styles/fonts.css`, all OFL-1.1, notices in `public/fonts-LICENSE.txt`, zero network): `editorial` (`Montserrat`, `Lora`, `JetBrains Mono`, `0.9` — replaced Crimson Text per owner feedback that it looked too small and thin), `modern` (`Raleway`, `Open Sans`, `Fira Code`, `0.9`), and `journal` (`Oswald`, `Merriweather`, `IBM Plex Mono`, `0.9`). Variable Fontsource packages register `<Name> Variable`; `expandBundledFamily` maps display names so selecting or typing `"Montserrat"` or `"JetBrains Mono"` resolves to the bundled face cross-platform. `SettingRow.vue` gains `stacked?: boolean` so the four live specimen cards (`FontPresetCards.vue`, 2×2 `@[30rem]:grid-cols-2`) span full width while preserving row search, modified dot, reset and error handling. Clicking a card atomically sets `fonts.preset` and clears `fonts.heading`/`body`/`code` overrides (respecting unsaved `settings.json` edits through `PendingSettingChange.clearFontOverrides`); when overrides are active, the base preset card shows `Customized`. Default `fonts.size` is `16` and `fonts.lineHeight` is `1.5`. Plain-source files (`parser: false`) and Markdown Raw Mode (`previewMode` off) apply `.cm-source-mode` so JSON, source code and raw Markdown stay monospace at `codeSize`/`codeLineHeight` (with matching gutter line height). Programming ligatures remain enabled.
- **T39: per-preset typography sizes & Comfort/Compact density (P9.1-T39).** Each preset defines default `size`, `lineHeight`, `codeSize`, `codeLineHeight` and `headingScale` (`system`: `16 / 1.5` & `14 / 1.5`; `editorial`: `18 / 1.6` & `14 / 1.5`; `modern`: `17 / 1.6` & `14 / 1.5`; `journal`: `18 / 1.6` & `14 / 1.5`). The five metric settings (`fonts.size`, `lineHeight`, `codeSize`, `codeLineHeight`, `headingScale`) default to `null` (inherit active preset), preserving existing explicit numeric/array values in `settings.json` as overrides; writing a value equal to the active preset's default normalizes to `null`, and clicking a preset clears all 8 override keys atomically. New `fonts.density` (`"comfort"` default | `"compact"`) scales effective text & code sizes by `×0.86` (rounded whole px, min `10px`) and lowers both line heights by `0.1` (0.05 steps, min `1.15`) live on top of preset or overridden values. Inputs always show base Comfort values, an effective readout appears beside the toggle under Compact, and preset card footers show effective text size / line height. `ChoiceGroup.vue` promoted from `features/themes/` to `src/components/ChoiceGroup.vue`.
- **T40: custom user font presets (P9.1-T40).** Extracted `JsonFolderStore` (`src-tauri/src/settings/folder_store.rs`) shared by `ThemeStore` (`themes/`) and `FontPresetStore` (`font-presets/`): plain validated stems, 256 KB / 200-file caps, plain files only (skip symlinks/dirs), atomic writes, Recycle Bin delete via `trash`, live `notify` watcher, and open folder. Custom presets load at startup in `App.vue` (`src/features/fontPresets/store.ts`) and hook into Vue-free `src/editor/documentFonts.ts` via `setFontPresetResolver`. Pure `src/lib/fontPresetFile.ts` parses JSONC (`name`, `heading`, `body`, `code`, `size`, `lineHeight`, `codeSize`, `codeLineHeight`, `headingScale`, optional `inlineCodeScale`), enforces unique display names (1–60 printable chars, no built-in collisions), and derives safe stems. `FontPresetCards.vue` renders a filter box, contextual `Update preset` / `Save as new` / `New preset` buttons, inline creation form, capped scrollable 2-col grid (`max-h-[27.5rem]`), `Built-in` badges, card ellipsis (`⋯`) menus (using `<div role="radio">` so menu triggers & inline rename inputs are never nested inside `<button>`), and Recycle Bin AlertDialog confirmation. Settings → Advanced adds an `Open font presets folder` row aligned with `Open themes folder`.
- **T41: preset & search polish (P9.1-T41).** Hid `input[type='search']::-webkit-search-cancel-button` globally in `src/styles/tokens.css` and added matching thin Lucide `X` clear buttons to `Search settings` and `Search shortcuts` in `SettingsView.vue`. Converted `noticesHeld` in `src/features/fontPresets/store.ts` to `shallowRef(0)` so `fontPresetProblem` returns `null` during `holdFontPresetNotices`, eliminating the split-second missing-preset error flash when renaming an active preset. `FontPresetCards.vue` now adjusts `grid.scrollTop` directly on mount (avoiding `scrollIntoView()` so the outer Settings panel does not jump), hides the preset grid scrollbar thumb via `[data-font-preset-cards]:not([data-scrolling='true'])::-webkit-scrollbar-thumb` except for 800ms during user scrolling, and adds `@[46rem]:grid-cols-3` when `allFontPresets.length >= 6`.

## P9.1-T42 to T53: planning (2026-11-27)

The owner's list of 2026-11-26, settled by grilling. No code yet. The owner keeps the feature-sized items (T47, T50 to T52) in this phase, although the plan's rule would move a grown fix to a phase of its own.

| Question | Owner's answer |
|---|---|
| Code blocks in lists (reverses ISC-185's "top-level only") | Lists only; quotes stay plain |
| Sticky headings follow | The scroll position |
| Delete | Recycle Bin kept, plus a permanent `Shift+Delete` |
| Status bar | `Ln, Col` always; branch at the left |
| Monochrome | Gray, with error red and faint signal tints |
| Red link in the cashflow report | Really broken; add `path:line` support |
| Progress dialog | Deletes only, shown after 2 seconds, Cancel keeps what was deleted |
| Extra status items | Selection count, line ending and encoding, word count, language |
| Go to line | `Mod+G` box with live preview |
| Sticky headings setup | On by default, all levels |
| List spacing | One line in total; nothing extra before a blank line |
| Checkbox | Drawn in all themes, new token |
| Permanent delete entry points | Key and menu, always confirmed |
| Branch scope | Any focused file in a repository |
| Status layout | Display only, `Ln, Col` opens Go to line |
| Monochrome file icons | Gray |

## P9.1-T42: themed checkbox

- **Done as planned.** The input stays; `appearance: none`, a 1px `muted-foreground` outline (a graphic, so a 3:1 pair on the new token), `checkbox-background` inside, and on `:checked` a `primary` fill with a tick in `primary-foreground` drawn by `::after`. Chromium draws pseudo-elements on an input with no native look, which is what WebView2 is.
- **Token values.** Dark `oklch(0.27 0.014 262)` (the card), Light `oklch(0.995 0.003 85)`, Sepia `#f7edd5`. A user theme without the token takes its base theme's.
- **Baseline failure, not touched.** `tableStyle.test.ts` (ISC-714) already failed before this task: commit 901578c moved the body cell padding to 0.5em, while the claim, the decision and the test say 0.4em. The owner has to say which side is wrong.
- **Not looked at.** The real window (port 1420 is the owner's).

## P9.1-T43: list indentation and spacing

- **What is doubled.** The blanks before an item's marker. Every line of the item (continuation lines, tables, code) gets the same second copy, so the item's content stays under its text. A top-level item has nothing to double, so its continuation lines and tables keep their source place. This is the reading of ISC-744 that keeps "text, tables and code move together".
- **How.** A hidden copy of those blanks as a point widget before the line (`indent.ts`), not padding in `ch`: it is as wide as the source in every font, tabs included. Wrapped rows start at the margin, as they did before.
- **Quotes.** A list inside a quote is shifted too, after the quote marks. Tables there stay Markdown, as before.
- **Lazy lines** (unindented text that continues an item's paragraph) move with the item, since the parser says they are its text.
- **Gap.** One body line (`--doc-line-height` times `--doc-size`) as padding. In a table that ends a list it replaces the table's own 0.45em below, so the total is one line; `LIST_GAP_EXTRA` (17 px) is what the estimated height adds. Two lists of different kinds written one under the other get the gap between them.
- **Checked** in `pnpm dev` on port 5199: nested bullet, ordered and task lists with tables and a fence; ArrowDown and ArrowUp reached all 29 lines. Not looked at: the real window.

## P9.1-T44: code blocks inside lists

- **Container position.** The panel starts as many body-font spaces in as the item's text is typed (the added shift of T43 included). Code lines are in the code font, so no CSS unit of theirs gives that width: `listSpace.ts` measures a hidden run of body spaces into `--md-space`, again whenever that run changes size (a `ResizeObserver`), with a fallback of 0.55 of the text size.
- **Typed indentation stays text.** It is not hidden: a hanging indent (`text-indent`) pulls it back out of the line, so editing and the arrow keys are as before and a wrapped row starts at the code's own edge.
- **Marker line.** The marker is wrapped in an outer decoration (`EditorView.outerDecorations`, inclusive at its start, or the bullet widget stays outside it) in the body font, as wide as the room up to the code.
- **Proportional fonts.** A marker and its space are wider than two typed spaces, so the panel's left edge sits a little left of the item's text, as the tables of T11 do, and close to the dash on a marker line.
- **Copy.** The text strips the list indentation by columns, so a tab-indented list copies right too (it did not before).
- **ISC-185 reworded** (fences in list items get the container; the `codeBlock.test.ts` check now covers quotes only).
- **Checked** in `pnpm dev` on port 5199: bullet, ordered, nested, marker-line, wrapped and quoted fences, a monospace and a proportional body font, ArrowDown and ArrowUp over every line. Not looked at: the real window and the owner's research document.

## P9.1-T45: Go to line

- **Command** `navigate.goToLine`, "Go to Line...", `Mod+G`, in the Tabs & Navigation group and after Search in Folders in the menu. The editor's keymap had no binding for the key. It is off for image and Settings tabs.
- **Box.** A `line` mode of the picker, with no list. The command palette lists the command, so its id is not in `PALETTE_COMMAND_IDS`; the new `PICKER_KEY_IDS` lets its key close the box.
- **Taking it back.** Escape, the key again, a click outside and a switch to another picker all restore the caret and the scroll position. Text that is not a number moves nothing, so the view stays on the last good target while it is on screen.
- **Added to the plan:** the target line is marked in the search match color, because no caret shows while the box has focus. The mark goes away when the caret moves.
- **Columns** count characters from 1, so an emoji is one column.
- **Checked** in `pnpm dev` on port 5199: preview, centring, Escape, the key again, Enter, and the palette entry. Not looked at: the real window.

## P9.1-T46: links with a line

- **Opens in a tab.** A default app cannot be told a line, so a text file named with a line is read in mdmate, with no question. Nothing in it can run, and the grant is the one a Markdown link gets. Binary files (`fs/kind.rs` list) still ask and go to their app, with the line dropped. **For the owner to veto:** this means Ctrl+click on `../x.env:1` shows that file in a tab. ISC-78 is reworded to match.
- **Still refused.** File types that run code (`.js`, `.sh`, `.cmd`, `.ps1` and the rest of the guard's list) stay refused with or without a line. A line link into a JavaScript file therefore stays unfollowable; `.ts` and `.py` are not on the list. Relaxing that is a separate decision.
- **Colon form.** The path before the digits needs a dot or a slash, so `Makefile:12` is still refused and `./Makefile:12` works. At most two numbers; a third is refused.
- **Fragment form** reads `L` in either case. A heading of that name wins in a Markdown file. A link inside the same document (`#L5`) is a heading jump only, as before.
- **Rename** keeps the suffix byte for byte and writes `./Makefile:3` where a bare name would read as a scheme.
- **Not looked at:** the real window, and a browser run (the follow flow is covered against the mock host in `lineLinks.test.ts`).

## P9.1-T47: sticky headings

- **Which files.** Every Markdown document, including one too large for the parser (shown as plain source): the headings come from Rust. Other files get nothing.
- **When a row shows.** Row by row: a heading takes a row once the middle of its line has passed above that row, and gives it up as the next heading of its level reaches the row. This is what lets the room kept above the caret be exactly its number of parent headings.
- **Overlay.** The stack changes no layout, so the top visible line cannot jump as rows come and go. It passes the wheel on to the text.
- **Shared scan.** The outline panel now asks the document (`headings()`), not the host, so the two share a scan under way. ISC-279 still describes the panel; its tests turn sticky headings off to count the panel's own scans.
- **Row height** is the page's inherited line height, not the code line height, which ISC-626 and ISC-627 keep for code blocks and raw source.
- **Perf.** `typing-1mb` and `typing-1mb-trusted` now run with sticky headings and a Rust scan as their source, and report `stickyRows`. The other scenarios that share `typing()` ask for no sticky headings, so their recorded numbers measure what they did before.
- **Speed** (Windows, release app, 2026-11-27): real keys gave p95 11.8 ms with sticky headings on and 10.9 ms with them off, so they cost about 1 ms at most. The same scenario read 6.9 ms on 2026-11-13; the control shows most of that rise is not sticky headings. The cause was not looked for, and the machine was 63 to 82% idle in these runs.
- **Checked** in `pnpm dev` on port 5199: preview and raw, line numbers on and off, a row click, ArrowUp into the stack, Find Next and Previous, an outline click, the wheel over the stack, and the toggle. Not looked at: the real window.

## P9.1-T53: Monochrome theme

- **Grays.** Dark's lightness with the chroma removed. The page is `#202020`. The accent is a light gray.
- **Color kept.** Error red (`destructive`, `syntax-invalid`) as in Dark. Git added, untracked, conflicted and modified, warning and success at a chroma of 0.06 to 0.07, spread in lightness too. Ignored is plain gray.
- **Syntax.** Lightness was not enough for ten kinds, so keywords are bold and types and quotes italic. Comments were italic and links underlined already.
- **Find.** Selection, a match and the current match are three grays. The text on the current match has the least contrast (about 2.8:1).
- **A user theme named Monochrome.** A file `themes/monochrome.json` is now ignored with the existing notice for a built-in's name. A file with another name whose `name` is Monochrome still loads, so the list then shows the name twice.
- **Reach.** A user theme based on Monochrome keeps the bold, the italic and the gray icons. System stays Dark or Light.
- **Order.** Run before T50 to T52, whose spike is waiting for the owner. Any new token they add must go into `monochrome.css` too; `themes.test.ts` fails if not.
- **Checked** in `pnpm dev` on port 5199: a code block, quote and link, the tree with git names and icons, Find, the Settings theme row, two pictures and a colour square keeping their colour, a theme file based on Monochrome getting its palette and bold keywords (its tree icons follow from the same attribute and were not looked at), and Dark's keyword weight unchanged. Not looked at: the real window.

## P9.1-T49: Git branch

- **Two sources.** A repository under an open folder takes its branch from the status run the tree already makes (`--branch`). A repository the page has not read, such as one above a lone file or one deeper than the search, is read from HEAD alone: `symbolic-ref`, then `rev-parse` when detached. The plan did not say how it is read; a full status there would walk the whole working folder.
- **No ahead and behind.** `--no-ahead-behind` keeps `--branch` from walking the history. The plan named only `--branch`.
- **The page asks by document id.** Rust walks up to the repository, so the innermost one wins even when the tree's search did not reach it.
- **Look.** Branch icon and name at the far left, at most two fifths of the bar. In a narrow window the message goes first, then a long branch name is cut, then the position. At 480 px with text selected the name is cut to almost nothing.
- **Stays up** while another file of the same repository is asked about, so it does not blink on a tab switch. A file outside that repository clears it at once.
- **ISC-236** needs no new wording: T48's covers T49, since only the branch shows, never the repository's folder.
- **Checked** in `pnpm dev` on port 5199: the item in a demo file, a long name at 480 px with and without a selection, an untitled document. Checkout, detached HEAD and git off are covered by tests only. Not looked at: the real window.

## P9.1-T48: status bar file info

- **Look.** Spacing separates the items, as the bar already does; no dot between them. The selection reads `(41 chars, 4 lines)`.
- **Characters** count as the column does: an emoji is one, a line break is one. A selection that ends at the start of a line does not count that line.
- **Words** are runs without white space that hold a letter or a digit, counted on the source. So `#`, `-` and `--` are not words, a link address joins the word it touches, and frontmatter and code count. Text with no spaces between words (Chinese, Japanese) counts one per run.
- **Delay.** Counts follow a 250 ms pause. The last ones stay on show while typing.
- **Language** is `Markdown`, or the name CodeMirror's language list gives the file name, whether or not the file is colored; otherwise `Plain Text`.
- **Endings** show `CR` too, for a file with old Mac endings.
- **Encoding** is now kept on the document. A file mdmate cannot write shows `Unknown encoding` until a Save As writes it as UTF-8.
- **Perf.** New scenarios `typing-status` and `typing-status-trusted` (ISC-774): the `typing-1mb` keys in an editor that shows a real open document with the status bar mounted. Its keys come faster than the counting pause, so the scenario reports the cost of one counting turn separately (`countTurnMs`).
- **Counting turn.** 700 text parts a turn took about 29 ms in the release app on Windows; 80 takes 7 to 10 ms, so that is the size.
- **Narrow window.** The message is cut first, then the position; the other items keep their width.
- **Go to line's column** is now counted in place, since the bar asks on every caret move.
- **Checked** in `pnpm dev` on port 5199: the items for a mixed-ending file, select all, a click on the position and Escape, raw mode, and a 480 px window. Not looked at: the real window.

## P9.1-T50: the delete engine

- **Where it lives.** The engine is `platform/bin.rs`, not `workspace/`: the platform trait names its types, and the theme and font preset deletes pass through it too. It has no OS code. `platform/windows/shell_bin.rs` holds the shell calls.
- **Every delete is guarded.** On Windows `move_to_trash` runs a one-item delete through the engine, so the tree, Replace on a copy, themes and font presets all get the guard. `trash` is now a dependency of macOS and Linux only.
- **The result is read from the disk.** An item still there is kept, one gone with a new item in the bin was recycled, and one gone without is reported as removed for good.
- **A link is deleted as a link.** Before this task a delete resolved the whole path, so by the code deleting a link or junction in the tree sent what it led to to the bin, or was refused when that lay outside the workspace. Delete now resolves only the folder that holds the link. Rename and move still resolve through a link; this task does not change them.
- **The page still deletes row by row.** `delete_entries` and `delete_cancel` are ready with their host and mock methods. T51 moves the page to them with its dialog.
- **For T51.** `delete_entry` takes no turn, so one delete at a time holds for `delete_entries` only. When Windows ends a delete of several items after a No, an item it never reached is given the reason of the whole operation, "Windows asked about it", which is the wrong words for it, though nothing is lost.
- **Gaps that remain.** An item bigger than what Windows really takes but under the volume's `MaxCapacity` (between 3685 and 3749 MB on the measured drive), or on a volume whose limit cannot be read, still reaches Windows' question. Folders that cannot be read are left out of the count and the size.
- **Not verified.** Whether giving the shell the app window makes that question stay on top of it. How a removable drive answers: mdmate treats every drive that is not fixed as having no bin. Whether a Cancel could act between two queued items.
- **Probes.** The `delete_progress`, `delete_cancel`, `recycle_never_permanent` and `delete_many` probes matched no test before this task. The tests replay the measured shell calls and never touch the real bin; two ignored `real_shell` tests do, run by hand.
- **Results (2026-11-27, Windows 11).** The owner ran cargo. With the old delete line put back, `delete_entry_removes_a_link` failed. `pnpm check:rust` exit 0, `pnpm test:rust` 708 passed and 2 ignored, and both `real_shell` tests passed: a file and a folder reached the bin with a percent and the moving phase, and a Cancel while counting left all 300 files. `pnpm test:web` 4282 of 4285: two timed out on a slow run and passed alone (61 of 61), the third is the earlier ISC-714 failure.
- **Still open.** The task stays unticked until the owner restores a deleted folder in the app (ISC-785). ISC-784 waits for an oversize delete in the app, and ISC-786 for T51. The app's own window was not looked at.

## P9.1-T51: the progress dialog

- **One way to delete.** A confirmed delete is one `delete_entries` call. The `delete_entry` command and its host method are gone, so every delete takes the turn and one Cancel covers a selection. A second delete started while one runs, possible only in the first 2 seconds, gets a warning.
- **The report.** A kept item now says whether a Cancel kept it. Those give no toast. Several failures share one toast, and a file removed for good has its own.
- **Tabs.** Only tabs under what is reported deleted or destroyed close. They are looked up after the delete, so a tab opened on such a file during it closes too.
- **The dialog** opens after 2 seconds, and Cancel and Escape act only while the system counts. It stays until the delete ends. The plan asked for "items left"; the shell gives no such figure (T50), so there is none.
- **The bar without a figure** is a short sliding piece. The first version was a full, pulsing bar, which looked finished in the screenshot.
- **Shortcuts** are held by the dialog itself. Holding them from `ops.ts` made a module cycle (ops, keyboard, defaultCommands, tabMenu, ops) that stopped two test files loading.
- **Close during a delete.** Rust ends the app 3 seconds after a close, which would have cut a long delete off and, with the page waiting first, lost the session write. The page now writes the session, cancels and waits, writes again and quits. Rust starts its 3 seconds only when no delete runs (`stop_delete_and_wait`). There is no upper limit: a delete the system never ends keeps the app open. The titlebar's close button is behind the dialog, so such a close comes from Alt+F4 or the taskbar. ISC-791 is reworded, since nothing cancels a move.
- **Tests.** The new tests first failed only because the component did not exist. Then six deliberate breaks each failed the test meant for it: one call per path (ISC-786), the dialog at once (787), shortcuts not held (789), every asked tab closed (790), the session written only after the wait, and a close that does not wait (791).
- **Checked** in `pnpm dev` on port 5199 with a delete held open by the console: nothing before 2 seconds, then the three states, Cancel, Escape and Ctrl+Shift+P while moving, the toast, and focus back in the tree.
- **Not verified.** The real window: a large folder (ISC-792) and a close during one (ISC-791).

## P9.1-T52: permanent delete

- **Its own walk.** `platform/purge.rs` removes item by item and has no OS code. A link is removed as a link. Before a folder's contents go, `hold_folder` holds it; Windows opens it without sharing delete or write and refuses a link, so a folder swapped for a junction before the hold is not entered, and a held one cannot be renamed or removed. Not verified: whether another program can turn a held folder into a junction in place; NTFS allows that only on an empty one.
- **Its own command.** `delete_permanently` takes the paths and nothing else; no argument of `delete_entries` can ask for it. Both share the one turn, so `delete_cancel` and the wait on close cover it.
- **Progress differs from a recycle** (plan: same engine and dialog). The count, the nesting of targets and the report are the engine's. The walk adds a `removing` phase with a percent, and Cancel acts until the end. A recycle's phases would have given no percent at all.
- **Its own end.** What it removes ends as `Removed` and is reported as deleted, so the toast about a file removed for good, which is for accidents, stays away.
- **Refusals.** All a delete to the bin refuses, and a folder that holds a workspace root: it would take the root with it. One refusal rejects the whole selection.
- **Partly removed folders.** A cancelled or failed delete can leave a folder without some of its files. The page then closes the tabs of the files that are gone, unsaved ones included, and keeps the rest.
- **Read-only and locked.** A read-only mark is lifted for the removal and put back if the item stays. A file in use stays, with its folders, and the toast names it.
- **Also fixed:** a doc comment that P9.1 had left on the wrong item in `documents.rs`.
- **Tests.** 9 of 12 new page tests failed before the page change, and four deliberate breaks each failed a test. The link test first failed on its own fixture: `mklink` reads a forward slash as a switch. Run again, with the walk made to look through links it failed because the folder hold refused the junction (the hold backs the walk up), and with the hold's check off too it failed because the target was lost.
- **Results (2026-11-27, Windows 11).** The owner ran cargo: `pnpm check:rust` exit 0, `pnpm test:rust` 720 passed and 2 ignored. `pnpm check` exit 0; `pnpm test:web` 4317 of 4318, the ISC-714 failure, with the unhandled editor error in `imageResize.test.ts` seen at T51. The question and the dialog were looked at in `pnpm dev` (port 5199) with a fake host.
- **Still open.** ISC-795: the file symlink half is skipped here (error 1314). Run `cargo test --manifest-path src-tauri/Cargo.toml permanent_keeps_link_targets -- --nocapture` in an Administrator terminal; it must pass with no SKIPPED line. ISC-797 is the owner's. Not verified: the real window, and the macOS and Linux build.

## Owner checks (2026-11-27)

- **Delete.** The owner reported the real-window checks on scratch files as all ok: ISC-784, 785, 791, 792 and 797. T50 and T51 are ticked.
- **ISC-784** is reworded to what the size check covers.
- **ISC-714.** The owner accepts the table padding as it is, 0.5em. The claim and test follow. The height estimates did not match the drawn rows (ISC-804); they were left as fixed first guesses when the line height became a setting. ISC-804 closed on 2026-12-02: `ROW_HEIGHT` is 39 and `HEADER_EXTRA` 2.5, measured in Chrome at the default fonts and held by `tests/editor/tableStyle.test.ts`.
- **Spike.** The owner cleared its leftovers.
- **ISC-795** is closed: the owner made real file symlinks as Administrator, and a permanent delete in the app left every target intact. T52 is ticked.

## Owner checks, second set (2026-11-27)

- **Passed:** every visual check of T42 to T53 and the older ones on the list, except ISC-756. ISC-709 was reported as passed afterwards.
- **ISC-756:** the sticky headings lie over the Go to line box and over a pane’s tab list.
- **ISC-768:** passed, with two changes asked for: no line numbers in the sticky headings, and a fill of their own.

## Follow-ups to P9.1-T47: sticky headings (2026-11-27)

- **Cause of the overlap.** The stack’s z-index of 210 (above CodeMirror’s gutter at 200) competed with the whole page, so it and the gutter lay over every overlay at 50.
- **Fix at the root.** The editor is its own stacking context (`isolation: isolate` in the `frame` theme). No overlay’s z-index changed, and later overlays need nothing.
- **One `&` rule.** The line goes into the theme’s existing `&` block: a second `&` key replaces the first in a JavaScript object, and with it the editor’s height and colors.
- **No line numbers.** A row is its heading’s source line alone, still aligned with the text of the document.
- **Fill.** New token `sticky-background`: a step lighter than the page in Dark and Monochrome, darker in Light and Sepia. A hovered row uses `--accent`, since `--muted` is almost the new fill in the dark themes. A custom theme that leaves the token out takes its base theme’s value, whatever page color it set.
- **Owner.** ISC-756 and ISC-808 passed in the real window, and the changes were accepted as they are, the hover shade and the custom theme behaviour included.

## P9.1-T54 to T56: planning (2026-11-27)

Settled with the owner by grilling.

- **Binaries.** Shown in the tree, refused on open (not hidden, not handed to the system).
- **Detection.** The known-binary list, then the first bytes. The byte check covers Markdown files too.
- **Hiding.** `*.ext` inside Hidden names, no second setting, nothing new hidden by default.
- **Size cap.** Measure first, then one fixed number above 10 MB. No setting and no "open anyway".
- **Open file that becomes refused.** Keeps its text; saving asks as for any change on disk.
- **Workspace folders selected.** Alone: Remove N Folders only. Mixed: no Delete, no Remove, no menu unless Open All applies. Delete keys warn.
- **Three tasks.** The first item of the owner's list is two tasks, since the hide pattern does not depend on the open guard.
- **Testing.** The real app is driven through `.docs/uat-phase-09.1.md` after the build.

## P9.1-T54: size cap spike (2026-11-27, Windows 11)

Release perf build of 2026-11-27 already on disk, not rebuilt, with its fixtures folder pointed at generated plain-source files (the 10 MB fixture repeated). Sizes are MiB.

| Size | Warm open (cold) | Key work p95, status bar mounted | Page held per session write with unsaved edits, median (max) |
|---|---|---|---|
| 10 | 154 ms (209) | 3 ms | 113 ms (143) |
| 25 | 347 ms (420) | 3 ms | 350 ms (370) |
| 50 | 676 ms (746) | 4 ms | 680 ms (815) |
| 100 | 1586 ms (1785) | 5 ms, one key at 1013 ms | 1424 ms (1534) |
| 200 | 2857 ms (3172) | not run with the status bar (3 ms bare) | not run |

- **Open and typing do not limit the size.** What does is the session write: it holds the page one second after typing pauses, and at most every five seconds while typing goes on, for as long as the document has unsaved edits.
- **Not measured:** memory, other content shapes, a slower machine.

## P9.1-T54: Refuse binary and oversized files (2026-11-27)

- **Cap: 32 MiB** (owner, after the spike above). `fs::MAX_TEXT_BYTES`; the mock holds the same number. Shown as "32 MB".
- **Where the guard is.** `fs::read_document`, used by `open_document` and `reload_document`. `fs::open_path` is unguarded (the outline uses it). The byte check moved from `links/walk.rs` to `fs/kind.rs`.
- **Two new commands.** `held_document` finds the open document of a refused path, so its tab can be focused; `keep_over_disk` records a file that cannot be loaded so the next save replaces it, and refuses one that can be loaded.
- **Keep mine.** As for any change on disk: it writes at once when the question came from a save, otherwise the next save writes. ISC-813 says so. The document counts as edited until that save, even when its text equals what was last saved.
- **Clean tab.** A refused change raises the same question as one with edits, with a warning once. A tab that is already asking about an earlier change gets no second warning; Load theirs gives the reason.
- **Watcher.** It now hashes a changed file in pieces (`fs::hash_file`) instead of reading it whole. Not in the plan.
- **Fail-first.** `open_refused_while_open` was written with its two commands, so it never failed on old code. The other new tests did.

## P9.1-T55: Hide by extension (2026-11-27)

- A `settings.json` that already held an entry with `*` elsewhere than a leading `*.` is now refused, so the list falls back to its default. Such an entry matched nothing on Windows before.

## P9.1-T56: Workspace folders and Delete (2026-11-27)

- `selectedTargets` returns the selected root paths, each once, instead of a count. The "left out" note is gone: nothing is deleted when a root is selected.
- `requestDelete` on a root warns instead of calling the host, so the error toast is gone. Rust still refuses a root (ISC-796). One test in `deletePermanent.test.ts` changed with it.
- The menu checks went into `treeSelection.test.ts`; `treeMenu.test.ts`, named in the plan, did not change.

## P9.1-T54 to T56: real-app run (2026-11-27)

- **A repeated toast vanished.** After the toasts were closed, a message shown before was closed again with its earlier self. The toast id is now the message with the count of closings. Waiting a frame was tried first and was not enough. Open All, the open dialog and a drop also report once the tabs settle (`reportOpenFailures`).
- **Quick Open failures never showed.** `PaletteHost.vue` did not import `reportError` and reached the browser global.
- **New lint rule.** `no-restricted-globals` forbids the global `reportError` in `eslint.config.js`.
- **Load theirs gave no reason.** The conflict notice does not show `saveError`, so a refusal is told in a warning again.
- **Check in `pnpm dev` replaced.** The planned browser check on the mock host was not run; the real app was driven instead.
- **Left as is, for the owner to judge.** The conflict notice says "you have edits the disk does not have" for a refused file with no edits. The restart notice says "could not be opened" twice and gives no reason.

## P9.1: follow-ups before the commit (2026-11-27)

- **Owner checks.** The owner ran the four UAT steps left over, accepted ISC-815, ISC-817 and ISC-821, and kept the wording of ISC-813.
- **Conflict notice.** Now "changed on disk and no longer matches your text", for every conflict, since it holds with or without edits.
- **Restart notice.** One notice for each file. A refused file gives the host's reason; any other failure still says "could not be opened".
- **CI.** `dragOut.test.ts` failed there on a timer left by the test before it. Faking the clock in the whole file removes it; the app's 500 ms wait is unchanged.

## P9.1-T54: review fixes (2026-11-28)

- **Review.** `/code-review high` gave ten findings. Five were in the new refusal work and are fixed here. Five are in earlier tasks and wait for the owner.
- **Save and Keep mine.** The save compared by reading the whole file, and Keep mine judged and hashed in two reads. Both go through `fs::judge` now. No test can force the old race or watch the memory, so the existing `open_refused_while_open` is what covers them.
- **Heading scan.** A refused scan by path is asked again with the tab's text.
- **Save As.** Refuses the binary endings, images included. A default chosen without the owner, who can take it back.

## P9.1: older review findings (2026-11-28)

- **Recycle Bin and workspace folders.** The check the permanent delete had moved into `delete_targets`, so both deletes share it. Rename and move of such a folder are not covered; they wait for the owner.
- **Preset in use.** A rename now writes only `fonts.preset`. With unsaved `settings.json` edits the whole rename or delete waits for the question, so the file is not touched before the answer. The saved file is read again before the work runs.
- **Window.** The title bar counts as showing when the top edge is on a monitor, or at most 16 pixels above it.
- **Git.** A question is held back 2 seconds at most. Several can be out at once; under steady triggers that is new, since nothing was asked then before. Rust runs 4 git processes at once at most and the rest wait, with no limit on how many wait. Each answer is shown unless a newer one already is. One question out per root was left to the owner.

## P9.1: folders that hold a workspace folder, and git (2026-11-28)

- **Refused, not followed.** A rename or move of such a folder is refused. Carrying the workspace folder to its new path would mean rewriting `workspace.json`, the grants and the watchers.
- **One check.** Rust `refuse_holder` serves rename, move, both deletes and a replacing copy. The page hides the actions through `holdsRoot`; Rust stays the backstop for what the page cannot see, such as a link.
- **Replacing copy.** The question about a taken name still offers Replace; choosing it for such a folder reports the item as not copied.
- **Git.** One question per root is out. The one that follows asks only its own root, since asking all roots again would let two slow roots trigger each other for good. A run is stopped after 20 seconds, so a question ends.
- **No Replace offered.** The question about a taken name now leaves Replace out for such a folder and says why, which supersedes the offer above. Those names are asked first, so "apply to all" with Replace never reaches one. The page does not know whether a file is meeting a folder, so that clash still offers Replace and reports the item as not copied.

## P9.1: a file meeting a folder, and git when a folder opens (2026-11-28)

- **Both kinds, in the page.** The drop already says what each dropped path is, and `list_dir` says what holds the name, so neither Rust nor the IPC changed. This supersedes "the page does not know whether a file is meeting a folder" above. A listing calls a link to a folder a folder, while the copy treats the link itself as not one: a folder dropped onto such a link is still offered Replace and reported as not copied, and a file dropped onto it is not offered Replace.
- **Opening a folder asks git.** Supersedes "opening a folder is not a trigger" (P9.1-T28). Only that folder's root is asked, through the same wait, so a restore stays one question per root. A collapse asks nothing. The page does not filter by depth, since it cannot see what Rust excludes or how far its scan got, so each opened folder costs one status run of that root's repositories.

## P9.1: Rust says when Replace cannot be offered (2026-11-28)

- **Rust answers.** `copy_clashes` returns each taken name with the reason a Replace would be refused, from the same `replace_refusal` the copy calls. This supersedes the page's own check and "neither Rust nor the IPC changed" above, and closes the gap with links to folders recorded there. The page keeps only the wording.
- **A kind, not a sentence.** The answer carries `file-onto-folder`, `folder-onto-file`, `folder-onto-link`, `workspace-folder` or `holds-workspace-folder`. A kind the page does not know fails the reply.
- **Unchanged.** What a copy does, and its messages. A copy onto itself still offers Replace and keeps both.

## P9.1-T60: arrow keys in questions (2026-11-28)

- **A marked focus.** A button focused by code right after a mouse click shows no mark. Every question focuses with `focusVisible: true`, and the pane bar and copy bar buttons got a `focus-visible` fill. A popup's Cancel gives up the dialog's own focus and takes it again, marked.
- **Menus.** A menu hands the focus back as it closes. The title bar menu, the tab menu and the tab list menu leave it on a question asked within the last second (`keepQuestionFocus`). The theme and font preset menus keep away after Delete, as they already did after Rename.
- **Back to the editor.** The focus returns once the answered bar is gone, also when another bar over the same tab still waits.
- **Back to the control.** When the control that asked in Settings is gone or disabled after the answer, the focus goes to the category button.
- **Not covered.** Closing a popup with Escape can leave the focus on the page, as before this task.

## P9.1-T59: developer tools toggle (2026-11-28)

- **Spike passed.** The window is a top-level `Chrome_WidgetWin_1` of mdmate's WebView2 browser process, titled `DevTools` and then `DevTools - <address>`. In the release build it showed with no title about 40 ms after the open call, was titled about 0.2 s after it and had its full title by about 0.6 s. `WM_CLOSE` closed it in about 20 ms and it reopened three times. F12 posted to the window as a key message closed it; an F12 sent over the debugging port did not.
- **Finding it.** The browser process ID is read once at start (`ICoreWebView2::BrowserProcessId`). A window counts when process, class, visibility and title match. The title stayed the same with the app started in German and in Romanian. Until the window is titled, about 0.2 s after an open, the setting turned off, a toggle or a second F12 closes nothing. Matching an untitled window as well was left out, since another popup of the same process could pass for it.
- **Where the close lives.** Rust `settings_apply` closes when the setting goes from on to off. A window opened while the setting was off, as a debug build allows, stays until the toggle.
- **State.** The toggle and F12 ask Rust when they run. The menu and the command list ask when they open.
- **Held change.** With unsaved `settings.json` edits the toggle's change and its window both wait for the question.
- **Name.** The F12 command is now "Open or Close Developer Tools". Not part of the plan; the owner can take it back.

## Large files: T58 dropped, T62 to T68 planned (2026-11-28)

- **Owner's test.** With ten files of one size open, the app stayed usable up to 10 MB. The agreed changes are in `ISA.md` Decisions and in `plan.md`.
- **Memory, one run each (release build, Windows 11).** One restored 10 MB tab: 0.34 GB. Ten, all prepared in idle time: 1.75 GB, settled about 52 s after launch; three switches among them took 28 to 53 ms.
- **Find.** "6+" comes from the 20 ms count budget.
- **Scrollbar.** The total height read swings by about 13% with the place in view; the figures are in the T68 plan. Planned with the advisor, whose checkpoints are part of that task.

## P9.1-T58: stopped at the typing bar (2026-11-28)

The owner then dropped the task (above). Nothing was changed: the default stays 3 MB and ISC-848 to ISC-850 stay open. All figures are release builds on Windows 11 (Ryzen 7 8840HS), five runs, at commit 5dc3bad.

| Run | Work per key, p99 (median of runs) | Spread of runs | Against |
|---|---|---|---|
| `typing-5mb` | 83.0 ms (p95 42.2) | 21 to 88 ms | 16 ms, missed |
| `typing-5mb`, live preview off | 26.9 ms (p95 24.2) | 16 to 27 ms | diagnostic |
| `typing-3mb`, the present default | 12.8 ms (p95 9.8) | 11.5 to 13.2 ms | 16 ms, met |
| `startup-large-session` cut at 5 MiB, that limit set | 1769 ms to rendered text | 1728 to 1810 ms | 1500 ms (ISC-845), missed |

- **Fixture.** `realistic-5mb.md` is 174 bytes over 5 MiB. The typing scenario makes its editor itself, so the limit does not apply there.
- **Cause, as far as measured.** The median key costs about 10 ms at 5 MiB; the slow ones carry the miss. They stay above the bar with live preview off, so the editor and parser at that size are part of it, and live preview makes them worse. No CPU profile was taken, so what the slow keys do is not known.
- **Older figure.** p99 13.5 ms on 2026-11-08 predates many editor features.
- **Startup.** The extra run used a temporary change to the harness (the 5 MB fixture cut at 5 MiB, the setting in the seeded folder), not kept.

## P9.1-T61: fonts in the built app (2026-11-28)

- **Fonts.** Two JetBrains Mono subsets were under Vite's 4 KiB inline limit and arrived as `data:` addresses. The build now inlines nothing; the policy is unchanged.
- **Developer tools probe.** While they are open, the developer tools ask for `/.well-known/appspecific/com.chrome.devtools.json` and the policy refuses it. It is theirs, not the app's. `--disable-features=DevToolsWellKnown,DevToolsAutomaticFileSystems`, passed in the WebView2 arguments variable, had no effect on WebView2 158. Silencing it would mean allowing `connect-src 'self'`, which was not done or tried.

## P9.1-T57: no flash of source (2026-11-28)

- **Cause confirmed.** CodeMirror parses a new state only to its first screens, and live preview draws what is parsed. On the old release build a restored tab with a deep caret showed source for about 100 ms at 40 KB and 770 ms at 3 MB. A tab with its caret at the top showed none.
- **Before drawing.** `Follower.show` parses to 50,000 characters past the place shown. A transaction filter (`editor/parsed.ts`) does the same before a jump is drawn.
- **Waiting.** A pane gives a switch 40 ms of parsing, then goes empty and parses in 30 ms slices, so another tab can be chosen meanwhile.
- **Idle.** After the window is up, the restored tabs are parsed whole in 10 ms slices. Slices of 20 ms spread animation frames to 30 ms.
- **One commit per document.** The longer tree reaches the state once, when a document is done, which took about 65 ms for 3 MB in a test run. Committing every 100,000 characters took several times longer in all.
- **Waits measured** (release build, this laptop, a file just opened): Ctrl+End 0.7 s at 3 MB and 1.1 s at 5 MB; the last digit of a far Go to line 0.5 s and 0.7 s. A 3 MB restored tab clicked at once stays empty about 0.9 s.
- **Startup.** The new scenario `startup-large-session` reads 1396 ms against 1500. It cuts its largest text at the 3 MiB default, so T58 must raise that and run it again.
- **Memory.** 15 s after a restart with five tabs, two of them 3 MB, the app and its web view held 484 MB of private memory, 481 MB before this task.
- **Large ready tabs.** Switching to a ready 3 MB tab takes about 90 to 270 ms, before this task too. The tab-switch gate uses 1 MB texts.
- **Not covered.** A file opened after the start is not parsed in idle time, so a scroll bar dragged far past what CodeMirror parses ahead can still show source for a moment. The claims name jumps by Go to line, the outline and the keys. Sticky headings show their `##`, as before.

## P9.1-T62: fixed 10 MB limit (2026-11-29)

- **No silencing code.** An unknown key in `settings.json` was already left alone, so removing the key is all ISC-871 needed. Its test fails on the old code only because the key was known there.
- **Limit and measured size.** The app's limit is 10 MiB; the speed harness keeps its own 3 MiB constant. None of the five restored tabs of `startup-large-session` is above that.
- **Other perf runs.** `journal-cost` opens the 3 MB fixture, 406 bytes above 3 MiB, which now renders. No gate uses it.

## P9.1-T63: progress bar (2026-11-29)

- **How far a parse is.** A state's tree grows only when its parse ends. A parser wrapper saw nothing meanwhile: the code-language parse of `lang-markdown` is wrapped around the base parse and reports no position until it ends. A block rule that reads nothing is asked at every block start and gives the position (`editor/markdownSupport.ts`).
- **99% at most.** The tab on screen is the 100. What is parsed after the base parse, the code inside fences, is not counted; no stall at the top was seen at 10 MiB.
- **Before restore.** The window is shown after `restoreOnStart()` returns (`App.vue`), so a pane without its document is never painted.
- **Test list.** The bar's fill is in the allow list of `tests/styles/colorPairs.test.ts`: no text sits on it.
- **3 MB does show the bar.** The agreed rule expected a 3 MB tab clicked right after a restart not to. Measured in the release build: drawn 720 to 780 ms after the click, bar from about 240 to 620 ms, in four runs. The estimate was right and the wait is longer than the plan assumed. The rule is as agreed; the numbers (`BAR_AFTER_MS`, `BAR_LEFT_MS` in `workbench/paneEditor.ts`) are the owner's to change. **Owner (2026-11-29):** the bar showing on a 3 MB file is OK.
- **Speed gates after the change** (Windows 11, release, 5 runs): `typing-1mb` 7.0 ms p95 against 16, `startup-large-session` 1361 ms against 1500, `tab-switch` 24.7 ms p95 against 50.

## P9.1-T64: Ctrl+E renders a large file (2026-11-29)

- **32 MiB measured first,** on a throwaway build with the limit raised, then on the task's build: rendered 6.3 s after the command, at most 776 MB while rendering, Ctrl+End at once. The app stayed alive, so the work went on.
- **Where the choice lives.** On the tab record, so a split copies it and the session can keep it (T65). The parser, with the broken-link style and the copy buttons, sits in a compartment of the follower's state; going back drops it with all it had parsed.
- **Languages load first.** On the first build, the first Ctrl+End after a render stalled 0.5 s at 10 MiB and 1.75 s at 32 MiB: blocks whose language had not arrived were skipped, and CodeMirror then began again from the viewport, leaving 6.2 of 10.4 million characters parsed. The fence words are now found by a line scan and their languages loaded before the parser is turned on. A file with more than 128 different fence words empties the cache of `codeLanguages.ts` and can still skip some.
- **Fixed on the way, from T63.** The progress of a parse was kept by text, so a second tab of one file started with the first one's figure. It is kept by state.
- **Fixed on the way, from T57.** A measure asked for before a pane went empty ran on the empty state and threw "Field is not present in this state" (caret of text drag, sticky headings). Both now read the field only if it is there. Found by a test; not looked for in the old release build.
- **Saving pause, as it was.** On a 32 MiB file with unsaved edits the window stops for about 0.33 s about a second after a key: the session journal writes the whole text. The same in plain source, rendered and back in source.
- **Name.** The command is called "Toggle Raw Source" in the app; the claims call it Toggle Raw Markdown.
- **Speed gates after the change** (Windows 11, release, 5 runs): `open-1mb` 34.2 ms against 100, `typing-1mb` 6.8 ms p95 against 16, `tab-switch` 24.6 ms p95 against 50, `startup-large-session` 1381 ms against 1500.

## P9.1-T65: A rendered large tab after a restart (2026-11-29)

- **When the session says rendered.** Only for a tab whose parse reached the end. The record carries a second mark while a parse is under way, also while it is paused behind another tab, and such a tab is written as an ordinary one.
- **Order at the start of a parse.** The follower waits for the session write beside the language load, before it turns the parser on. The write is skipped when the disk already says the right thing, as for a first Ctrl+E with nothing else changed.
- **Window place.** A restored render writes the session before the window is watched, so the place read from the snapshot is kept as the current one until then. Without that the write dropped it.
- **Shrunk file.** A file that is below the limit at the next start comes back as an ordinary tab, so a raw pane is not overruled for it.
- **Limit: a disk that cannot be written.** The render goes on if the session write fails. The old mark may then still be on disk, and a render that crashes the app would be tried again at each start for as long as writes keep failing.
- **Rust unchanged.** The session store keeps the page's snapshot as free JSON.
- **Speed gates** not run for this task: the restore path gained two field reads and idle preparing only skips tabs above the limit, which no gate has. `startup-large-session` runs with the gates of a later task of this batch.

## P9.1-T66: Amber strip for plain source (2026-11-29)

- **A component of its own,** `LargeFileStrip.vue`, as it sits at the foot of the pane and the notices of `PaneNotice.vue` sit at its top.
- **Colours.** A new pair, `warning-strip` and `warning-strip-foreground`, listed in the colour editor. Monochrome gives it a faint amber, so ISC-799 is reworded to allow it. A user theme without the two takes its base's.
- **No shortcut.** With Toggle Raw Source unbound the strip says "Run Toggle Raw Source to render it".
- **While it renders** the strip is gone: the tab has been asked to render.
- **Seen on the way, not changed:** in a pane about 215 px wide the find bar's two fields are squeezed to nothing and its buttons run off the side. It did so before this task.
- **Open:** the owner's look at T62 to T66 (ISC-904), so the task stays open.

## P9.1-T67: Exact find counts (2026-11-29)

- **Scenario wording, written before its first run.** `typing-find-3mb` (ISC-908): the `typing-1mb` keys, caret and measure on `realistic-limit.md` (the 3 MiB fixture cut to 3 MiB at a line end), with the query "e" set. The keys start when the count has finished and the marks along the scrollbar are drawn. It fails if the finished count is 10,000 or less, or if the marks are never drawn during the keys. It does not time the count itself, which waits for a pause in typing.
- **Scenario wording, `find-count` (ISC-898).** In the release build, four queries (a common letter, an absent word, a pattern, a pattern over lines) counted in the 10 MB fixture and in three copies of it. It fails if any slice takes more than 20 ms.

### Held at the startup gate (ISC-845), the owner's call

T67 was held here, uncommitted and with its claims open, until the owner closed the gate (below).

| Launch to rendered text, five runs | Median | Range | CPU idle before the launches |
| --- | --- | --- | --- |
| T62, T63 and T64 builds | 1356 to 1381 ms | | 91 to 99% |
| With T67 | 1506.4 ms, **over** 1500 | 1470 to 1541 ms | 80 to 85% |
| Committed code, 957ab0c, T67 set aside (the one profile) | 1523.1 ms, **over** | 1508 to 1584 ms | 81 to 84% |

| Phase, median | T64 build | With T67 | 957ab0c |
| --- | --- | --- | --- |
| Spawn to window shown | 871 ms | 926 ms | 951 ms |
| Window shown to rendered | 505 ms | 561 ms | 566 ms |

- **Cause: not found.** The build without T67 misses too, so T67 is not what moved it. It is in T65, T66 or the machine, and one run of one build cannot tell those apart. Both phases rose by about the same share and both over runs started on a busier CPU, which points at the machine; that is not shown. The CPU was near idle when looked at afterwards.
- **Not re-run then.** The owner's later call is below.
- **ISC-845** is still marked closed in `ISA.md`, from the T62 run. T65 owed this run, and its first one on committed code since is over.

### Second measurement, the owner's call (2026-11-29)

The owner chose to measure again on a quiet machine. Rules, written before the runs:

- The same scenario, harness and 1500 ms target: two warm-ups, five counted runs.
- Two release builds, both made first and then run one after the other: the T67 tree, and committed 957ab0c with T67 set aside.
- A run starts only after the CPU has averaged 91% idle or more over 30 s. 91% is the lowest reading before a counted run in the passing T62 to T64 results.
- Each build is measured once. The result stands whichever way it falls, with its idle readings beside it.

Read from the earlier result files: the passing and failing runs had the same WebView2 (158.0.4370.45), Windows, Node, scenario settings and clock step, and 11.3 to 11.8 GB of free memory. The idle CPU differed.

Result, **missed on both builds**:

| Build | Median | Range | CPU idle before the launches | Spawn to window shown | Window shown to rendered |
| --- | --- | --- | --- | --- | --- |
| With T67 | 1501.8 ms, **over** | 1479 to 1548 ms | 82 to 85% | 935 ms | 567 ms |
| 957ab0c, T67 set aside | 1510.9 ms, **over** | 1464 to 1533 ms | 83 to 85% | 948 ms | 553 ms |

- **The idle rule did not do its job.** The builds started after 30 s averages of 92.0 and 91.7% idle (the waits before them read 90.0 and 87.2%), yet every counted launch read 82 to 85%. The rule was too weak: 91% was the lowest passing reading, and the median of the passing launches was 97%. The machine was not as idle as in the passing runs.
- **T67** reads 9 ms under the build without it, well inside the spread of either: no startup cost from T67 shows.
- **Machine or T65 and T66: still not told apart.** Not tried: the T64 code (fdbf0a8) under the same conditions. Near 1500 ms would point at the machine, near 1380 ms at T65 or T66.
- **A lead, not a cause.** A per-process sample taken before the builds, with no measurement running, had the Windows compositor (`dwm`) at 6.2% of the whole CPU, about one of 16 cores, out of some 9% busy. Its load during the passing runs is not known.
- **Not run again.** The gate is the owner's to decide.

### Third measurement: the T64 code beside 957ab0c (2026-11-29)

The owner, seeing results only slightly off, chose to measure the T64 code and not to reopen ISC-845 yet. Rules, written before the runs:

- The same scenario, harness and target. Two release builds: the T64 code (fdbf0a8), and 957ab0c as built for the second measurement.
- **957ab0c runs again as the control.** Hours after the second measurement a sample read 96% idle with `dwm` at 0.5%, so T64 could not be set beside the earlier numbers.
- A build's run starts only after the CPU has averaged 95% idle or more over 30 s.
- Each build is measured once, T64 first. The results stand whichever way they fall, with their idle readings.

Result, **both within the target** (waits before T64: 88.7 then 96.7% idle; before 957ab0c: 97.4%):

| Build | Median | Range | CPU idle before the launches | Spawn to window shown | Window shown to rendered |
| --- | --- | --- | --- | --- | --- |
| T64 code, fdbf0a8 | 1176.6 ms | 1128 to 1180 ms | 95 to 99% | 784 ms | 392 ms |
| 957ab0c, the same build as in the second measurement | 1156.3 ms | 1114 to 1200 ms | 94 to 99% | 777 ms | 387 ms |

- **The earlier misses of 957ab0c came with the machine's state.** One and the same build read 1510.9 ms at 83 to 85% idle and 1156.3 ms at 94 to 99%. What kept the CPU busy is not shown; the compositor lead above fits and was not tested.
- **T65 and T66:** no startup cost shows. 957ab0c reads 20 ms under the T64 code, inside the spread.
- **The idle reading does not describe the machine's state well enough.** The T64 code read 1381 ms at 91 to 98% idle when T64 was made, and 1176.6 ms at 95 to 99% today. Builds compare well only when run back to back.
- **T67 has not been measured on a quiet machine.** Its two runs read 1506.4 and 1501.8 ms, both busy. Whether it is run again, or the gate is closed on this evidence, is the owner's call.
- ISC-845 is left as it is in `ISA.md`, as the owner asked.

### Fourth measurement: T67 beside 957ab0c (2026-11-29)

The owner chose to measure T67 beside 957ab0c. Rules, written before the runs:

- The same scenario, harness and target. The T67 build of the second measurement, then the 957ab0c build as the control, back to back.
- A build's run starts only after the CPU has averaged 95% idle or more over 30 s. If that never happens within 15 minutes, it is reported and the threshold stays.
- Each build is measured once. The results stand whichever way they fall. The owner closes the gate, not the number.

Result, **both within the target** (waits before T67: 94.1 then 97.1% idle; before 957ab0c: 96.7%):

| Build | Median | Range | CPU idle before the launches | Spawn to window shown | Window shown to rendered |
| --- | --- | --- | --- | --- | --- |
| With T67 | 1177.8 ms | 1156 to 1203 ms | 96 to 99% | 791 ms | 385 ms |
| 957ab0c | 1189.2 ms | 1155 to 1206 ms | 94 to 98% | 801 ms | 394 ms |

- **No startup cost from T67:** it reads 11 ms under the build without it, inside the spread.

### Gate closed (2026-11-29, owner)

After these numbers and the real-app check below, the owner answered "Commit T67 and start T68", where closing the gate was the one thing the commit waited for. The target is unchanged and ISC-845 was not reopened.

### Real-app check (2026-11-29, Windows 11, release with T67)

A fresh data folder with three files, each ending in a rare word: just over 10 MB with mixed line endings (plain source), 32 MiB (plain source) and exactly 10 MiB (rendered). The gate was still held.

- **Exact totals** for the query "e": 922,167, 2,950,117 and 922,114, each equal to a count made from the file on disk. On the first file the total showed 1.05 s after the key. The status bar showed the number so far with an ellipsis. No frame took longer than 25 ms during those counts, or longer than 28 ms when the query changed during one.
- **Marks** filled every row of the track (183 of 183, and 194 of 194 rendered). The rare word had one mark, in the last row, and read "1 of 1".
- **F3 and Shift+F3** kept the total, went round from 1 to the last number and started no new count.
- **A query changed during a count, and five letters typed during one,** both ended on the exact total; undoing the letters brought the old total back.
- **The long pauses while typing are not from the count:** about 0.1 s on the two 10 MB files and 0.3 s on 32 MiB, at about the same times after the last key with the find bar closed (two rounds each). The 32 MiB one is the saving pause noted under T64; the others were not examined. On 32 MiB each round with the bar open also had one frame of 40 to 48 ms that no closed round had, most likely the count after the edit.
- No errors on the console, the three files unchanged on disk, 1,327 MB private memory at the peak for the app and its web view.
- **Not seen in the app:** "3 of 6…" with a match selected during a count, and a match across a slice join. The tests cover both.

### Measured on the T67 change (Windows 11, release)

- `typing-find-3mb` (ISC-908): 12.2 ms p95 against 16 (11.9 to 12.5), 277,342 matches, 340 drawings of the marks.
- `typing-1mb` (ISC-7): 6.3 ms p95 against 16.
- `typing-find-open` (ISC-260): 10.7 ms median of five runs against 16, but **not repeatable**: one run read 16.9 ms. Not re-run.
- `find-count` (ISC-898): every slice at most 13 ms over four queries on 10 MB and 30 MB. Another timer waited up to 20.5 ms between slices.
- `pnpm check` and `pnpm check:rust` passed. A test that waited a fixed 5 ms for the first slice failed in the run just before the gate runs, which ran anyway; it now waits for the slice. The full run on the final tests passed: 212 files, 4602 tests. Two tests outside T67 (`imageResize`, `listIndent`) had each failed once in an earlier full run and passed three times alone.
### How it is built

- **One search per text and query** (`editor/findScan.ts`), followed by the count and the marks, in slices that end after 8 ms.
- **A pattern is searched over a copy of each piece's lines.** CodeMirror keeps what a pattern over lines has read of a text; over one text the pieces made that grow to the whole file (a 36.6 ms slice and 8.6 s on 30 MB, then 8.2 ms and 0.2 s).
- **Limit:** a match of a pattern that spans lines and is longer than about 64 KB can be cut or missed across a join. A pattern on one very long line cannot be interrupted between two matches.
- **The marks** ask the editor once per row of the track and take those places back through the edits made since the search.

## P9.1-T68: Scrollbar dragging in large files

- **Time box:** started 2026-11-29 12:32 (+02:00), ends 16:32.
- **Baseline build:** the release build of the committed T67 source, kept aside as `baseline-a1a9eaa.exe`. A candidate is compared with it run again, back to back.

### Step 1: the sampled text size is the cause of the swing (2026-11-29, Windows 11, release)

- Jumps to 61 places, twice, on a copy of one of the owner's 10 MB files: CodeMirror's text size read 24 px line and 8.8 px character at 108 reads with a total height of 5.99 to 6.01 million px, and 21 px and 8.2 px at 14 reads with 5.21 to 5.22 million. 21 px is the line of a code box. No other pair appeared.
- The 10 MiB fixture hardly shows it: one pair at all 122 reads, 5.00 to 5.01 million px.

### Drag probe, rules written before its first run

- Release build, window 1100 by 720, scale 1, a fresh data folder per run. Real mouse events through the debugging port take the thumb (17 px in a 624 px track, measured from pictures) and move it 590 px down in 8 s, the pointer's place taken from the clock.
- Read after every painted frame: the thumb's place, worked out from the scroll position and the total height, the gap to the pointer, the top line's document position, the total height and the frame time. The thumb is not read from the screen during the drag.
- Two files: the 10 MiB fixture, which the claims name, and the copy of the owner's file, which shows the report.
- Four cases: preview after the parse has finished and 5 s more, preview as soon as it is drawn, raw with wrap, raw without. Three runs each, the median reported.
- The press counts only if the element under it is the scroller. A run whose thumb does not follow the pointer at all is reported and not counted.

### Baseline (2026-11-29, Windows 11, release of the committed T67 source)

Medians of three runs; all 24 counted. CPU idle was not recorded for these runs, so they diagnose and are not the figures a fix is judged against. The pointer went 590 px.

| File, case | Largest gap, px | Thumb ended at, px | Backward moves of the top line | Total height jumps over 1% |
| --- | --- | --- | --- | --- |
| Fixture, preview parsed | 100.7 | 491 | 1 | 0 |
| Fixture, preview fresh | 94.7 | 493 | 0 | 0 |
| Fixture, raw with wrap | 118.6 | 470 | 0 | 0 |
| Fixture, raw without wrap | 6.5 | 585 | 0 | 0 |
| Owner's copy, preview parsed | 67.8 | 521 | 12 | 33 |
| Owner's copy, preview fresh | 47.9 | 543 | 14 | 26 |
| Owner's copy, raw with wrap | 137.5 | 453 | 0 | 0 |
| Owner's copy, raw without wrap | 7.6 | 585 | 0 | 0 |

- Backward moves reached 1.18 million characters in the owner's copy and about 18,000 in the fixture.
- Frames: median 18 ms in every case; the 95th percentile was 18 to 36 ms in the fixture and 18 to 70 ms in the owner's copy.
- "Fresh" had parsed 50,000 characters of 10 million at the first read, so the two preview cases differ as meant.

### Cause of the gap (diagnosis runs, one each)

- **Not the editor's own scroll writes.** Raw with wrap: logging them read a 115 px gap (238 writes that nearly cancel out, +25,612 px in all); dropping them all read 110 px.
- **Chromium loses drag movement when the total height changes under a held thumb.** A plain scroll box over the app, without CodeMirror, same drag: height still, 5 px gap, thumb at 590; height changed every other frame by up to 300 px, 43 px and 545; by up to 20 px, 42 px and 549; once a second, 9 px and 584. The size of the change hardly matters, how often it happens does. With wrap on, the editor corrects its height estimates through the whole drag (about 220 height changes in 8 s); without wrap it makes none.
- **The height changes are close to the whole lag.** Three diagnosis runs with the height held for as long as the thumb was pressed (an injected style, one run each): fixture preview 6 px and no backward move, fixture raw with wrap 6 px and none, both the figure of raw without wrap. At the release the height moved by 0.6 to 1.8%.
- **In the owner's copy that was not enough:** 73 px, 12 backward moves and the thumb up to 70 px ahead. The editor's own height map still flips between the two text sizes under a held outer height, and at the release it moved the height by 13%.

### Which lines the text size comes from (2026-11-29, small documents in the release build)

| Only candidate line, among long body lines | Size read |
| --- | --- |
| A short body line before a short code line | 24 px, body |
| Code line `x = 1`, no language | 21 px, code |
| The same with a language, and short lines that are one colour from end to end | 21 px, code |
| Code line of 20 characters | 21 px, code |
| Code line of 21 characters, or a longer one | 24 px |
| Code line with a character outside ASCII | 24 px |
| Short heading, setext heading, frontmatter | 24 px |

So a code line of 1 to 20 printable ASCII characters is taken, and syntax colouring does not stop it.

### What is built, and a deviation from the plan

- **The height is held while the scrollbar is pressed** (`editor/scrollHold.ts`). Not among the fixes the plan lists in step 4. It is not a thumb of our own: the browser's bar stays, nothing about drawing changes, and the height is only kept from moving until the pointer is let go.
- **A short code line carries an empty element** that takes it out of the sampling (`editor/livePreview/textSample.ts`).
- **Not done from step 1:** the height at which CodeMirror starts scaling was not looked for. It concerns only renders of about 32 MiB.

### Candidate comparison, rules written before its first run

- **The claims' case** is the 10 MiB fixture in preview, parsed. The other cases and the owner's copy are reported and do not decide ISC-902 and ISC-903.
- The baseline build and the candidate run in turn, three times each, after the CPU has averaged 95% idle or more over 30 s.
- ISC-902 holds when none of the candidate's three runs has a backward move.
- ISC-903 holds when the largest of the candidate's three largest gaps is at most half the median of the baseline's three, from these runs.
- A candidate run with any frame showing no text fails. The release is reported: the thumb's move and where the top line goes.

### Comparison (2026-11-29, Windows 11, release builds, 95.9 to 97.8% idle before each case)

Three runs of each build in turn. "Gap" is the median of the three largest gaps with the range; "back" and "blank" are the three runs' counts of backward moves and of frames showing no text.

| File, case | Gap, baseline, px | Gap, fixed, px | Back, baseline | Back, fixed | Blank, baseline | Blank, fixed |
| --- | --- | --- | --- | --- | --- | --- |
| **Fixture, preview parsed (the claims' case)** | 108.4 (97.4 to 109.4) | 5.9 (5.6 to 7.4) | 0, 1, 0 | 0, 0, 0 | 0, 0, 0 | 0, 0, 0 |
| Owner's copy, preview parsed | 67.4 (66.4 to 146.6) | 9.5 (9.4 to 11.9) | 13, 10, 7 | 0, 0, 0 | 18, 14, 10 | 4, 7, 9 |
| Fixture, raw with wrap | 134.6 (133.4 to 138.7) | 6.0 (5.9 to 6.0) | 0, 3, 1 | 0, 0, 0 | 0, 0, 0 | 0, 0, 0 |
| Owner's copy, raw with wrap | 137.4 (104.3 to 137.5) | 8.6 (7.9 to 8.7) | 1, 1, 0 | 0, 0, 0 | 0, 0, 0 | 0, 0, 0 |
| Fixture, preview fresh | 91.0 (89.4 to 98.4) | 7.8 (7.6 to 9.0) | 2, 1, 2 | 0, 2, 1 | 0, 0, 0 | 0, 0, 0 |
| Owner's copy, preview fresh | 62.2 (60.8 to 67.0) | 11.0 (9.4 to 11.2) | 13, 9, 10 | 5, 4, 3 | 18, 17, 26 | 0, 0, 1 |
| Fixture, raw without wrap | 5.8 (5.4 to 5.9) | 5.3 (5.1 to 5.6) | 0, 0, 0 | 0, 0, 0 | 0, 0, 0 | 0, 0, 0 |

- **ISC-903 holds on the claims' case:** the largest of the fixed build's gaps is 7.4 px against half the baseline median, 54.2 px.
- **ISC-902 holds on the claims' case:** no backward move in three runs.
- **Not in a file still being parsed.** In preview straight after opening, backward moves remain: 199, 3 and 1 characters in the fixture (the scroll position moved on while the text above it was laid out anew) and up to about 20,000 in the owner's copy, down from about a million.
- **The blank-frame rule failed on the owner's copy.** All three parsed runs of the fixed build had frames with no text (4, 7 and 9), and so did one run just opened (1). The baseline had more (18, 14 and 10 parsed; 18, 17 and 26 just opened), so large jumps bring them without the hold too: the fix cuts them and does not remove them.
- **At the release** the height is read afresh and the thumb moves up: 3 to 4 px in the fixture parsed, about 11 px in its raw view, 15 to 18 px in the owner's copy parsed, about 30 px in its raw view, and 41 to 49 px in files just opened. The line at the top of the view stayed where it was in every run where it could be read.
- Frame times did not get worse: in every case the median of the three 95th percentiles was no higher with the fix. Single longest frames varied both ways (up to 150 ms in the baseline, 133 ms with the fix).
- **The sampled size no longer changes** (the 61 jumps of step 1, run twice, on the fixed build). The owner's 10 MB copy, a copy of one of their 3 MB files and the fixture each read one pair at all 122 reads, 24 px and 8.8 px. The total height moved by 1.2% (5.99 to 6.06 million px), 3.3% (1.81 to 1.87) and 0.2%, against 13% before in the owner's files.
- Counted by the scroll position alone, the fixed build never went back except in the owner's copy just opened: twice a run, by up to 13,000 px (about 1 px of thumb).

### Speed gates and other claims (2026-11-29, release perf build, 95% idle or more before each)

| Scenario | Result | Limit |
| --- | --- | --- |
| `typing-1mb` (ISC-7), p95 | 6.8 ms (6.5 to 7.0) | 16 ms |
| `tab-switch` (ISC-6), p95 | 24.5 ms (24.2 to 24.7) | 50 ms |
| `open-1mb` (ISC-5), warm median | 32.4 ms (31.7 to 34.2) | 100 ms |
| `scroll-stability` (ISC-72), up and down | 0.41 and 0.05 px | 2 px |

ISC-765's probe passed in the full web run (214 files, 4621 tests). `pnpm check` and `pnpm check:rust` exit 0.

### Further checks in the real window (release build, two panes, line numbers on)

- Line numbers stayed on their lines before, during and after a drag (0.1 px at most), and the gutter was held and let go with the text. A drag in one pane did not hold the other. Pictures taken while held and after the release looked the same.
- A press on the track moved by a page and let go. A short file with no scrollbar was never held.
- On a short code line, which carries the empty element: a click past its end put the caret at the end; typing, Home, End, the arrows, selecting to the start and undo behaved; the files on disk were unchanged. No page errors.
- **Reaching the bottom.** A held height can differ from the real one, so one drag to the bottom may stop short. In two runs of each build on files just opened, the fixed build reached the end in one drag all 4 times; the build before needed a second drag 3 times of 4. In an earlier run of the fixed build, after other drags, one pane stopped 13,841 px short and a second drag reached the end.
- Seen and not from this change: with a pane about 420 px wide, the view scrolls sideways where a certain stretch of the fixture is in view, the same in both builds. Not examined.

### Outcome

- **Kept.** ISC-903, ISC-910 and ISC-911 close. **ISC-902 stays open** for the owner: it holds on the claims' case and fails on a file still being parsed. ISC-905 is the owner's review, so the task stays open.
- **Owner review (2026-11-29):** "Scrolling is working nicely and it's acceptable." T68 and T66 are closed, with ISC-904 and ISC-905. ISC-902 is narrowed to a parsed file and closed; the small backward moves in a file still being parsed are accepted.
- Time box: started 12:32, work finished about 13:50 (+02:00), inside the four hours.

## P9.1-T70: folders in Ctrl+P (2026-11-29)

- The folders are derived from the indexed paths on each query; the index and its cache are unchanged. A root still being read lists the folders found so far.
- With several folders open, a folder that only holds another workspace folder is not listed under the outer one: the inner root's files belong to the inner root, which is listed by name.
- A revealed folder scrolls so that as much of what it holds shows as fits, not just its row (`ScrollRequest` kind `folder`). The plan asked for the row in view only.
- ISC-801's probe named the tree as the only place that draws the file icons; Ctrl+P draws them now, and the claim says so.
- No cap on folder rows, as the owner asked. Release build, 100,000 files in 1,100 folders, Windows 11, from the input event to the frame after the list changed (median of 5):

| Typed | Folder rows | Before | With off-screen rows not laid out |
| --- | --- | --- | --- |
| `s` | 1,000 | 101 ms | 72 ms |
| `sub` | 1,000 | 83 ms | 59 ms |
| `/` | 1,100 | 109 ms | 86 ms |
| `a` | 100 | 37 ms | 36 ms |
| `note` | 0 | 21 ms | 22 ms |

  The second column is what ships (`content-visibility: auto` on each row). An arrow key on 1,000 rows took 7 to 11 ms. `pnpm perf quick-open-query`: p95 13.5 ms against 50.
- With that style, on 1,050 rows, the selected row stayed inside the list through wrapping at both ends, paging and 40 arrow presses, at the default zoom and zoomed in four steps.

## P9.1-T71: minimap drawing (2026-11-29)

- Rows are found by walking from the top visible line, back and forward until the canvas is full. No index of the whole file is needed, so ISC-929 holds for any file. The cost: the minimap moves by the share of lines passed, not of rows, so with very uneven wrapping the screen's rows do not move down it at a steady rate.
- The room is `padding-inline-end` on the scroller, with `scrollbar-gutter: stable`, so a short file keeps the scrollbar's width free too. It is left in place over a tab switch, so no line wraps twice.
- Its columns are in proportion to the pane (about 90 at 860 px, 44 at 400 px), up to 120.
- A press on it is swallowed until T72, and the wheel does nothing over it.
- Syntax colors show only where the editor has parsed; elsewhere the text color.

Real window, release build, Windows 11, 1100 by 720, scale 1:

- Live preview, a code file, a text file, a 3 MiB file and a file over 10 MiB each had it, left of the scrollbar, above a horizontal scrollbar when one shows; the image tab and Settings had none.
- At seven places from start to end of each, the lines on screen were among its rows.
- Dark, light, sepia and monochrome: the colors on the canvas were those of the theme's tokens, changed with no restart.
- Pane widths 380 and 399 px had none; 400, 401, 430 and 460 px had it.
- No wrapped text lay under it; the sticky headings, the find bar and the large-file strip did not meet it.
- A table that fitted an 860 px pane before scrolls 60 px sideways with it. Text wider than the column passes beneath its left edge and scrolls clear of it, as in VS Code (checked on that table and on a long line with wrap off). The caret sent to the end of that line landed left of it.
- A tab switch kept the top line.
- Raw mode (Ctrl+E) kept it, with no text under it. A foreground color set on the root element, as the theme editor’s picker does it, was on the canvas at once and gone when removed.
- After a restart the caret came back and was scrolled to the same height on screen, minimap on and off (a Markdown, a 3 MiB and a code file). A scroll place away from the caret was not kept in either case.
- The Settings switch brought it back in an 860 px pane.
- The code was written before its tests. Each probe was then seen failing on code broken on purpose: reading every line (ISC-929), a wrong place in a long file (ISC-926), one row for a long line (ISC-925), no width limit (ISC-927), no theme watch (ISC-924), documents without it (ISC-923). Dropping the `refreshMinimap()` call fails no settings-level test: applying settings also puts the theme on the root element, which redraws it. The call stays, and `minimap.test.ts` tests it directly.
- For T73: `scroll-stability` and `typing-find-3mb` build their own editors, as `typing-1mb` did, and do not take the minimap yet. If T73 needs headroom, each new minimap reads its colors again from the page on its first drawing; one cache for all of them would not.
- `typing-1mb` builds its own editor and did not take the minimap; it does now, and reports that one was there. `tab-switch` and `open-1mb` open documents, so they had it already.

Speed (release perf build, Windows 11, 5 runs, 95% idle or more over 30 s before each scenario). "Earlier" is the T68 run of the same day, not run back to back:

| Scenario | With the minimap | Earlier | Limit |
| --- | --- | --- | --- |
| `typing-1mb` (ISC-7), p95 | 9.4 ms (9.0 to 9.7) | 6.8 ms | 16 ms |
| `tab-switch` (ISC-6), p95 | 31.3 ms (31.1 to 33.0) | 24.5 ms | 50 ms |
| `open-1mb` (ISC-5), warm median | 40.5 ms (39.6 to 41.4) | 32.4 ms | 100 ms |
| `startup-large-session` (ISC-845), median | 1200.9 ms (1180 to 1207) | not run | 1500 ms |

One drawing's own script time in the release app, median and p95: 0.8 and 1.7 ms on a small Markdown file, 1.7 and 4.4 ms on the 3 MiB one, 0.6 and 1.0 ms on a file over 10 MiB. It draws every row again on each change; nothing was tuned.

**Open for the owner: ISC-928.** Wrapped text, the sticky headings, the find bar and the large-file strip never meet the minimap. Text wider than the column does pass beneath its left edge until it is scrolled sideways, which the claim's "covers no text" forbids if read strictly. The task stays open with it.

## P9.1-T72: minimap pointer (2026-11-29)

- As VS Code, from memory: the shade shows while the pointer is over the minimap or dragging; a press outside it centers the line and starts no drag; the wheel scrolls, and Ctrl with the wheel is left to zoom. The owner corrects this at review.
- A drag asks for a line, not a pixel height. Setting it once overshot by about 4,600 lines at one step on the 3 MiB file, when the editor corrected its estimates; the place is now set again in the next 4 frames.
- A press keeps a sideways scroll place, which bringing a line into view would reset.
- **Open for the owner: ISC-934.** In two panes, a press on the other pane's minimap focuses that pane, as a press anywhere in a pane does, so the first editor loses the keyboard. No caret moves. In one pane the keyboard stays where it is, the find box too: a letter typed after press, drag and wheel went into it. The task stays open with this claim. Changing it means a press on a minimap not choosing its pane.

Real window, release build, Windows 11, 16 steps down and back in each of five files (Markdown, code, text, 3 MiB, over 10 MiB):

- While the shade could still move, the pointer was on it at every step, at most 9.3 px from where it was taken, and the text never went the wrong way. A drag reached the last line and the first. It went on with the pointer out over the text, and stopped with the button.
- Presses at three heights put the pressed line, or the one beside it, in the middle; near the end of a file, as near as the end allows.
- The wheel scrolled by its own distance. The shade was seen only with the pointer there. In one pane, caret and focus were as before.
- The jsdom tests do not reach the settling frames; the drag in the real window is their proof.

## P9.1-T73: minimap marks and speed (2026-11-29)

- As VS Code, from memory: the selection behind the text, matches and search hits over it at the height of their row, and a row with a mark tinted across its width (35% of the token). The tokens are the editor's own, `selection` and `find-match-active`. The current match is not drawn apart from the others; the selection on it is.
- A selection that takes a line break marks one column for it, so an empty line in a selection shows. With word wrap off, a mark past the width tints its row.
- The following of the search through edits moved from `matchTicks.ts` to `matchFollow.ts`, which the scrollbar marks and the minimap now share.
- Found while building: the break position of the last line lies one past the end of the text, which threw once the text had been edited; it is held to the text. A test for several selections was dropped, since a document allows one. The test that turns the minimap back on failed 2 runs and passed in others with a fixed wait, and now polls; 6 runs in a row passed.
- Tests failed first: 14 of the 16 as first written; the other 2 passed for want of any mark and were given an assertion that one is there.
- Not changed: every drawing works out the columns of each row, marked or not. An early return for a row with no mark would save that, if the margin below is ever needed.

Real window, release build, Windows 11, scale 1:

- A pixel probe compared the rows and columns marked on the canvas with the text: no row missing or extra and no column wrong, in five files (Markdown, code, text, 3 MiB, over 10 MiB) for a query before and after a scroll, a dragged selection, all of the largest file selected, an edit with a query set, and the folder search's hits; and in the four themes. The first probe misread the tint where text covers a row's right edge, and the monochrome theme's half-clear match color; it was sharpened and run again.
- Drawing, script time over a walk down each file, median and p95: 1.0 to 1.5 and 1.4 to 2.3 ms with no mark, up to 3.6 ms p95 on the 3 MiB file; with a query set 1.1 to 2.6 and 1.8 to 4.6 ms.
- In the monochrome theme the match color is a grey close to the text's, so marks are seen less easily than in the other three.

Speed with the minimap on, `pnpm perf`, release build, Windows 11, five runs each, each after 30 s of 95% idle CPU. The earlier numbers are from the same day and were not run back to back:

| Claim | Scenario | Now | Limit | Earlier |
| --- | --- | --- | --- | --- |
| ISC-4 | startup | 539.8 ms | 1500 | |
| ISC-845 | startup-large-session | 1160.4 ms | 1500 | 1200.9 (T71) |
| ISC-5 | open-1mb, warm | 41.8 ms | 100 | 40.5 (T71) |
| ISC-6 | tab-switch, p95 | 36.8 ms | 50 | 31.3 (T71) |
| ISC-7 | typing-1mb, p95 | 9.0 ms | 16 | 9.4 (T71) |
| ISC-7 | typing-1mb-trusted, p95 | 8.9 ms | 16 | |
| ISC-908 | typing-find-3mb, p95 | 14.0 ms | 16 | 12.2 (before the minimap) |
| ISC-72 | scroll-stability, up / down | 0.41 / 0.05 px | 2 | 0.41 / 0.05 (T68) |

- `tab-switch` was not repeatable by the harness's rule: p95 from 30.8 to 40.2 ms across the five runs (16% spread), and one switch took 85.5 ms. Every run's p95 was within 50 ms. It was not run again.
- `typing-find-3mb` has the smallest margin of the gates: p99 is 17.1 ms. This is its first run with the minimap on.
- `typing-find-3mb` and `scroll-stability` now include the minimap and fail without one. The claims' wording is unchanged.
- ISC-937, the owner's review of the minimap, is open, so the task stays unticked.

## P9.1-T71 and T72 accepted (2026-11-29)

- The owner accepted text passing beneath the minimap and the 60 px sideways scroll of a table (T71), and focus moving to a pane whose minimap is pressed (T72). ISC-928 and ISC-934 are reworded to that and closed; both tasks are ticked.
- The owner accepted most of T73 and asked for a clearer, rounded shade, shown while the wheel scrolls, and for no minimap on a file that fits. These are follow-ups in plan.md. ISC-937 stays open until the owner has seen them.

## Minimap follow-up: a clearer shade (2026-11-29 and 30)

- Shade: the new token `minimap-shade` at full opacity, replacing the scrollbar thumb’s color at half strength. Corners are `--radius` × 1.5, 6 px.
- It also shows while the wheel scrolls, and goes 800 ms after the last turn. Keyboard and scrollbar scrolling do not show it; the owner asked about the wheel.
- On the 30th the owner found the light and sepia shades right and the dark ones still faint. Dark and monochrome go from 22% to 36% white, which lightens the ground by 0.30 in OKLab where it was 0.19.

## Minimap follow-up: no minimap on a file that fits (2026-11-29 and 30)

- A file has a minimap only if it would scroll at the full width. A file crossing that line moves its text, as the column narrows from 812 to 711 px at the default window. The find bar takes height, so it can bring a minimap to a file that only just fits.
- ❌ DEAD END: judging the fit by the height on screen, with a memory of the one case that bounced. A wide picture shrinks with the column, so a text could fit beside the minimap and scroll without it; typing there changed the minimap 20 times in ten keys. Taking the height at the full width has no such case and needs no memory. Such a text keeps its minimap although it does not scroll beside it.
- Taking that height lays the page out once without the room and puts it back before painting. The first version let the view slide about 90 px back from the far right with word wrap off; the sideways place is now restored too.
- Cost of that layout, 100 timed rounds in the real app: 0.3 ms median, 0.5 ms p95 on Markdown 1.5 panes tall; 1.7 and 5.2 ms on 50 dense lines 2 panes tall. It runs at each drawing, scrolling included, only for a file with a minimap under two panes tall. No speed scenario has such a file, and `tab-switch` switches between two 1 MiB files, so neither this step nor a switch between a fitting and a long file is measured.

Speed, `pnpm perf`, release build, Windows 11, five runs each, each after 30 s of 95% idle CPU:

| Claim | Scenario | Follow-ups | Limit | T73 |
| --- | --- | --- | --- | --- |
| ISC-5 | open-1mb, warm | 41.9 ms | 100 | 41.8 |
| ISC-6 | tab-switch, p95 | 36.5 ms | 50 | 36.8 |
| ISC-7 | typing-1mb, p95 | 9.7 ms | 16 | 9.0 |
| ISC-7 | typing-1mb-trusted, p95 | 10.4 ms | 16 | 8.9 |
| ISC-908 | typing-find-3mb, p95 | 15.7 ms | 16 | 14.0 |

Typing had risen, so two builds were measured back to back. A is this tree with only `minimap.ts` put back to the last commit; B is this tree. The new `minimapPointer.ts` with its wheel listener, the token and the theme files were in both.

| Scenario, p95 | A, old `minimap.ts` | B, follow-ups | Limit |
| --- | --- | --- | --- |
| typing-find-3mb | 16.3 ms (15.8 to 16.5) | 16.9 ms (15.9 to 18.0) | 16 |
| typing-1mb-trusted | 10.8 ms (10.4 to 11.1) | 10.9 ms (10.3 to 11.0) | 16 |

- The gate claims measured here (ISC-5, 6 and 7) are within their limits. Startup (ISC-4) was not measured again.
- ISC-908 read over its limit in A and in B, and is reopened. The T73 build had read 14.0 ms about two hours before. Tonight’s runs had the same WebView2 (158.0.4370.45) and about as much free memory (9.8 to 10.1 GB, then 9.2). Script (update) p95 hardly moved, 7.3 to 7.7 to 7.9 ms, while frame render p95 rose from 6.9 to between 9.0 and 9.6 ms, and from 4.3 to 5.7 ms in typing without Find. This points away from the minimap’s script, but no build without any of the follow-ups was measured tonight, so the shade’s styles are not ruled out and the cause is not known. A and B overlap, so a cost of the new `minimap.ts` under about 1 ms is neither shown nor ruled out.
- The margin was already thin with the minimap: 12.2 ms without it and 14.0 with it, hours apart, so that difference is a hint and not a measured cost. Untried savings: mark work is done for every row even with no mark, and each new minimap reads its colors from the page again.
- Open for the owner: bring `typing-find-3mb` under 16 ms, measure again on a rested machine, or change the target. Nothing was tuned.
- ISC-937 stays open, so T73 stays unticked.

### Find typing, measured again (2026-11-30)

The owner asked for a rerun on a rested machine against a build without these changes, and accepted judging the limit with the minimap off. `typing-find-3mb` takes that as `--set minimap=0`. A is every file under `src` as in commit 1767682; B is this tree. Each build was followed by four minutes’ rest, and each scenario by 30 s of 95% idle CPU before it. Release build, Windows 11, five runs each:

| Scenario, p95 | A, last commit | B, follow-ups | Limit |
| --- | --- | --- | --- |
| typing-find-3mb, minimap on | 15.5 ms (14.7 to 16.4) | 15.9 ms (15.3 to 16.5) | none |
| typing-find-3mb, minimap off | not run | 12.0 ms (11.8 to 13.0) | 16 |
| typing-1mb-trusted | 10.6 ms (10.2 to 11.3) | 10.9 ms (10.6 to 11.4) | 16 |

- The build without the follow-ups reads about what the one with them does, 0.4 and 0.3 ms less, with overlapping runs. So they do not explain the rise from 14.0 ms; what does is not known. A cost of theirs under about 0.5 ms is neither shown nor ruled out.
- With the minimap on, find typing on 3 MiB sits at 16 ms, and single runs pass it in both builds. The minimap costs about 4 ms a key there (15.9 against 12.0, the same build).
- ISC-908 is closed as the owner now has it, with the minimap off.
- ISC-937 stays open, so T73 stays unticked.

## Minimap signed off (2026-11-30)

- The owner signed off the minimap (ISC-937), with the follow-ups above in it. P9.1-T73 is ticked.
- `typing-find-3mb` now types with the minimap off by default, so that a run of every scenario judges ISC-908 as the owner has it. `--set minimap=1` types with it on; the verdict that run prints against 16 ms does not apply to the claim.

## P9.1-T74: Folder search marks can be dismissed (2026-11-30)

- The editor keeps the hits’ places while they are hidden. Emptying them instead would have made them again from the search’s lines and columns on return, off their words after an edit.
- That fault was already there across a change of tab, which made the places again from those numbers.
- A second look found two more of that fault: a result opened after an edit above it, and a second tab of an edited file, both used the line and column the search read. ISC-306 and ISC-309 were reopened. The document’s master state now holds the places, since it sees every edit from every tab; tabs copy them and a result opens on them.
- A file closed and opened again after its search gets its places from the search’s lines and columns, as does one reloaded whole from disk.
- Documents take one caret, so ISC-944 names no case of several.

## P9.1-T75: throwaway preview minimap

2026-11-30, Windows 11, release perf builds, minimap on, 5 runs each. A is `b207f70`; B adds the throwaway painter. Work per key, p95, median of the runs (lowest to highest), in ms.

**On mains, A, B, A in one session (the numbers used):**

| Scenario | A first | B | A again | B against the 10 A runs |
|---|---|---|---|---|
| typing-1mb-trusted | 12.8 (11.9 to 14.5) | 13.0 (11.2 to 14.0) | 11.9 (10.9 to 12.9) | +0.95 |
| typing-find-3mb, minimap=1 | 16.3 (16.0 to 16.9) | 14.7 (14.4 to 16.2) | 16.6 (15.9 to 17.9) | -1.75 |

- **No miss, inside the noise.** At 1 MiB the two A rounds differ by 0.9 ms, about the size of the 1 ms bar, and the first A and B rounds had runs further apart than the harness calls repeatable. B is 0.2 ms over the first A and 1.1 ms over the second. The work goes on to T76; ISC-956 stays open until the real build is measured.
- **The throwaway is a floor.** It tints a whole block for a mark where the real one marks words, and its pointer does not follow the preview. At 3 MiB, with 277,342 matches, it has about 1.75 ms in hand; at 1 MiB almost none.
- Every B run painted (343 paints at 1 MiB, 348 or 349 at 3 MiB); no A run did.
- **For T76:** the pointer mapping is built when a pointer needs it, and a picture's bitmap is made away from the keystroke.
- **Pictures.** In the app, on a 1200x600 and an 800x500 PNG the editor had already loaded: making the 112 px bitmap held the main thread 3.1 ms and 1.7 ms, once per picture; drawing it, under 0.01 ms. A picture drawn from the app's file protocol leaves the canvas closed to pixel reads, so checks of the real build go by screenshot.
- **Against the night before.** A reads about 1 ms over the builds measured before T74 (10.6 to 10.9 at 1 MiB, 15.5 to 15.9 at 3 MiB with the minimap on). T74 is not ruled out and not shown; telling them apart needs `2be6f50` and `b207f70` run in one session. ISC-7 is within its 16 ms. A 3 MiB run with the minimap on is not how ISC-908 is judged.
- **First attempt, on battery, not judged.** A 17.3 and 27.6, B 16.8 and 25.4. The Windows power log shows mains lost at 01:58 and back at 12:55; those runs began about 10:10.

### How ISC-956 is judged (written before T76 is built)

- One session on mains: A (`b207f70`), B (the T76 build), A again; `typing-1mb-trusted` and `typing-find-3mb --set minimap=1`; 5 runs each; each scenario starts once the CPU has averaged 95% idle for 30 s. No run is dropped.
- Each scenario: the median of B's five p95 values less the median of the ten A values is at most 1.0 ms.
- Every B run reports that the minimap it typed with was the preview one.
- A scenario whose two A medians differ by more than 1.0 ms decides nothing; its numbers go to the owner.

## P9.1-T76: preview minimap

- Built as three modules beside the minimap: layout rules (`minimapPage.ts`), reading and painting (`minimapPreview.ts`), thumbnails (`minimapPictures.ts`). The pointer asks the last drawing where a press or a drag leads, so both minimaps share it.
- Found in the real app or against the claims, each fixed with a test that failed first: a picture inside a line ran over the lines below while unmeasured; a box on an unwrapped line was dropped; with word wrap off the page was scaled to its longest line; a press drifted up to 5 lines from the pressed one; a large file rendered on request got the preview minimap.
- The wrap width leaves out a line's padding, so a nearly full-width picture wraps as on the page (seen in the app; no test of its own).
- **Picture sizes (owner: pass them to the editor).** An unreached picture was guessed at 188 px for 528, and a line holding one at 24 px for 548. The minimap now remembers the size of each disk picture it loads and tells the editor the column width (`pictureColumn`); the block field gives each block picture whose guess changes a new widget, and `updateDOM` keeps the element already on the page. CodeMirror then holds the line on screen itself.
- Sizes are told at a plugin’s first drawing, when a size is learned, and when the column changes with word wrap on. With wrap off the column follows the longest line, which typing changes.
- **Pictures inside a line (ISC-959 and ISC-950 open).** The widget’s new height does not reach the line: CodeMirror keeps the old height of a line whose widgets change (measured in jsdom). Owner’s call whether more is wanted. Web pictures keep the guess until the editor loads them.
- Left as it is: dragging the shade to the top stops 20 px short of the document's start, in both minimaps, as before this task.
- **ISC-956, first attempt, not judged.** One run of the first A round (10.0 ms at 1 MiB), then the app's page closed during the second and the script stopped; the cause is not known, and the Windows application log shows no crash. It was about 20 minutes, the screen’s timeout, after the machine last woke, but no standby was logged then. A new attempt keeps the screen and machine awake with a request of its own and logs when each scenario starts. Before that the machine had gone into Modern Standby from 14:07 to 14:43. B typed with the preview minimap in both scenarios (one smoke run each).
- In the ISC-956 runs, A is `cb6e01a` (the source of `b207f70`) with the one line of `src/perf/typing.ts` that reports which minimap was typed with.
- B in the runs still to be judged includes the picture sizes handed to the editor, added on the owner’s word after the judging rule was written and before anything was judged, and as they now are: told only in a still page, never to a picture on it. B’s session also runs `scroll-stability` with the minimap on (ISC-72), since the change gives pictures new widgets and heights.
- **ISC-72 missed on B (2026-11-30, second attempt).** `scroll-stability`, minimap on, Windows 11 release perf build, CPU 98% idle (`perf-results/scroll-stability-20261130-154038.json`): 949 steps up, worst 484.2 px, 99th percentile 0.41 px; 982 steps down, worst 0.05 px; the injected 40 px jump was read back. Worst steps: 615 (page 53662 to 54187 px), 170 (42999 to 43456), 74 (40639 to 41084). The same check read 0.41 px up on the P9.1-T73 build. No build without the size handover has run it since, so the cause is open. Work stops here for the owner.
- The typing runs of ISC-956 did not run: the script failed on its own line printing the scroll result, after it had restored the files and rebuilt the normal release.
- **Cause isolated.** Handover off (no `pictureColumn` dispatch, no size remembered by the minimap, the widget’s `eq` as before): 982 steps up, worst 0.41 px; down 0.05 px (`scroll-stability-20261130-160728.json`).
- **First fix, not enough.** `pictureColumn` now carries the editor’s viewport, and a picture inside it keeps its widget. Same check: worst 253.6 px up, 99th percentile 0.41 px, 0.05 px down (`scroll-stability-20261130-162224.json`). Worst steps: 250, 467 and 475, the page growing by 253, 278 and 176 px. Why a picture off the page still moves the text during a scroll is not established; the five jumps in a still page moved at most 0.3 px.
- The real-app run behind ISC-957 predates this change and is to be repeated before a commit.
- **Second fix, the owner’s choice: wait for a still page.** Sizes are remembered and told together, 200 ms or more after the last scroll event, with `scrollSnapshot` in the same dispatch; a drawn picture still keeps its widget. A walk with stops in the real app: 0.4 px over 982 steps; on the first-fix build it had read 514 px with 32 steps over 2 px, all in steps and none across a stop. `scroll-stability` (`scroll-stability-20261130-172301.json`): 0.41 px up, 0.05 px down in both walks, 49 handovers, the 40 px control read back.
- That run reported 0 images for the naive walk: the browser’s list of resource timings was full. The probe now clears it before each walk; the gated count is taken in the first walk and was not affected. The next run shows the report.
- Not covered: with one file in two panes, a pane at rest hands sizes over while the other may be scrolling. Sizes are shared between them; no probe drives two panes.
- **ISC-956, third attempt, typing not measured.** The scroll run on B passed with the probe as it ships (`scroll-stability-20261130-175553.json`: 0.41 px up and 0.05 px down in both walks, 49 handovers, 162 images for the naive walk). All six typing blocks (A, B, A) then waited their 15 minutes: the processor never reached 95% idle over 30 s, reading 90.3 to 92.6% from 18:03 to 19:46 UTC. Nothing was typed and nothing is judged; the limit stays. Sampled after the run, Windows’ desktop compositor (`dwm`) took 6.2% of the machine of 8.4% for all processes; what kept the screen redrawing is not known. The two smoke runs at 17:48 UTC had already read 90 and 92% idle, where those at 15:35 UTC read 98 and 99%. B’s files came back byte for byte.
- **ISC-956 holds (fourth attempt, 20:15 to 21:15 UTC).** Judged by the rule above. Work per key, p95, ms:

| Scenario | A1 runs (median) | B runs (median) | A2 runs (median) | B less ten A |
|---|---|---|---|---|
| typing-1mb-trusted | 10.6 10.0 10.2 9.7 10.3 (10.2) | 10.7 10.9 10.8 10.2 10.1 (10.7) | 10.5 10.1 9.9 10.1 10.4 (10.1) | +0.55 |
| typing-find-3mb, minimap on | 15.3 14.6 15.3 14.7 15.4 (15.3) | 17.1 16.4 14.7 15.0 15.8 (15.8) | 15.9 16.1 15.7 14.3 15.2 (15.7) | +0.50 |

- Every start waited for 95% idle over 30 s; one B block waited a second reading (91.0, then 96.9%). All files came back byte for byte.
- The 3 MiB find with the minimap on sits near 16 ms in A and B alike: B’s median is 15.8, with two runs above 16.
- **T76 stays open with ISC-950 and ISC-959** (a picture inside a line of text), for the owner, as T71 did with ISC-928.
- **Accepted by the owner (2026-11-30).** Pictures inside a line and web pictures may look small until scrolled to. ISC-950 is reworded to that and closed, ISC-959 dropped, and T76 ticked.
