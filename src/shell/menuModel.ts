import { openRecentFile, openRecentFolder, recentLists } from '@/documents/recent'
import { commandState, getCommand, isCommandEnabled, shortcutLabel } from '@/workbench/commands'
import { COMMAND_IDS } from '@/workbench/defaultCommands'
import { detectPlatform, type Platform } from '@/workbench/keybinding'

/**
 * The menu bar: eight menus, each a list of items, separators and two submenus. This module only
 * says what the menus hold and in which order. Labels, shortcuts, enabled and checked state are read
 * from the command registry each time the model is built, so a rebind or a changed setting shows at
 * once (ISC-1360). The bar itself is drawn in T51.
 */

/** Where a letter that picks a menu or an item sits in its label. */
export interface Mnemonic {
  /** The letter, lowercase. */
  readonly letter: string
  /** Its index in the label: the character that is drawn underlined. */
  readonly at: number
}

/**
 * One selectable line. An item's `id` is a command id: the menu runs it with `runCommand`. An item
 * with a `run` of its own (a recent file) runs that instead.
 */
export interface MenuItem {
  readonly kind: 'item'
  readonly id: string
  readonly label: string
  readonly mnemonic?: Mnemonic
  readonly shortcut?: string
  /** Smaller text after the label, such as the folder of a recent file. */
  readonly detail?: string
  /** A tooltip for the row, such as the whole path of a recent file. */
  readonly hint?: string
  readonly disabled?: boolean
  /** For a toggle: whether it is on, shown as a checkmark. Absent for every other item. */
  readonly checked?: boolean
  readonly run?: () => Promise<void>
}

/** A line inside a submenu that names the group below it. */
export interface HeadingEntry {
  readonly kind: 'heading'
  readonly label: string
}

export interface SeparatorEntry {
  readonly kind: 'separator'
}

export interface SubmenuEntry {
  readonly kind: 'submenu'
  readonly label: string
  readonly mnemonic?: Mnemonic
  readonly items: readonly MenuEntry[]
}

/** One line of a menu. */
export type MenuEntry = MenuItem | SeparatorEntry | HeadingEntry | SubmenuEntry

/** One menu of the bar. */
export interface Menu {
  readonly label: string
  readonly mnemonic: Mnemonic
  readonly items: readonly MenuEntry[]
}

/** Stands for the Open Recent submenu in the layout. */
const RECENT = '@recent'
/** Stands for the Rendering submenu in the layout. */
const RENDERING = '@rendering'
/** Stands for the Move Tab submenu in the layout. */
const MOVE_TAB = '@moveTab'
/** Stands for the Folding submenu in the layout. */
const FOLDING = '@folding'
/** A separator in the layout. */
const SEP = '-'

/** What a layout line is: a command id, `-`, or the name of a submenu built in code. */
type Line = string

interface MenuLayout {
  readonly label: string
  /** The letter that opens the menu with Alt; it has to be in the label. */
  readonly mnemonic: string
  readonly lines: readonly Line[]
}

/** The commands of the Rendering submenu, in order. */
const RENDERING_LINES: readonly Line[] = [
  COMMAND_IDS.toggleMath,
  COMMAND_IDS.toggleMermaid,
  COMMAND_IDS.toggleMermaidLivePreview,
  COMMAND_IDS.toggleCenterDiagrams,
  COMMAND_IDS.toggleHtml,
]

/** The commands of the Move Tab submenu, in order. */
const MOVE_TAB_LINES: readonly Line[] = [
  COMMAND_IDS.moveTabLeft,
  COMMAND_IDS.moveTabRight,
  COMMAND_IDS.moveTabUp,
  COMMAND_IDS.moveTabDown,
]

/** The commands of the Folding submenu, in order. */
const FOLDING_LINES: readonly Line[] = [
  COMMAND_IDS.fold,
  COMMAND_IDS.unfold,
  COMMAND_IDS.toggleFold,
  SEP,
  COMMAND_IDS.foldAll,
  COMMAND_IDS.unfoldAll,
]

/** The eight menus (D59). `-` is a separator. Open Recent holds Clear Recent, built in code. */
export const MENU_LAYOUT: readonly MenuLayout[] = [
  {
    label: 'File',
    mnemonic: 'f',
    lines: [
      COMMAND_IDS.newFile,
      COMMAND_IDS.open,
      COMMAND_IDS.openFolder,
      RECENT,
      SEP,
      COMMAND_IDS.save,
      COMMAND_IDS.saveAs,
      COMMAND_IDS.revert,
      COMMAND_IDS.rename,
      SEP,
      COMMAND_IDS.closeTab,
      COMMAND_IDS.closeAll,
      SEP,
      COMMAND_IDS.exit,
    ],
  },
  {
    label: 'Edit',
    mnemonic: 'e',
    lines: [
      COMMAND_IDS.undo,
      COMMAND_IDS.redo,
      SEP,
      COMMAND_IDS.cut,
      COMMAND_IDS.copy,
      COMMAND_IDS.paste,
      COMMAND_IDS.pastePlain,
      SEP,
      COMMAND_IDS.selectAll,
      SEP,
      COMMAND_IDS.renameHeading,
    ],
  },
  {
    label: 'Find',
    mnemonic: 'i',
    lines: [
      COMMAND_IDS.find,
      COMMAND_IDS.replace,
      COMMAND_IDS.findNext,
      COMMAND_IDS.findPrevious,
      SEP,
      COMMAND_IDS.findInFolders,
      COMMAND_IDS.findReferences,
    ],
  },
  {
    label: 'View',
    mnemonic: 'v',
    lines: [
      COMMAND_IDS.toggleSidebar,
      COMMAND_IDS.showOutline,
      SEP,
      COMMAND_IDS.toggleReadingView,
      COMMAND_IDS.toggleRawSource,
      SEP,
      COMMAND_IDS.splitRight,
      COMMAND_IDS.splitDown,
      MOVE_TAB,
      SEP,
      COMMAND_IDS.toggleWordWrap,
      COMMAND_IDS.toggleLineNumbers,
      COMMAND_IDS.toggleMinimap,
      COMMAND_IDS.toggleStickyHeadings,
      COMMAND_IDS.toggleContentWidth,
      COMMAND_IDS.toggleAutoReveal,
      SEP,
      RENDERING,
      FOLDING,
      SEP,
      COMMAND_IDS.zoomIn,
      COMMAND_IDS.zoomOut,
      COMMAND_IDS.zoomReset,
      SEP,
      COMMAND_IDS.switchTheme,
      SEP,
      COMMAND_IDS.toggleFullScreen,
      COMMAND_IDS.toggleZenMode,
    ],
  },
  {
    label: 'Go',
    mnemonic: 'g',
    lines: [
      COMMAND_IDS.quickOpen,
      COMMAND_IDS.goToLine,
      COMMAND_IDS.goToHeading,
      COMMAND_IDS.goToWorkspaceHeading,
      SEP,
      COMMAND_IDS.copyHeadingLink,
      COMMAND_IDS.copyRelativeHeadingLink,
      SEP,
      COMMAND_IDS.back,
      COMMAND_IDS.forward,
      SEP,
      COMMAND_IDS.nextTab,
      COMMAND_IDS.previousTab,
      SEP,
      COMMAND_IDS.focusSidebar,
    ],
  },
  {
    label: 'Format',
    mnemonic: 'o',
    lines: [
      COMMAND_IDS.bold,
      COMMAND_IDS.italic,
      COMMAND_IDS.strikethrough,
      COMMAND_IDS.inlineCode,
      COMMAND_IDS.link,
      SEP,
      COMMAND_IDS.headingUp,
      COMMAND_IDS.headingDown,
      COMMAND_IDS.raiseSection,
      COMMAND_IDS.lowerSection,
      SEP,
      COMMAND_IDS.toggleTask,
      COMMAND_IDS.toggleBulletList,
      COMMAND_IDS.toggleNumberedList,
      COMMAND_IDS.toggleBlockquote,
    ],
  },
  {
    label: 'Tools',
    mnemonic: 't',
    lines: [
      COMMAND_IDS.commandPalette,
      COMMAND_IDS.openSettings,
      COMMAND_IDS.openSettingsFile,
      COMMAND_IDS.openKeybindingsFile,
      SEP,
      COMMAND_IDS.toggleDevtools,
    ],
  },
  {
    label: 'Help',
    mnemonic: 'h',
    lines: [
      COMMAND_IDS.keyboardShortcuts,
      COMMAND_IDS.releaseNotes,
      COMMAND_IDS.openConfigFolder,
      SEP,
      COMMAND_IDS.about,
    ],
  },
]

/**
 * The commands that are in no menu, and why. Each needs a key held down, so a menu item could not
 * do what it does.
 */
export const MENU_EXCEPTIONS: readonly string[] = [
  // The key that opens the menu; a menu item for it would open the menu it is in.
  COMMAND_IDS.openMenu,
  // Ctrl+Tab and Ctrl+Shift+Tab step through the tab list while Ctrl is held and commit on release.
  COMMAND_IDS.cycleTabs,
  COMMAND_IDS.cycleTabsBack,
]

/**
 * The letters that pick an item where the first free one is not the standard one. Applied before
 * the rest, so an override is never pushed off its letter by an item above it.
 */
const ITEM_LETTERS: Readonly<Record<string, string>> = {
  [COMMAND_IDS.save]: 's',
  [COMMAND_IDS.saveAs]: 'a',
  [COMMAND_IDS.exit]: 'x',
  [COMMAND_IDS.copy]: 'c',
  [COMMAND_IDS.paste]: 'p',
}

/**
 * Where `letter` sits in `label`: the start of a word when there is one (the A of "Save As"), else
 * its first place. Undefined when the label has no such letter.
 */
function placeOf(label: string, letter: string): number | undefined {
  const lower = label.toLowerCase()
  for (let at = 0; at < lower.length; at++) {
    if (lower[at] === letter && (at === 0 || lower[at - 1] === ' ')) return at
  }
  const first = lower.indexOf(letter)
  return first === -1 ? undefined : first
}

/** A letter that can pick something: a to z. */
const isLetter = (char: string): boolean => char >= 'a' && char <= 'z'

/**
 * The letters of a label that can pick it, best first: the initials of its words (leaving out short
 * ones, "to" and "in"), then the rest in order.
 */
function candidates(label: string): Mnemonic[] {
  const lower = label.toLowerCase()
  const initials: Mnemonic[] = []
  const inside: Mnemonic[] = []
  for (let at = 0; at < lower.length; at++) {
    const letter = lower[at] ?? ''
    if (!isLetter(letter)) continue
    const starts = at === 0 || lower[at - 1] === ' '
    const word = lower.slice(at).split(' ')[0] ?? ''
    ;(starts && (at === 0 || word.length > 2) ? initials : inside).push({ letter, at })
  }
  return [...initials, ...inside]
}

/**
 * Gives each row a letter that is in its label and not in use by another row of the dropdown: the
 * override of its `key` when there is one, else the best free letter of its label. A row that finds
 * every letter taken asks the row holding one to move to another letter of its own, so every row
 * gets a letter whenever the labels allow it, and a row moves only when another has none.
 */
function assignLetters(
  rows: readonly { readonly key: string; readonly label: string }[],
): (Mnemonic | undefined)[] {
  const out: (Mnemonic | undefined)[] = rows.map(() => undefined)
  const fixed = new Set<string>()
  rows.forEach((row, index) => {
    const wanted = ITEM_LETTERS[row.key]
    const at = wanted === undefined ? undefined : placeOf(row.label, wanted)
    if (wanted !== undefined && at !== undefined && !fixed.has(wanted)) {
      fixed.add(wanted)
      out[index] = { letter: wanted, at }
    }
  })
  const options = rows.map((row) => candidates(row.label).filter((one) => !fixed.has(one.letter)))
  const holder = new Map<string, number>()
  const place = (index: number, tried: Set<string>): boolean => {
    for (const option of options[index] ?? []) {
      if (tried.has(option.letter)) continue
      tried.add(option.letter)
      const other = holder.get(option.letter)
      if (other === undefined || place(other, tried)) {
        holder.set(option.letter, index)
        out[index] = option
        return true
      }
    }
    return false
  }
  // Each row takes its best free letter, so no row is pushed off its first choice by a later one...
  rows.forEach((_, index) => {
    if (out[index] !== undefined) return
    const free = (options[index] ?? []).find((one) => !holder.has(one.letter))
    if (free === undefined) return
    holder.set(free.letter, index)
    out[index] = free
  })
  // ...and only a row left with none asks another to move.
  rows.forEach((_, index) => {
    if (out[index] === undefined) place(index, new Set())
  })
  return out
}

/**
 * A path with one kind of separator: the one the OS wrote it with. A drive letter or a UNC prefix
 * makes it a Windows path (every `/` becomes `\`); any other path is left as it is.
 */
export function withOsSeparators(path: string): string {
  return /^(?:[A-Za-z]:[\\/]|\\\\)/.test(path) ? path.replaceAll('/', '\\') : path
}

/** The last part of a path, the folder before it, and the whole path, all in the OS's separator. */
function splitPath(path: string): { name: string; folder: string; full: string } {
  const full = withOsSeparators(path)
  const cut = Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\'))
  return cut === -1
    ? { name: full, folder: '', full }
    : { name: full.slice(cut + 1), folder: full.slice(0, cut), full }
}

/** What an item of a command shows right now, read from the registry. */
function commandItem(id: string, platform: Platform): MenuItem | undefined {
  const command = getCommand(id)
  if (command === undefined) return undefined
  const shortcut = shortcutLabel(id, platform)
  const checked = commandState(id)
  return {
    kind: 'item',
    id,
    label: command.menuTitle ?? command.title,
    ...(shortcut === undefined ? {} : { shortcut }),
    ...(checked === undefined ? {} : { checked }),
    disabled: !isCommandEnabled(id),
  }
}

/** The Open Recent submenu: files, folders, then Clear Recent. */
function recentSubmenu(platform: Platform): SubmenuEntry {
  const { files, folders } = recentLists.value
  const items: MenuEntry[] = []
  if (files.length === 0 && folders.length === 0) {
    items.push({ kind: 'item', id: 'recent.none', label: 'No recent files', disabled: true })
  }
  if (files.length > 0) items.push({ kind: 'heading', label: 'Files' })
  for (const path of files) {
    const { name, folder, full } = splitPath(path)
    items.push({
      kind: 'item',
      id: `recent.file:${path}`,
      label: name,
      detail: folder,
      hint: full,
      run: () => openRecentFile(path),
    })
  }
  if (files.length > 0 && folders.length > 0) items.push({ kind: 'separator' })
  if (folders.length > 0) items.push({ kind: 'heading', label: 'Folders' })
  for (const path of folders) {
    const { name, folder, full } = splitPath(path)
    items.push({
      kind: 'item',
      id: `recent.folder:${path}`,
      label: name,
      detail: folder,
      hint: full,
      run: () => openRecentFolder(path),
    })
  }
  items.push({ kind: 'separator' })
  const clear = commandItem(COMMAND_IDS.clearRecent, platform)
  // The command is always there (the palette does not know the lists until the menu has opened);
  // the item is greyed out while there is nothing to clear.
  if (clear !== undefined) {
    items.push({
      ...clear,
      disabled: clear.disabled === true || (files.length === 0 && folders.length === 0),
    })
  }
  return { kind: 'submenu', label: 'Open Recent', items: withLetters(items) }
}

/** The Rendering submenu of View. */
function renderingSubmenu(platform: Platform): SubmenuEntry {
  return {
    kind: 'submenu',
    label: 'Rendering',
    items: withLetters(itemsOf(RENDERING_LINES, platform)),
  }
}

/** The Move Tab submenu of View. */
function moveTabSubmenu(platform: Platform): SubmenuEntry {
  return {
    kind: 'submenu',
    label: 'Move Tab',
    items: withLetters(itemsOf(MOVE_TAB_LINES, platform)),
  }
}

/** The Folding submenu of View. */
function foldingSubmenu(platform: Platform): SubmenuEntry {
  return {
    kind: 'submenu',
    label: 'Folding',
    items: withLetters(itemsOf(FOLDING_LINES, platform)),
  }
}

/** The entries of a layout's lines, without letters yet. */
function itemsOf(lines: readonly Line[], platform: Platform): MenuEntry[] {
  const out: MenuEntry[] = []
  for (const line of lines) {
    if (line === SEP) out.push({ kind: 'separator' })
    else if (line === RECENT) out.push(recentSubmenu(platform))
    else if (line === RENDERING) out.push(renderingSubmenu(platform))
    else if (line === MOVE_TAB) out.push(moveTabSubmenu(platform))
    else if (line === FOLDING) out.push(foldingSubmenu(platform))
    else {
      const item = commandItem(line, platform)
      if (item !== undefined) out.push(item)
    }
  }
  // A command this build lacks (Developer Tools in production) can leave a line with nothing after it.
  return out.filter(
    (entry, at) =>
      entry.kind !== 'separator' ||
      (at > 0 && at < out.length - 1 && out[at + 1]?.kind !== 'separator'),
  )
}

/** `entries` with a letter on every item and submenu of a command or of the layout. */
function withLetters(entries: readonly MenuEntry[]): MenuEntry[] {
  // An item that has its own `run` (a recent file) is not given a letter: its label is a file name.
  const pickable = entries.flatMap((entry, index) =>
    (entry.kind === 'item' && entry.run === undefined && getCommand(entry.id) !== undefined) ||
    entry.kind === 'submenu'
      ? [{ index, key: entry.kind === 'item' ? entry.id : entry.label, label: entry.label }]
      : [],
  )
  const letters = assignLetters(pickable)
  const byIndex = new Map(pickable.map((row, at) => [row.index, letters[at]]))
  return entries.map((entry, index) => {
    const mnemonic = byIndex.get(index)
    if (mnemonic === undefined) return entry
    if (entry.kind === 'item') return { ...entry, mnemonic }
    if (entry.kind === 'submenu') return { ...entry, mnemonic }
    return entry
  })
}

/**
 * The menu bar as it is right now. Reads reactive state, so call it inside a computed or when a
 * menu opens.
 */
export function buildMenuBar(platform: Platform = detectPlatform()): readonly Menu[] {
  return MENU_LAYOUT.map((menu) => {
    const at = placeOf(menu.label, menu.mnemonic)
    return {
      label: menu.label,
      mnemonic: { letter: menu.mnemonic, at: at ?? 0 },
      items: withLetters(itemsOf(menu.lines, platform)),
    }
  })
}

/** The item with this id, wherever it sits in the bar. */
export function findMenuItem(bar: readonly Menu[], id: string): MenuItem | undefined {
  const search = (entries: readonly MenuEntry[]): MenuItem | undefined => {
    for (const entry of entries) {
      if (entry.kind === 'item' && entry.id === id) return entry
      if (entry.kind === 'submenu') {
        const inside = search(entry.items)
        if (inside !== undefined) return inside
      }
    }
    return undefined
  }
  for (const menu of bar) {
    const found = search(menu.items)
    if (found !== undefined) return found
  }
  return undefined
}

/** Every command id the layout names, in order, wherever it sits. */
export function layoutCommandIds(layout: readonly MenuLayout[] = MENU_LAYOUT): string[] {
  const ids: string[] = []
  for (const menu of layout) {
    for (const line of menu.lines) {
      if (line === RENDERING) ids.push(...RENDERING_LINES)
      else if (line === MOVE_TAB) ids.push(...MOVE_TAB_LINES)
      else if (line === FOLDING) ids.push(...FOLDING_LINES.filter((item) => item !== SEP))
      else if (line === RECENT) ids.push(COMMAND_IDS.clearRecent)
      else if (line !== SEP) ids.push(line)
    }
  }
  return ids
}

/** What is wrong between a layout and the commands there are. All three lists empty is right. */
export interface MenuCoverage {
  /** Registered commands that no menu holds and that are no exception. */
  readonly unplaced: string[]
  /** Layout ids with no command. */
  readonly unknown: string[]
  /** Commands the layout names more than once, or that are both placed and an exception. */
  readonly repeated: string[]
}

export function menuCoverage(
  commandIds: readonly string[],
  layoutIds: readonly string[] = layoutCommandIds(),
  exceptions: readonly string[] = MENU_EXCEPTIONS,
): MenuCoverage {
  const known = new Set(commandIds)
  const placed = new Set(layoutIds)
  const excepted = new Set(exceptions)
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const id of layoutIds) {
    if (seen.has(id) || excepted.has(id)) repeated.add(id)
    seen.add(id)
  }
  return {
    unplaced: commandIds.filter((id) => !placed.has(id) && !excepted.has(id)),
    unknown: [...placed].filter((id) => !known.has(id)),
    repeated: [...repeated],
  }
}
