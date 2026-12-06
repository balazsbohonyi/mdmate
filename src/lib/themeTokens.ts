/**
 * The color tokens a theme has, in the groups the color editor shows them in. A token is named as
 * it is in the theme files without the leading `--` (`background` is `--background`). The theme
 * files in `src/styles/themes/` are the source of which tokens exist; `tests/styles/themes.test.ts`
 * fails when this list and those files disagree, so a token added to the CSS cannot be left out of
 * the editor.
 */

export const THEME_GROUPS = [
  { id: 'core', label: 'Core' },
  { id: 'sidebar', label: 'Sidebar' },
  { id: 'chrome', label: 'Chrome' },
  { id: 'editor', label: 'Editor' },
  { id: 'syntax', label: 'Syntax' },
] as const

export type ThemeGroup = (typeof THEME_GROUPS)[number]['id']

export interface ThemeToken {
  readonly name: string
  readonly group: ThemeGroup
  /** The name in words, for the editor's rows. */
  readonly label: string
}

const NAMES: Readonly<Record<ThemeGroup, readonly string[]>> = {
  core: [
    'background',
    'foreground',
    'card',
    'card-foreground',
    'popover',
    'popover-foreground',
    'primary',
    'primary-foreground',
    'secondary',
    'secondary-foreground',
    'muted',
    'muted-foreground',
    'accent',
    'accent-foreground',
    'destructive',
    'destructive-foreground',
    'warning',
    'warning-strip',
    'warning-strip-foreground',
    'success',
    'border',
    'input',
    'ring',
    'tooltip',
    'tooltip-foreground',
  ],
  sidebar: [
    'sidebar',
    'sidebar-foreground',
    'sidebar-accent',
    'sidebar-accent-foreground',
    'sidebar-border',
    'git-added',
    'git-untracked',
    'git-conflicted',
    'git-modified',
    'git-ignored',
  ],
  chrome: [
    'titlebar',
    'titlebar-foreground',
    'tabstrip',
    'tab-foreground',
    'tab-active',
    'tab-active-foreground',
    'tab-separator',
    'statusbar',
    'statusbar-foreground',
    'handle',
    'handle-active',
    'scrollbar-thumb',
    'scrollbar-thumb-hover',
    'drop-preview',
  ],
  editor: [
    'selection',
    'find-match',
    'find-match-active',
    'caret',
    'gutter',
    'gutter-foreground',
    'table-stripe',
    'sticky-background',
    'minimap-shade',
    'checkbox-background',
    'diagram-series-1',
    'diagram-series-2',
    'diagram-series-3',
    'diagram-series-4',
    'diagram-series-5',
    'diagram-series-6',
    'diagram-series-7',
    'diagram-series-8',
  ],
  syntax: [
    'syntax-heading',
    'syntax-link',
    'syntax-code',
    'syntax-code-background',
    'syntax-code-border',
    'syntax-highlight',
    'syntax-highlight-foreground',
    'syntax-quote',
    'syntax-marker',
    'syntax-keyword',
    'syntax-string',
    'syntax-number',
    'syntax-comment',
    'syntax-function',
    'syntax-type',
    'syntax-punctuation',
    'syntax-invalid',
  ],
}

function labelOf(name: string): string {
  const text = name.replaceAll('-', ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Every token, grouped as shown, in the order of the theme files. */
export const THEME_TOKENS: readonly ThemeToken[] = THEME_GROUPS.flatMap((group) =>
  NAMES[group.id].map((name) => ({ name, group: group.id, label: labelOf(name) })),
)

export const THEME_TOKEN_NAMES: ReadonlySet<string> = new Set(
  THEME_TOKENS.map((token) => token.name),
)

/** The tokens of one group. */
export function tokensOf(group: ThemeGroup): readonly ThemeToken[] {
  return THEME_TOKENS.filter((token) => token.group === group)
}

/**
 * [text token, the surface it sits on, the lowest contrast ratio]. A theme is readable when every
 * pair holds; the theme contract test checks the built-in themes with it and the color editor warns
 * with it. Marks that are dim on purpose only need 3.
 */
export const CONTRAST_PAIRS: readonly (readonly [string, string, number])[] = [
  ['foreground', 'background', 7],
  ['muted-foreground', 'background', 4.5],
  ['muted-foreground', 'muted', 4.5],
  ['card-foreground', 'card', 4.5],
  ['popover-foreground', 'popover', 4.5],
  ['tooltip-foreground', 'tooltip', 4.5],
  ['primary-foreground', 'primary', 4.5],
  ['secondary-foreground', 'secondary', 4.5],
  ['accent-foreground', 'accent', 4.5],
  ['primary', 'background', 4.5],
  ['destructive', 'background', 4.5],
  ['destructive-foreground', 'destructive', 4.5],
  ['warning', 'background', 4.5],
  ['warning-strip-foreground', 'warning-strip', 4.5],
  ['success', 'background', 4.5],
  ['sidebar-foreground', 'sidebar', 4.5],
  ['sidebar-accent-foreground', 'sidebar-accent', 4.5],
  // The Outline mutes deeper headings toward this, on the sidebar and on its selected row.
  ['muted-foreground', 'sidebar', 4.5],
  ['muted-foreground', 'sidebar-accent', 4.5],
  // File names in the tree take their git color, on the sidebar and on its selected row. An ignored
  // name is dim on purpose, so it only needs 3.
  ['git-added', 'sidebar', 4.5],
  ['git-added', 'sidebar-accent', 4.5],
  ['git-modified', 'sidebar', 4.5],
  ['git-modified', 'sidebar-accent', 4.5],
  ['git-untracked', 'sidebar', 4.5],
  ['git-untracked', 'sidebar-accent', 4.5],
  ['git-conflicted', 'sidebar', 4.5],
  ['git-conflicted', 'sidebar-accent', 4.5],
  ['git-ignored', 'sidebar', 3],
  ['git-ignored', 'sidebar-accent', 3],
  ['titlebar-foreground', 'titlebar', 4.5],
  ['tab-foreground', 'tabstrip', 4.5],
  ['tab-active-foreground', 'tab-active', 7],
  ['statusbar-foreground', 'statusbar', 4.5],
  // The bar of the indexing status is a graphic, not text: 3 is enough (ISC-704).
  ['primary', 'statusbar', 3],
  // The line numbers sit on their own strip, not on the page.
  ['gutter-foreground', 'gutter', 4.5],
  // The text of a striped table row sits on the stripe.
  ['foreground', 'table-stripe', 4.5],
  // The sticky headings are heading-colored text on their own fill, and on the accent under a pointer.
  ['syntax-heading', 'sticky-background', 4.5],
  ['syntax-heading', 'accent', 4.5],
  // The outline of an open task box on its own fill: a graphic, so 3 is enough.
  ['muted-foreground', 'checkbox-background', 3],
  ['syntax-heading', 'background', 4.5],
  ['syntax-link', 'background', 4.5],
  ['syntax-code', 'syntax-code-background', 4.5],
  // The text of a <mark> on the highlighter's fill.
  ['syntax-highlight-foreground', 'syntax-highlight', 4.5],
  ['syntax-quote', 'background', 4.5],
  ['syntax-keyword', 'background', 4.5],
  ['syntax-string', 'background', 4.5],
  ['syntax-number', 'background', 4.5],
  ['syntax-function', 'background', 4.5],
  ['syntax-type', 'background', 4.5],
  ['syntax-punctuation', 'background', 4.5],
  ['syntax-invalid', 'background', 4.5],
  ['syntax-marker', 'background', 3],
  ['syntax-comment', 'background', 3],
  // A chart slice or bar is a graphic, so 3 is enough.
  ['diagram-series-1', 'background', 3],
  ['diagram-series-2', 'background', 3],
  ['diagram-series-3', 'background', 3],
  ['diagram-series-4', 'background', 3],
  ['diagram-series-5', 'background', 3],
  ['diagram-series-6', 'background', 3],
  ['diagram-series-7', 'background', 3],
  ['diagram-series-8', 'background', 3],
]
