import type { EditorState, TransactionSpec } from '@codemirror/state'
import {
  BOLD,
  INLINE_CODE,
  insertLink,
  ITALIC,
  shiftHeading,
  shiftSection,
  STRIKETHROUGH,
  toggleBlockquote,
  toggleBulletList,
  toggleInline,
  toggleNumberedList,
  toggleTask,
} from '@/editor/format'
import {
  foldAllSections,
  foldAtCaret,
  hasSectionFolding,
  toggleFoldAtCaret,
  unfoldAllSections,
  unfoldAtCaret,
} from '@/editor/sectionFold'
import { openAbout } from '@/features/about/state'
import { clearRecent } from '@/documents/recent'
import {
  canRevertActive,
  canSaveActive,
  canSaveActiveAs,
  closeAllTabs,
  describe,
  documentOfTab,
  followerOfTab,
  activePaneHasTabs,
  openFromDialog,
  openInActivePane,
  requestCloseTab,
  requestRevert,
  saveActiveDocument,
  saveActiveDocumentAs,
} from '@/documents/store'
import { newUntitledTab } from '@/documents/untitled'
import { canGoBack, canGoForward, goBack, goForward } from '@/documents/history'
import { togglePalette } from '@/features/palette/state'
import { ensureKeybindingsTemplate } from '@/features/keybindings/store'
import { flipSetting, isToggleOn } from '@/features/settings/quick'
import { ensureSettingsTemplate } from '@/features/settings/store'
import { zoomBy, zoomTo } from '@/features/settings/zoom'
import { showOutline } from '@/features/outline/store'
import { canCopyActiveHeadingLink, copyHeadingLink } from '@/features/outline/copyLink'
import { showSearch } from '@/features/search/store'
import { focusTree, openFolderDialog } from '@/features/tree/store'
import { ZOOM_DEFAULT } from '@/lib/zoom'
import { getHost } from '@/platform'
import { toggleMenu } from '@/shell/menuState'
import { reportError } from '@/shell/toasts'
import { registerCommand, removeCommand } from './commands'
import { EDIT_COMMAND_IDS, registerEditCommands } from './editCommands'
import { canFind, openFind, stepFind } from './find'
import { findPane } from './splitTree'
import {
  canMoveActiveTab,
  moveActiveTab,
  openSettingsTab,
  splitActivePane,
  tabRecord,
  tabView,
  workbenchLayout,
} from './store'
import { switcherView, toggleRaw, toggleReading, toggleRenderedTab } from './viewMode'
import { showSidebar, sidebarVisible, toggleSidebar } from './sidebar'
import { isFullscreen, isZen, toggleFullScreen, toggleZenMode } from './windowMode'
import { canCycleTabs, cycleTabs, stepTabs } from './tabCycle'
import { devtoolsShown, toggleDevtools } from './devtools'
import { devtoolsAvailable } from '@/lib/buildKind'
import {
  canRenameHeading,
  isEditorFocused,
  openRenameHeading,
} from '@/features/headingRename/store'
import { activeTabId, findTabReferences, renameTab, tabMenuState, tabPath } from './tabMenu'

export const COMMAND_IDS = {
  newFile: 'file.new',
  open: 'file.open',
  openFolder: 'file.openFolder',
  quickOpen: 'file.quickOpen',
  commandPalette: 'view.commandPalette',
  save: 'file.save',
  saveAs: 'file.saveAs',
  revert: 'file.revert',
  rename: 'file.rename',
  renameHeading: 'edit.renameHeading',
  findReferences: 'file.findReferences',
  clearRecent: 'file.clearRecent',
  find: 'edit.find',
  replace: 'edit.replace',
  findNext: 'edit.findNext',
  findPrevious: 'edit.findPrevious',
  findInFolders: 'edit.findInFolders',
  showOutline: 'view.showOutline',
  splitRight: 'workbench.splitRight',
  splitDown: 'workbench.splitDown',
  moveTabLeft: 'workbench.moveTabLeft',
  moveTabRight: 'workbench.moveTabRight',
  moveTabUp: 'workbench.moveTabUp',
  moveTabDown: 'workbench.moveTabDown',
  closeTab: 'workbench.closeTab',
  closeAll: 'workbench.closeAll',
  cycleTabs: 'workbench.cycleTabs',
  cycleTabsBack: 'workbench.cycleTabsBack',
  nextTab: 'workbench.nextTab',
  previousTab: 'workbench.previousTab',
  toggleSidebar: 'view.toggleSidebar',
  toggleFullScreen: 'view.toggleFullScreen',
  toggleZenMode: 'view.toggleZenMode',
  focusSidebar: 'view.focusSidebar',
  toggleRawSource: 'view.toggleRawSource',
  toggleReadingView: 'view.toggleReadingView',
  toggleWordWrap: 'view.toggleWordWrap',
  toggleLineNumbers: 'view.toggleLineNumbers',
  toggleStickyHeadings: 'view.toggleStickyHeadings',
  toggleMinimap: 'view.toggleMinimap',
  toggleMath: 'view.toggleMath',
  toggleMermaid: 'view.toggleMermaid',
  toggleMermaidLivePreview: 'view.toggleMermaidLivePreview',
  toggleCenterDiagrams: 'view.toggleCenterDiagrams',
  toggleHtml: 'view.toggleHtml',
  toggleContentWidth: 'view.toggleContentWidth',
  toggleAutoReveal: 'view.toggleAutoReveal',
  fold: 'view.fold',
  unfold: 'view.unfold',
  toggleFold: 'view.toggleFold',
  foldAll: 'view.foldAll',
  unfoldAll: 'view.unfoldAll',
  switchTheme: 'view.switchTheme',
  zoomIn: 'view.zoomIn',
  zoomOut: 'view.zoomOut',
  zoomReset: 'view.zoomReset',
  back: 'navigate.back',
  forward: 'navigate.forward',
  goToLine: 'navigate.goToLine',
  goToHeading: 'navigate.goToHeading',
  goToWorkspaceHeading: 'navigate.goToWorkspaceHeading',
  copyHeadingLink: 'navigate.copyHeadingLink',
  copyRelativeHeadingLink: 'navigate.copyRelativeHeadingLink',
  bold: 'format.bold',
  italic: 'format.italic',
  link: 'format.link',
  inlineCode: 'format.inlineCode',
  strikethrough: 'format.strikethrough',
  headingUp: 'format.headingUp',
  headingDown: 'format.headingDown',
  raiseSection: 'format.raiseSection',
  lowerSection: 'format.lowerSection',
  toggleTask: 'format.toggleTask',
  toggleBulletList: 'format.toggleBulletList',
  toggleNumberedList: 'format.toggleNumberedList',
  toggleBlockquote: 'format.toggleBlockquote',
  toggleDevtools: 'tools.toggleDevtools',
  openMenu: 'app.openMenu',
  openSettings: 'tools.openSettings',
  openSettingsFile: 'tools.openSettingsFile',
  openKeybindingsFile: 'tools.openKeybindingsFile',
  keyboardShortcuts: 'help.keyboardShortcuts',
  releaseNotes: 'help.releaseNotes',
  openConfigFolder: 'help.openConfigFolder',
  about: 'help.about',
  exit: 'app.exit',
  ...EDIT_COMMAND_IDS,
} as const

/** The active tab of the active pane, or null when there is none. */
function activeTab(): string | null {
  const layout = workbenchLayout.value
  return findPane(layout, layout.activePane)?.activeTab ?? null
}

/** A format command: computes the change on the active tab's state and makes it there. */
function formatActive(make: (state: EditorState) => TransactionSpec | null): () => void {
  return () => {
    const tab = activeTab()
    const follower = tab === null ? undefined : followerOfTab(tab)
    if (follower === undefined) return
    const spec = make(follower.state)
    if (spec !== null) follower.dispatch(spec)
  }
}

const hasTab = (): boolean => activeTab() !== null

const canFoldActive = (): boolean => {
  const tab = activeTab()
  const follower = tab === null ? undefined : followerOfTab(tab)
  return follower !== undefined && hasSectionFolding(follower.state)
}

/** The format commands, with the shortcuts the owner chose (Phase 5 decisions). */
const FORMATS = [
  {
    id: COMMAND_IDS.bold,
    title: 'Bold',
    description: 'Wraps or unwraps the selection or word at the caret in bold markers (**text**).',
    keybinding: 'Mod+B',
    make: (s: EditorState) => toggleInline(s, BOLD),
  },
  {
    id: COMMAND_IDS.italic,
    title: 'Italic',
    description: 'Wraps or unwraps the selection or word at the caret in italic markers (*text*).',
    keybinding: 'Mod+I',
    make: (s: EditorState) => toggleInline(s, ITALIC),
  },
  {
    id: COMMAND_IDS.link,
    title: 'Insert Link',
    description: 'Inserts a Markdown link around the selection or at the caret.',
    keybinding: 'Mod+K',
    make: insertLink,
  },
  {
    id: COMMAND_IDS.inlineCode,
    title: 'Inline Code',
    description: 'Wraps or unwraps the selection or word at the caret in inline code backticks.',
    keybinding: 'Mod+`',
    make: (s: EditorState) => toggleInline(s, INLINE_CODE),
  },
  {
    id: COMMAND_IDS.strikethrough,
    title: 'Strikethrough',
    description:
      'Wraps or unwraps the selection or word at the caret in strikethrough markers (~~text~~).',
    keybinding: 'Alt+Shift+5',
    make: (s: EditorState) => toggleInline(s, STRIKETHROUGH),
  },
  {
    id: COMMAND_IDS.headingUp,
    title: 'Raise Heading',
    description:
      'Promotes the current line to a higher heading level (or turns a paragraph into a heading).',
    keybinding: 'Mod+Shift+ArrowUp',
    make: (s: EditorState) => shiftHeading(s, 'raise'),
  },
  {
    id: COMMAND_IDS.headingDown,
    title: 'Lower Heading',
    description:
      'Demotes the current heading by one level (or removes heading markers on a paragraph).',
    keybinding: 'Mod+Shift+ArrowDown',
    make: (s: EditorState) => shiftHeading(s, 'lower'),
  },
  {
    id: COMMAND_IDS.raiseSection,
    title: 'Raise Heading Subtree',
    description:
      'Promotes the heading at the caret together with every descendant heading in its section.',
    keybinding: undefined,
    make: (s: EditorState) => shiftSection(s, 'raise'),
  },
  {
    id: COMMAND_IDS.lowerSection,
    title: 'Lower Heading Subtree',
    description:
      'Demotes the heading at the caret together with every descendant heading in its section.',
    keybinding: undefined,
    make: (s: EditorState) => shiftSection(s, 'lower'),
  },
  {
    id: COMMAND_IDS.toggleTask,
    title: 'Toggle Task',
    description:
      'Flips a task checkbox between unchecked and checked, or turns the current line into a task.',
    keybinding: 'Mod+L',
    make: toggleTask,
  },
  {
    id: COMMAND_IDS.toggleBulletList,
    title: 'Toggle Bullet List',
    description: 'Toggles bullet list markers (- ) on the current line or selected lines.',
    keybinding: 'Mod+Shift+8',
    make: toggleBulletList,
  },
  {
    id: COMMAND_IDS.toggleNumberedList,
    title: 'Toggle Numbered List',
    description: 'Toggles numbered list markers (1. ) on the current line or selected lines.',
    keybinding: 'Mod+Shift+7',
    make: toggleNumberedList,
  },
  {
    id: COMMAND_IDS.toggleBlockquote,
    title: 'Toggle Blockquote',
    description: 'Toggles blockquote markers (> ) on the current line or selected lines.',
    keybinding: 'Mod+Shift+9',
    make: toggleBlockquote,
  },
] as const

/**
 * Registers the built-in commands with their default shortcuts and returns a function that removes
 * them. Anything already registered under these ids is replaced, because hot reload in development
 * mounts the new shell before the old one has removed its commands.
 *
 * The shortcuts avoid Ctrl+Alt with a key that types something, since many Windows layouts send
 * Ctrl+Alt for AltGr. The arrows (move tab) type nothing, and neither do the comma and period on a
 * US or German layout (Back and Forward; they carry < and > on a US keyboard). Ctrl+B, Ctrl+I,
 * Ctrl+K and Ctrl+` are the format commands (P5-T4); the owner chose them, and the keys the editor
 * also uses are taken out of its keymap (`APP_KEYS`).
 */
export function registerDefaultCommands(): () => void {
  for (const id of Object.values(COMMAND_IDS)) removeCommand(id)
  const disposers = [
    registerEditCommands(),
    registerCommand({
      id: COMMAND_IDS.newFile,
      group: 'File',
      title: 'New File',
      description: 'Opens a new untitled Markdown tab in the active pane.',
      keybinding: 'Mod+N',
      run: newUntitledTab,
    }),
    registerCommand({
      id: COMMAND_IDS.open,
      group: 'File',
      title: 'Open...',
      description: 'Shows the file dialog to open one or more files in tabs.',
      keybinding: 'Mod+O',
      run: openFromDialog,
    }),
    registerCommand({
      id: COMMAND_IDS.openFolder,
      group: 'File',
      title: 'Open Folder...',
      description: 'Shows the folder dialog and adds the chosen folder to the sidebar.',
      keybinding: 'Mod+Shift+O',
      run: openFolderDialog,
    }),
    registerCommand({
      id: COMMAND_IDS.quickOpen,
      group: 'File',
      title: 'Go to File...',
      description: 'Opens the quick file switcher to jump to any file in your workspace folders.',
      keybinding: 'Mod+P',
      run: () => {
        togglePalette('files')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.commandPalette,
      group: 'View',
      title: 'Show Command Palette...',
      menuTitle: 'Command Palette...',
      description: 'Opens the searchable list of all commands and actions.',
      keybinding: 'Mod+Shift+P',
      run: () => {
        togglePalette('commands')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.save,
      group: 'File',
      title: 'Save',
      description: 'Saves the active document to disk (or opens Save As for an untitled tab).',
      keybinding: 'Mod+S',
      // Disabled when there is nothing to write, but the key is still taken from the page.
      enabled: canSaveActive,
      run: saveActiveDocument,
    }),
    registerCommand({
      id: COMMAND_IDS.saveAs,
      group: 'File',
      title: 'Save As...',
      description: 'Saves the active document under a new file name or location.',
      keybinding: 'Mod+Shift+S',
      enabled: canSaveActiveAs,
      run: saveActiveDocumentAs,
    }),
    registerCommand({
      id: COMMAND_IDS.revert,
      group: 'File',
      title: 'Revert File',
      description: 'Discards unsaved edits and reloads the active file from disk.',
      enabled: canRevertActive,
      run: requestRevert,
    }),
    registerCommand({
      id: COMMAND_IDS.rename,
      group: 'File',
      title: 'Rename...',
      description: 'Renames the heading at the caret, or the active file in the sidebar.',
      keybinding: 'F2',
      // On a Markdown heading line in the editor, F2 refactors the heading and its `#slug` links;
      // everywhere else, it renames the active file in the sidebar as before.
      enabled: () => {
        if (isEditorFocused() && canRenameHeading()) return true
        const tab = activeTabId()
        return tab !== null && tabMenuState(tab).canRename
      },
      run: async () => {
        if (isEditorFocused() && canRenameHeading()) {
          await openRenameHeading()
          return
        }
        const tab = activeTabId()
        if (tab !== null) await renameTab(tab)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.renameHeading,
      group: 'Edit',
      title: 'Rename Heading...',
      description: 'Renames the Markdown heading at the caret and updates matching #anchor links.',
      enabled: () => canRenameHeading(),
      run: async () => {
        await openRenameHeading()
      },
    }),
    registerCommand({
      id: COMMAND_IDS.openMenu,
      group: 'App',
      title: 'Open Menu',
      description: 'Opens or closes the application menu bar starting on the File menu.',
      keybinding: 'Mod+.',
      // The title bar's menu, with the keys it holds: Arrow keys move, Enter picks, Escape closes.
      run: toggleMenu,
    }),
    registerCommand({
      id: COMMAND_IDS.openSettings,
      group: 'App',
      title: 'Open Settings',
      menuTitle: 'Settings',
      description: 'Opens the Settings tab to configure appearance, editor, themes, and shortcuts.',
      keybinding: 'Mod+,',
      // There is one Settings tab; a second run shows that one (ISC-343).
      run: () => {
        openSettingsTab()
      },
    }),
    registerCommand({
      id: COMMAND_IDS.openSettingsFile,
      group: 'App',
      title: 'Open settings.json',
      menuTitle: 'settings.json',
      description: 'Opens your raw settings.json configuration file in a tab for direct editing.',
      run: async () => {
        try {
          // Rust makes the file if it is missing and grants that one path; a file that holds
          // nothing becomes the commented template first, so it shows what can be added.
          const path = await (await getHost()).settingsFile()
          await ensureSettingsTemplate()
          await openInActivePane(path)
        } catch (error) {
          reportError(`Could not open settings.json: ${describe(error)}`)
        }
      },
    }),
    registerCommand({
      id: COMMAND_IDS.keyboardShortcuts,
      group: 'Help',
      title: 'Keyboard Shortcuts',
      description: 'Opens the Keyboard category of Settings to view and customize shortcuts.',
      // The Keyboard page of Settings lists every shortcut and changes them.
      run: () => {
        openSettingsTab('keyboard')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.releaseNotes,
      group: 'Help',
      title: 'Release Notes',
      description: 'Opens the list of releases on GitHub, with what changed in each version.',
      run: async () => {
        try {
          await (await getHost()).openReleaseNotes()
        } catch (error) {
          reportError(`Could not open the release notes: ${describe(error)}`)
        }
      },
    }),
    registerCommand({
      id: COMMAND_IDS.openConfigFolder,
      group: 'Help',
      title: 'Open Config Folder',
      description:
        'Opens the folder holding settings, themes, and keybindings in your file manager.',
      run: async () => {
        try {
          // Rust makes settings.json first when it is missing, so the folder is there to show.
          await (await getHost()).openConfigFolder()
        } catch (error) {
          reportError(`Could not open the config folder: ${describe(error)}`)
        }
      },
    }),
    registerCommand({
      id: COMMAND_IDS.about,
      group: 'Help',
      title: 'About Flitmark',
      description: 'Shows app version, license details, and third-party open-source credits.',
      run: openAbout,
    }),
    registerCommand({
      id: COMMAND_IDS.openKeybindingsFile,
      group: 'App',
      title: 'Open keybindings.json',
      menuTitle: 'keybindings.json',
      description: 'Opens your keybindings.json file in a tab to inspect or edit custom shortcuts.',
      keybinding: 'Mod+Shift+K',
      run: async () => {
        try {
          // Rust makes the file if it is missing and grants that one path; a file that holds
          // nothing becomes the commented template first, so it shows every command.
          const path = await (await getHost()).keybindingsFile()
          await ensureKeybindingsTemplate()
          await openInActivePane(path)
        } catch (error) {
          reportError(`Could not open keybindings.json: ${describe(error)}`)
        }
      },
    }),
    // A production build has no developer tools, so no command, menu item, palette row or shortcut.
    ...(devtoolsAvailable()
      ? [
          registerCommand({
            id: COMMAND_IDS.toggleDevtools,
            group: 'App',
            title: 'Toggle Developer Tools',
            menuTitle: 'Developer Tools',
            description: 'Opens or closes the built-in webview developer tools window.',
            keybinding: 'F12',
            // On while the window is open. It moves the `devtools` setting, which lets the window open, along with it.
            state: devtoolsShown,
            run: toggleDevtools,
          }),
        ]
      : []),
    registerCommand({
      id: COMMAND_IDS.toggleWordWrap,
      group: 'View',
      title: 'Toggle Word Wrap',
      menuTitle: 'Word Wrap',
      description:
        'Switches between wrapping long lines inside the pane and scrolling horizontally.',
      state: () => isToggleOn('editor.wordWrap'),
      run: async () => {
        await flipSetting('editor.wordWrap')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleLineNumbers,
      group: 'View',
      title: 'Toggle Line Numbers',
      menuTitle: 'Line Numbers',
      description: 'Shows or hides line numbers in the editor gutter.',
      state: () => isToggleOn('editor.lineNumbers'),
      run: async () => {
        await flipSetting('editor.lineNumbers')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleMinimap,
      group: 'View',
      title: 'Toggle Minimap',
      menuTitle: 'Minimap',
      description: 'Shows or hides the scaled document overview beside the scrollbar.',
      state: () => isToggleOn('editor.minimap'),
      run: async () => {
        await flipSetting('editor.minimap')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleMath,
      group: 'View',
      title: 'Toggle Math',
      menuTitle: 'Math',
      description: 'Turns LaTeX math rendering on or off in Live Preview and Reading view.',
      state: () => isToggleOn('editor.math'),
      run: async () => {
        await flipSetting('editor.math')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleMermaid,
      group: 'View',
      title: 'Toggle Mermaid',
      menuTitle: 'Mermaid',
      description: 'Turns Mermaid diagram rendering on or off in Live Preview and Reading view.',
      state: () => isToggleOn('editor.mermaid'),
      run: async () => {
        await flipSetting('editor.mermaid')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleMermaidLivePreview,
      group: 'View',
      title: 'Toggle Mermaid Live Preview',
      menuTitle: 'Mermaid Live Preview',
      description:
        'Shows or hides the floating preview panel while editing a Mermaid diagram block.',
      state: () => isToggleOn('editor.mermaidLivePreview'),
      run: async () => {
        await flipSetting('editor.mermaidLivePreview')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleCenterDiagrams,
      group: 'View',
      title: 'Toggle Center Diagrams',
      menuTitle: 'Center Diagrams',
      description: 'Centers rendered Mermaid diagrams horizontally or aligns them with the text.',
      state: () => isToggleOn('editor.centerDiagrams'),
      run: async () => {
        await flipSetting('editor.centerDiagrams')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleHtml,
      group: 'View',
      title: 'Toggle HTML',
      menuTitle: 'HTML',
      description: 'Turns safe inline and block HTML rendering on or off in Markdown documents.',
      state: () => isToggleOn('editor.html'),
      run: async () => {
        await flipSetting('editor.html')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleStickyHeadings,
      group: 'View',
      title: 'Toggle Sticky Headings',
      menuTitle: 'Sticky Headings',
      description: 'Pins the current section headings at the top of the editor while scrolling.',
      state: () => isToggleOn('editor.stickyHeadings'),
      run: async () => {
        await flipSetting('editor.stickyHeadings')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleContentWidth,
      group: 'View',
      title: 'Toggle Limit Content Width',
      menuTitle: 'Limit Content Width',
      description: 'Switches between a centered readable column and using the full pane width.',
      keybinding: 'Alt+Shift+W',
      // `editor.limitContentWidth`: a readable centered column, or the whole width of the tab.
      state: () => isToggleOn('editor.limitContentWidth'),
      run: async () => {
        await flipSetting('editor.limitContentWidth')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleAutoReveal,
      group: 'View',
      // The words of the setting's label, in its order, so a search for either finds it.
      title: 'Toggle Reveal Active File in Sidebar',
      menuTitle: 'Reveal Active File',
      description:
        'Automatically expands and highlights the active file in the sidebar folder tree.',
      state: () => isToggleOn('workspace.autoReveal'),
      run: async () => {
        await flipSetting('workspace.autoReveal')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.fold,
      group: 'View',
      title: 'Fold Section',
      menuTitle: 'Fold',
      description: 'Collapses the heading section or fenced code block at the caret.',
      keybinding: 'Mod+Shift+[',
      enabled: canFoldActive,
      run: formatActive(foldAtCaret),
    }),
    registerCommand({
      id: COMMAND_IDS.unfold,
      group: 'View',
      title: 'Unfold Section',
      menuTitle: 'Unfold',
      description: 'Expands the collapsed heading section or fenced code block at the caret.',
      keybinding: 'Mod+Shift+]',
      enabled: canFoldActive,
      run: formatActive(unfoldAtCaret),
    }),
    registerCommand({
      id: COMMAND_IDS.toggleFold,
      group: 'View',
      title: 'Toggle Fold',
      description: 'Toggles folding on the heading section or fenced code block at the caret.',
      enabled: canFoldActive,
      run: formatActive(toggleFoldAtCaret),
    }),
    registerCommand({
      id: COMMAND_IDS.foldAll,
      group: 'View',
      title: 'Fold All',
      description:
        'Collapses every foldable heading section and fenced code block in the document.',
      enabled: canFoldActive,
      run: formatActive(foldAllSections),
    }),
    registerCommand({
      id: COMMAND_IDS.unfoldAll,
      group: 'View',
      title: 'Unfold All',
      description: 'Expands every collapsed heading section and fenced code block in the document.',
      enabled: canFoldActive,
      run: formatActive(unfoldAllSections),
    }),
    registerCommand({
      id: COMMAND_IDS.zoomIn,
      group: 'View',
      title: 'Zoom In',
      description: 'Increases the zoom level of the entire application window.',
      // Ctrl+plus and the numpad plus work too (`zoomAliasCommand` in keyboard.ts).
      keybinding: 'Mod+=',
      run: async () => {
        await zoomBy(1)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.zoomOut,
      group: 'View',
      title: 'Zoom Out',
      description: 'Decreases the zoom level of the entire application window.',
      keybinding: 'Mod+-',
      run: async () => {
        await zoomBy(-1)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.zoomReset,
      group: 'View',
      title: 'Reset Zoom',
      description: 'Resets the application window zoom back to 100%.',
      keybinding: 'Mod+0',
      run: async () => {
        await zoomTo(ZOOM_DEFAULT)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.switchTheme,
      group: 'View',
      title: 'Switch Theme',
      menuTitle: 'Switch Theme...',
      description: 'Opens the theme picker to switch between built-in and custom color themes.',
      keybinding: 'Mod+T',
      // A pick list of the themes there are; choosing one writes `theme` (features/palette). The key
      // closes the list again.
      run: () => {
        togglePalette('themes')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.findReferences,
      group: 'File',
      title: 'Find File References',
      description:
        'Lists every Markdown link across your open folders that points to the active file.',
      keybinding: 'Shift+F12',
      enabled: () => {
        const tab = activeTabId()
        return tab !== null && tabPath(tab) !== null
      },
      run: () => {
        const tab = activeTabId()
        return tab === null ? undefined : findTabReferences(tab)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.find,
      group: 'Find',
      title: 'Find...',
      description: 'Opens the Find bar to search text in the active pane.',
      keybinding: 'Mod+F',
      // The key is taken from the page even with nothing to search, so the browser's own find never opens.
      enabled: canFind,
      run: () => {
        openFind(false)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.replace,
      group: 'Find',
      title: 'Replace...',
      description: 'Opens the Find and Replace bar to search and replace text in the active pane.',
      keybinding: 'Mod+H',
      enabled: canFind,
      run: () => {
        openFind(true)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.findNext,
      group: 'Find',
      title: 'Find Next',
      description: 'Jumps to the next match for the current Find query.',
      keybinding: 'F3',
      enabled: canFind,
      run: () => {
        stepFind('next')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.findPrevious,
      group: 'Find',
      title: 'Find Previous',
      description: 'Jumps to the previous match for the current Find query.',
      keybinding: 'Shift+F3',
      enabled: canFind,
      run: () => {
        stepFind('previous')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.goToLine,
      group: 'Tabs & Navigation',
      title: 'Go to Line...',
      description: 'Opens the line jumper to move the caret to a line number in the active file.',
      keybinding: 'Mod+G',
      // Off for an image or the Settings tab. The tabs Find can search are the ones with lines.
      enabled: canFind,
      run: () => {
        togglePalette('line')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.goToHeading,
      group: 'Tabs & Navigation',
      title: 'Go to Heading in File...',
      menuTitle: 'Go to Heading...',
      description: 'Opens a quick picker to jump to any heading in the active Markdown file.',
      enabled: () => {
        const tab = activeTab()
        return tab !== null && tabRecord(tab)?.kind === 'markdown'
      },
      run: () => {
        togglePalette('fileHeadings')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.goToWorkspaceHeading,
      group: 'Tabs & Navigation',
      title: 'Go to Heading in Workspace...',
      description: 'Searches and jumps to any Markdown heading across open workspace folders.',
      run: () => {
        togglePalette('workspaceHeadings')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.copyHeadingLink,
      group: 'Tabs & Navigation',
      title: 'Copy Link to Heading',
      description: 'Copies a Markdown anchor link ([Heading](#slug)) for the current heading.',
      enabled: canCopyActiveHeadingLink,
      run: async () => {
        await copyHeadingLink({ relative: false })
      },
    }),
    registerCommand({
      id: COMMAND_IDS.copyRelativeHeadingLink,
      group: 'Tabs & Navigation',
      title: 'Copy Relative Link to Heading',
      description:
        'Copies a Markdown link with relative file path ([Heading](path.md#slug)) for the current heading.',
      enabled: canCopyActiveHeadingLink,
      run: async () => {
        await copyHeadingLink({ relative: true })
      },
    }),
    registerCommand({
      id: COMMAND_IDS.clearRecent,
      group: 'File',
      title: 'Clear Recent',
      description: 'Clears the list of recently opened files and folders.',
      run: clearRecent,
    }),
    registerCommand({
      id: COMMAND_IDS.splitRight,
      group: 'Tabs & Navigation',
      title: 'Split Right',
      description: 'Opens a new pane beside the active pane with a linked view of the active tab.',
      keybinding: 'Alt+Shift+2',
      run: () => {
        splitActivePane('row')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.splitDown,
      group: 'Tabs & Navigation',
      title: 'Split Down',
      description: 'Opens a new pane below the active pane with a linked view of the active tab.',
      keybinding: 'Alt+Shift+8',
      run: () => {
        splitActivePane('column')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.moveTabLeft,
      group: 'Tabs & Navigation',
      title: 'Move Tab Left',
      menuTitle: 'Left',
      description: 'Moves the active tab into the pane to the left, or creates a new split there.',
      keybinding: 'Mod+Alt+ArrowLeft',
      enabled: () => canMoveActiveTab('left'),
      run: () => {
        moveActiveTab('left')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.moveTabRight,
      group: 'Tabs & Navigation',
      title: 'Move Tab Right',
      menuTitle: 'Right',
      description: 'Moves the active tab into the pane to the right, or creates a new split there.',
      keybinding: 'Mod+Alt+ArrowRight',
      enabled: () => canMoveActiveTab('right'),
      run: () => {
        moveActiveTab('right')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.moveTabUp,
      group: 'Tabs & Navigation',
      title: 'Move Tab Up',
      menuTitle: 'Up',
      description: 'Moves the active tab into the pane above, or creates a new split there.',
      keybinding: 'Mod+Alt+ArrowUp',
      enabled: () => canMoveActiveTab('up'),
      run: () => {
        moveActiveTab('up')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.moveTabDown,
      group: 'Tabs & Navigation',
      title: 'Move Tab Down',
      menuTitle: 'Down',
      description: 'Moves the active tab into the pane below, or creates a new split there.',
      keybinding: 'Mod+Alt+ArrowDown',
      enabled: () => canMoveActiveTab('down'),
      run: () => {
        moveActiveTab('down')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.closeTab,
      group: 'Tabs & Navigation',
      title: 'Close Tab',
      description: 'Closes the active tab in the focused pane.',
      keybinding: 'Mod+W',
      enabled: () => activeTab() !== null,
      run: () => {
        const tab = activeTab()
        if (tab !== null) requestCloseTab(tab)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.closeAll,
      group: 'Tabs & Navigation',
      title: 'Close All',
      description: 'Closes every unpinned tab in the focused pane.',
      keybinding: 'Mod+Shift+W',
      enabled: activePaneHasTabs,
      run: async () => {
        await closeAllTabs()
      },
    }),
    registerCommand({
      id: COMMAND_IDS.cycleTabs,
      group: 'Tabs & Navigation',
      title: 'Cycle Tabs',
      description: 'Cycles forward through open tabs in the focused pane.',
      // Opens the tab list of the focused pane with the next tab marked; each press moves the mark
      // and letting go of Ctrl switches. From the palette there is no key to let go of, so it just
      // switches to the next tab.
      keybinding: 'Mod+Tab',
      enabled: canCycleTabs,
      run: () => {
        cycleTabs('next')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.cycleTabsBack,
      group: 'Tabs & Navigation',
      title: 'Cycle Tabs Backward',
      description: 'Cycles backward through open tabs in the focused pane.',
      keybinding: 'Mod+Shift+Tab',
      enabled: canCycleTabs,
      run: () => {
        cycleTabs('previous')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.nextTab,
      group: 'Tabs & Navigation',
      title: 'Next Tab',
      description: 'Switches immediately to the next tab in strip order.',
      keybinding: 'Mod+PageDown',
      enabled: canCycleTabs,
      run: () => {
        stepTabs('next')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.previousTab,
      group: 'Tabs & Navigation',
      title: 'Previous Tab',
      description: 'Switches immediately to the previous tab in strip order.',
      keybinding: 'Mod+PageUp',
      enabled: canCycleTabs,
      run: () => {
        stepTabs('previous')
      },
    }),
    registerCommand({
      id: COMMAND_IDS.findInFolders,
      group: 'Find',
      title: 'Search in Folders...',
      description: 'Opens the sidebar Search panel to search across files in the workspace.',
      keybinding: 'Mod+Shift+F',
      // The query box takes focus; the selected line of the editor, if any, is the query.
      run: showSearch,
    }),
    registerCommand({
      id: COMMAND_IDS.showOutline,
      group: 'View',
      title: 'Show Outline',
      menuTitle: 'Outline',
      description: 'Opens and focuses the document headings outline in the sidebar.',
      keybinding: 'Mod+Shift+L',
      // The list takes focus, so the arrow keys move through the headings at once.
      run: showOutline,
    }),
    registerCommand({
      id: COMMAND_IDS.toggleSidebar,
      group: 'View',
      title: 'Toggle Sidebar',
      menuTitle: 'Sidebar',
      description: 'Shows or hides the sidebar panel.',
      keybinding: 'Mod+Shift+B',
      state: () => sidebarVisible.value,
      run: toggleSidebar,
    }),
    registerCommand({
      id: COMMAND_IDS.toggleFullScreen,
      group: 'View',
      title: 'Toggle Full Screen',
      menuTitle: 'Full Screen',
      description: 'Enters or exits Full Screen mode, hiding the window title bar.',
      keybinding: 'F11',
      state: () => isFullscreen.value,
      run: () => toggleFullScreen(),
    }),
    registerCommand({
      id: COMMAND_IDS.toggleZenMode,
      group: 'View',
      title: 'Toggle Distraction Free Mode',
      menuTitle: 'Distraction Free Mode',
      description: 'Enters or exits Distraction Free (Zen) mode, hiding chrome and tab strips.',
      keybinding: 'Shift+F11',
      state: () => isZen.value,
      run: () => toggleZenMode(),
    }),
    registerCommand({
      id: COMMAND_IDS.focusSidebar,
      group: 'View',
      title: 'Focus Sidebar',
      description: 'Shows the Folders sidebar panel and moves keyboard focus to the file tree.',
      keybinding: 'Mod+Shift+E',
      // The tree is in the Folders panel; show that panel, and the sidebar if it was hidden.
      run: () => {
        showSidebar('folders')
        focusTree()
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleRawSource,
      group: 'View',
      title: 'Toggle Raw Source',
      menuTitle: 'Raw Source',
      description: 'Switches the active Markdown tab between Live Preview and raw Source view.',
      keybinding: 'Mod+E',
      // The view belongs to the active tab, and only a Markdown tab has one.
      enabled: () => {
        const tab = activeTab()
        return tab !== null && tabRecord(tab)?.kind === 'markdown'
      },
      // On while the tab shows its source; a tab above the size limit that is not rendered yet
      // counts as source, as in the view switcher.
      state: () => {
        const tab = activeTab()
        return tab !== null && switcherView(tab) === 'source'
      },
      // On a file above the size limit it is the tab that turns: source or, on request, rendered.
      run: () => {
        const tab = activeTab()
        if (tab !== null && documentOfTab(tab)?.renderable === true) {
          toggleRenderedTab(tab)
        } else if (tab !== null) {
          toggleRaw(tab)
        }
      },
    }),
    registerCommand({
      id: COMMAND_IDS.toggleReadingView,
      group: 'View',
      title: 'Toggle Reading View',
      menuTitle: 'Reading View',
      description: 'Switches the active Markdown tab between editing and read-only Reading view.',
      // Ctrl+R was the browser's reload; the web view's own keys are off (P9.1-T2) and a bound key
      // is taken from the page even where the command is disabled.
      keybinding: 'Mod+R',
      // The view belongs to the active tab, and only a Markdown tab has one.
      enabled: () => {
        const tab = activeTab()
        return tab !== null && tabRecord(tab)?.kind === 'markdown'
      },
      state: () => {
        const tab = activeTab()
        return tab !== null && tabView(tab) === 'reading'
      },
      run: () => {
        const tab = activeTab()
        if (tab !== null) toggleReading(tab)
      },
    }),
    registerCommand({
      id: COMMAND_IDS.back,
      group: 'Tabs & Navigation',
      title: 'Go Back',
      menuTitle: 'Back',
      description: 'Navigates backward to your previous cursor location or tab.',
      keybinding: 'Mod+Alt+,',
      enabled: canGoBack,
      run: async () => {
        await goBack()
      },
    }),
    registerCommand({
      id: COMMAND_IDS.forward,
      group: 'Tabs & Navigation',
      title: 'Go Forward',
      menuTitle: 'Forward',
      description: 'Navigates forward in your cursor and tab history.',
      keybinding: 'Mod+Alt+.',
      enabled: canGoForward,
      run: async () => {
        await goForward()
      },
    }),
    ...FORMATS.map((format) =>
      registerCommand({
        id: format.id,
        group: 'Formatting',
        title: format.title,
        description: format.description,
        ...(format.keybinding === undefined ? {} : { keybinding: format.keybinding }),
        enabled: hasTab,
        run: formatActive(format.make),
      }),
    ),
    registerCommand({
      id: COMMAND_IDS.exit,
      group: 'App',
      title: 'Exit',
      description: 'Saves the current session and closes Flitmark.',
      run: async () => {
        await (await getHost()).windowControls.close()
      },
    }),
  ]
  return () => {
    for (const dispose of disposers) dispose()
  }
}
