# Changelog

What changed in each version of Flitmark, newest first.

Each change a user can notice gets a line under `Unreleased` when it lands: a new feature, changed behaviour, a fixed bug, even a small one, faster work or a security fix. Tests, CI, refactors and docs for developers stay out; their commits and pull requests record them.

## Unreleased

- **Heading rename refactoring (`F2` on a heading).** Pressing `F2` on a Markdown heading line in Live Preview or Source view (or running **Edit > Rename Heading...**) now opens a compact prompt pre-filled with the heading text, showing live `#slug` preview and the count of matching `#anchor` links in the current file and across open workspace folders. Confirming renames the heading and atomically rewrites all matching `#slug` links (in one undoable step for open tabs and preserving encoding and line endings for closed files, with a checkbox to rename text only); elsewhere `F2` keeps renaming the active file.
- **Broken `#anchor` link checking and `Ctrl+Click` to create missing `.md` files.** Inline links and links in rendered GFM tables now check same-file `#slug` and cross-file `file.md#slug` anchors (respecting unsaved open buffers and preserving `#L12` line suffixes), showing a `"Missing heading #<slug>"` hover hint alongside `"Missing file"`. Following a missing relative Markdown link inside an open workspace folder now shows a pane confirmation banner (`Create ./path.md?`) that creates missing parent folders inside the workspace root, writes the new `.md` file, and opens it in a tab.
- **Markdown link and `#anchor` autocomplete and Shift+drag file linking.** Typing inside `[text](...)` or `![alt](...)` now suggests relative workspace paths (prioritizing images inside `![alt](...)`), and typing `#` suggests GitHub heading slugs for the current document or a linked Markdown file (reflecting unsaved open buffers), with `Ctrl+Space` manual trigger. Holding `Shift` while dragging non-image workspace files from the sidebar onto editable Markdown text inserts a relative Markdown link `[name](path)` without changing plain-drag tab opening.
- **Quick Heading Jump (`@` / `#` in `Ctrl+P`) and Copy Link to Heading.** Typing `@` in `Ctrl+P` now fuzzy-jumps to headings in the active file with live preview (restoring caret and scroll on `Escape`), `#` searches headings across all Markdown files in open folders, `>` switches to commands, and `:` switches to Go to Line. Added **Go to Heading in File...**, **Go to Heading in Workspace...**, **Copy Link to Heading** (`[Heading](#slug)`), and **Copy Relative Link to Heading** (`[Heading](path.md#slug)`) to the `Go` menu, Command Palette, and Outline row right-click menu.
- **Ephemeral heading and code-block folding.** Heading sections (ATX and Setext) and fenced code blocks can now be folded view-only without changing bytes on disk, across Live Preview, Reading view and Source view. Hovering a heading or opening fence reveals a subtle fold chevron (always shown when folded), folded regions display a clickable `···` pill and shrink in the minimap and sticky headings, and Search, Go to Line, Outline and Link jumps auto-open closed folds. Added **Fold** (`Ctrl+Shift+[`), **Unfold** (`Ctrl+Shift+]`), **Toggle Fold**, **Fold All** and **Unfold All** under `View > Folding`, Command Palette and Keyboard Settings.
- **Safe HTML-to-Markdown paste and Paste as Plain Text.** Pasting formatted HTML from a browser or GitHub with `Ctrl+V` now converts headings, emphasis, code blocks, links, images, lists, tasks, blockquotes, rules and simple tables into clean Markdown via an inert parser (stripping scripts and unsafe URLs, and skipping code blocks and code-editor copies). Added **Paste as Plain Text** (`Ctrl+Shift+V`) to the Edit menu, Command Palette and Keyboard Settings.
- **Structural move up/down and section heading shifts.** `Alt+Up` and `Alt+Down` now move a list item together with its nested children (renumbering ordered lists) and move an ATX heading together with its full section, while keeping normal line moves everywhere else and preserving original line endings. Added **Raise Heading Subtree** and **Lower Heading Subtree** to the Format menu and Command Palette to shift a heading and all its descendant headings atomically.
- **Tab navigation in Markdown tables.** Inside a revealed GFM table, pressing Tab or Shift+Tab now steps to the next or previous cell (skipping the `| --- |` delimiter row and selecting cell text) without inserting a tab or changing a byte of the table.
- **Keyboard task toggle and block format commands.** Added Toggle Task (`Ctrl+L`) to flip `- [ ]` and `- [x]` in place or turn a list item or line into a task, plus Toggle Bullet List (`Ctrl+Shift+8`), Toggle Numbered List (`Ctrl+Shift+7`) and Toggle Blockquote (`Ctrl+Shift+9`) in the Format menu, Command Palette and Keyboard Settings.
- **Auto-close code fences and math blocks.** Pressing Enter after an unclosed opening fence (` ``` ` or `~~~`, with or without a language) or `$$` (when Math is on) now inserts the matching closing line below with the caret between, keeping quote prefixes and list indentation intact and undoing in one step.
- **Exit blockquotes cleanly on empty Enter.** Pressing Enter on an empty `> ` line now exits the quote or callout with a blank line after it, and pressing Enter on an empty nested quote line (`> > `) steps out one level at a time, matching lists.
- **Word-at-caret formatting and selection wrapping.** Bold, Italic, Inline Code and Strikethrough now wrap or unwrap the word touching the caret when nothing is selected, and insert an empty pair only on whitespace or punctuation. Typing `*`, `_`, `` ` ``, `~`, `$` (when Math is on) or `[` over selected text wraps it instead of replacing it, keeping the inner text selected so typing `*` twice makes `**text**`.
- **Colored frontmatter.** The frontmatter you open in live preview shows its keys, values and comments in the theme's colors, in the minimap too. Before, it was one gray block.
- **Footnotes.** `[^label]` is drawn as a small raised number in brackets, counted by first use as on GitHub, and its `[^label]: text` starts with the same number, in smaller text. Reading view shows the footnotes in order at the end of the page, below a line. Hover a number to read the footnote. <kbd>Ctrl</kbd>+click it, or click it in reading view, to go to the footnote, and the number there goes back to the first use. Footnotes work in table cells too.
- **Renaming a file leaves footnotes alone.** A footnote whose text was the name of a renamed file was changed as if it were a link.
- **Pictures by reference.** `![text][label]`, `![label][]` and `![label]` draw the picture whose address stands elsewhere in the document as `[label]: address`. Changing that line changes every picture that uses it, once you pause typing.
- **A callout marker that is a link stays a link.** With a line like `[!note]: address` in the document, `[!NOTE]` quotes are plain quotes, as on GitHub.
- **Pictures in lists.** A picture under a list item, or within its text, is drawn, lined up with the item. It can be selected, resized and deleted as elsewhere.
- **A resized picture stays selected.** Resizing a picture with text on the next line no longer drops its outline and handle.
- **HTML tables.** A `<table>` in a document is drawn like a Markdown table, with its header, caption, merged cells, widths, links and pictures, so the picture galleries of READMEs show. A table with a blank line inside, or with a list, a quote or a code block in a cell, stays source.
- **Links work in tables.** <kbd>Ctrl</kbd>+click follows a link in a drawn Markdown table, and so does a click in reading view. A link to a missing file is marked there too.
- **Linked pictures follow their link.** <kbd>Ctrl</kbd>+click a badge or another picture inside a link to follow it, or click it in reading view. A plain click in live preview still selects the picture.
- **Line breaks in tables.** `<br>` in a cell of a Markdown table starts a new line, as on GitHub. Before, it showed as text.
- **Pictures in tables.** A picture in a cell of a Markdown table is drawn. Before, the cell showed only its description.
- **A bar for every quote level.** A quote inside a quote shows one bar per level, however deep, and a quote in a callout has its bars in the box. The minimap shows the bars too.
- **Blank lines in quotes are blank.** A line with only `>` no longer shows the `>`, in live preview and in reading view, and neither do the lines of a code block in a quote. The marks show while the caret is on their line, as before.
- **GitHub callouts.** A quote that starts with `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` is drawn as a box tinted in its color, with an icon and a title. The marker shows while the caret is on its line. Each theme has its own five colors, and a custom theme can change them.
- **Blocks draw again after closing a code fence.** Typing the closing fence of a code block (or closing an HTML comment) now draws tables, images, math, diagrams, HTML and SVGs further down right away, and opening a fence clears them.
- **Indexing status clears when the scan finishes.** The Indexing bar in the status bar no longer stays on screen after indexing finishes when the window finishes loading at the same moment as the scan.
- **Collapsible sections with Markdown inside.** A `<details>` section with blank lines in it now folds as it does on GitHub, with its lists, tables, pictures and code drawn and edited in place. Before, its tags showed as source. Search, Go to line, the outline and links open a closed section when they land in it.
- **Numbered lists count right when you nest.** Tab starts a nested list at 1 and Shift+Tab gives the item the next number of the list it goes back to. The items after it are renumbered too, and one undo takes it all back. Lists that use `1.` for every item stay that way.
- **Nested items stay nested at 10.** When Enter turns a 9 into a 10, what is nested under it moves along and no longer falls out of the item.
- **Tab works in quoted lists.** Tab and Shift+Tab now move a list item inside a quote one level in or out, with everything under it, as they do outside a quote. Before, Tab put a tab at the caret.
- **Quoted lists show their levels.** Nested items of a list in a quote are drawn indented in live preview and reading view. Before, they lost their indentation when the caret left the line.
- **Nested lists keep their level.** Pressing Enter in a nested list no longer pushes each new item a little further in until it stops being a list item. Lists indented with spaces stay spaces, lists indented with tabs keep their tabs, and Tab and Shift+Tab move items that mix the two.
- **Less minimap work while resizing.** While you resize the window or drag a split, the minimap keeps its picture and redraws once the size settles, instead of on every step. A single jump, such as maximizing, still redraws it at once.
- **Settings opens faster.** The tab shows about three times sooner the first time you open it, and four times sooner after that. The font presets and theme cards follow a moment later.
- **Selection foreground color.** Custom themes can set the color of selected text, so a light selection in a dark theme can have dark text. Leave it empty and selected text keeps its own colors, as before.
- **The minimap's selection lies on the text.** It is drawn over the selected letters, as in the editor, and no longer across the whole width of each row. With a Selection foreground set, the selected text in the minimap takes that color too.
- **Copy a theme color.** Each color field in the theme color sheet has a copy button at its end, which copies the color as the field shows it.

## 1.0.0-beta.1 — 2026-12-22

The first version of Flitmark: a fast desktop Markdown editor for Windows that renders where you type.

### Editing

- **Live preview.** Markdown is drawn as you write it, and the syntax shows up only where your caret is. Headings, emphasis, links, lists, quotes, rules, tables, code and images all draw in place.
- **Three views per tab.** Live preview, a reading view with nothing to edit (`Ctrl+R`), and the raw source with its own colors (`Ctrl+E`).
- **Linked views.** Open the same file in another view beside the first, and the two scroll together.
- **Formatting keys.** Bold, italic, inline code, strikethrough, links and heading levels, each with a shortcut.
- **Lists that help.** Enter continues a list, Tab nests an item, and a click checks a task.
- **Smart paste.** Paste an address over selected text to make a link.
- **Drag to move.** Drag selected text to another place.
- **Frontmatter** is one row with a field count, which opens when you need it.
- **Tables and code blocks inside list items** are drawn at the item's indent. Table rows can be striped.
- **New documents.** Start untitled and save later, with Save As, Revert and Open Recent.

### Code, math, diagrams and HTML

- **Code blocks** are colored by language, with a label and a copy button. An inline hex color shows a square of that color.
- **Math** between `$…$` and `$$…$$` is drawn with KaTeX.
- **Mermaid diagrams** are drawn in place. Resize, zoom and pan them, and see a floating preview while you edit one.
- **Safe HTML.** The tags READMEs use are drawn: centered headers, folds, keyboard keys, images and SVG pictures. No script in a document ever runs.
- **Diagram options.** Diagrams can be centered and drawn in a font of their own, and fit the window when their preview is maximized.

### Other text files

- **Any text file opens,** not only Markdown. Files that aren't text, and files too large to open, are refused with a message.
- **Code files in color.** JSON (with comments), JavaScript, TypeScript, Vue, HTML, CSS, Sass, Less, YAML, TOML, Rust, XML, SVG, shell, PowerShell and SQL are colored out of the box. Which extensions get colors is a setting.
- **About a hundred languages** in fenced code blocks, each loaded the first time a block needs it.
- **Colored Markdown source.** The source view colors the Markdown syntax itself, or stays plain if you prefer.

### Files and tabs

- **Byte-exact saves.** Only what you changed is written. Line endings, encoding and formatting stay as they were.
- **Nothing is lost.** Unsaved text survives closing the app and crashes, untitled tabs included.
- **Outside changes** are picked up. If you also have unsaved edits, Flitmark asks which version to keep.
- **Tabs** can be dragged, pinned and cycled, and show the icon of their file type.
- **Splits.** Divide the window right or down as often as you like. Double-click a tab to maximize its pane.
- **Images open in a tab** of their own.
- **Large files.** Files over 10 MB open as plain source to stay quick, and can be rendered via the dedicated shortcut.
- **Move a tab** to the neighboring pane or into a new split from the keyboard. Splits keep their proportions as panes open and close.
- **One find bar** serves every pane, and panes without focus are dimmed so the active one stands out.

### Folders

- **Sidebar.** Open several folders at once. Create, rename, move and delete files, one or many at a time. Deleted files go to the Recycle Bin.
- **Links follow your files.** Rename or move a file, and Flitmark can update every link that points to it.
- **Git colors.** New, changed and ignored files are colored in the tree, and the status bar shows the branch.
- **Drag and drop** files in from the desktop and out to it, or from the sidebar onto any pane. Open several selected files at once.
- **Permanent delete** for files you don't want in the Recycle Bin. A big delete shows its progress and can be cancelled.
- **A tidy tree.** File-type icons, names and extensions you choose to hide, and the active file shown in the tree.
- **Fast in big folders.** An index of your folders keeps Go to File, link updates and search quick.

### Links and pictures

- **Follow links** with `Ctrl+click`, to a file, a heading or a line. Links to missing files are marked.
- **Back and forward** through the places you have been, across files, with keys or the mouse buttons.
- **File references.** See every link that points to the file you are in (`Shift+F12`).
- **Pictures.** Paste or drop one and it is saved beside your document. Drag its corner to resize it.

### Finding things

- **Go to File** (`Ctrl+P`) finds any file or folder by name, and the **command palette** (`Ctrl+Shift+P`) any command.
- **Find and replace** in a file, and **search** across all open folders, with case, whole word and regular expressions.
- **Outline** of the headings, **go to line**, sticky headings, and a **minimap** of the page.
- **Search results on the scrollbar,** and filters for which files a search looks in.
- **Status bar** with the line and column, the selection, a word count, the line ending, the encoding and the language.

### Look and settings

- **Seven themes:** Dark, Light, Sepia, Monochrome, Onyx, Fjord and Moss. Copy one and change any color, with warnings when the contrast is low.
- **Theme editor** with a live preview. Colors can be shown as hex, RGB, HSL or OKLCH.
- **Interface font and size** of their own, apart from the document's.
- **Eight font presets**, and your own. Pick fonts, sizes and line heights, or use the fonts on your computer.
- **Settings screen** with a search, for everything that can be changed. It writes plain files you can edit yourself.
- **Your own shortcuts,** recorded on the screen or written in `keybindings.json`.
- **Full screen and distraction free** modes, window zoom, and a menu bar that can stay visible or fold away.
- **Full menus.** Eight menus hold the commands, each with an underlined letter for keyboard use.
- **Help menu** with the keyboard shortcuts, the release notes, the open-source licenses, and the folder that holds your settings.

### Installing

- **Installer or portable zip.** The portable version keeps all its data in a folder beside the app.
- **Open from Explorer.** The installer offers to open `.md` and `.markdown` files with Flitmark. No is the default, an app you already picked stays, and uninstalling puts back what was there.
- **Open from the command line.** Give files and folders when you start Flitmark: files open in tabs, folders in the sidebar. A running Flitmark takes them in its own window, and several files opened together from Explorer end up in one window.
- **Copies side by side.** The installed and the portable copy each run as their own app, with their own files.
- **Local files only.** Network paths such as `\\server\share` are refused, because reading one makes Windows contact that server.
- **No account, no telemetry.** Flitmark sends nothing. It goes online only for pictures a document shows from the web, and for pages you open in your browser.
