<script setup lang="ts">
import { Check, ChevronsUpDown, RotateCcw, Search, X } from '@lucide/vue'
import { computed, nextTick, onMounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { docMeta } from '@/documents/meta'
import { languageChoices, type LanguageChoice } from '@/editor/codeLanguages'
import { familyStack, type FontKind } from '@/editor/documentFonts'
import ChoiceGroup from '@/components/ChoiceGroup.vue'
import { openFontPresetsFolder } from '@/features/fontPresets/manage'
import { activeFontPreset, fontPresetProblem } from '@/features/fontPresets/store'
import { resolveFontMetrics, type FontDensity, type FontPresetId } from '@/lib/fontPresets'
import FontPicker from './FontPicker.vue'
import FontPresetCards from './FontPresetCards.vue'
import { fontFamilies } from './fontList'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxViewport,
} from '@/components/ui/combobox'
import HoverHint from '@/components/HoverHint.vue'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { type LinksOnRename, settings } from '@/lib/settings'
import {
  SETTINGS_CATEGORIES,
  settingsCategoryLabel,
  type SettingsCategory,
} from '@/lib/settingsCategories'
import {
  checkExtension,
  getSettingFrom,
  SETTING_DEFS,
  type SettingKey,
  type SettingValueMap,
} from '@/lib/settingsFile'
import { getHost } from '@/platform'
import { runCommand } from '@/workbench/commands'
import { COMMAND_IDS } from '@/workbench/defaultCommands'
import SubGroupHeading from './SubGroupHeading.vue'
import ThemeColors from '@/features/themes/ThemeColors.vue'
import ThemeList from '@/features/themes/ThemeList.vue'
import { editorScrollRequests, themeForm } from '@/features/themes/store'
import { openThemesFolder } from '@/features/themes/customize'
import { themeChoices, themeProblem } from '@/features/themes/store'
import { openThemePreviewTab, setSettingsCategory, settingsCategoryOf } from '@/workbench/store'
import {
  keybindingsHaveEntries,
  pendingKeybindingChange,
  requestKeybindingChange,
  resolvePendingKeybindingChange,
} from '@/features/keybindings/store'
import {
  FONT_OVERRIDE_KEYS,
  isModified,
  pendingSettingChange,
  requestFontPreset,
  requestResetAllSettings,
  requestResetSetting,
  requestSettingChange,
  resolvePendingSettingChange,
  settingsFileState,
  settingsHaveEntries,
  type ResetKind,
} from './store'
import { LINKS_ENV_VAR, rowsMatching, rowsOf, SETTING_ROWS, type SettingRowSpec } from './rows'
import KeyboardPanel from './KeyboardPanel.vue'
import ResetAllDialog from './ResetAllDialog.vue'
import SaveFirstQuestion from './SaveFirstQuestion.vue'
import SettingRow from './SettingRow.vue'

/**
 * The Settings tab's screen: the five groups on the left, the rows of the open one on the right,
 * a search box over all of them, and a banner while `settings.json` cannot be read. It holds no
 * value of its own: a control asks the store to change the file and shows what the file now says
 * (check-arch: settings-lazy loads this screen the first time the tab is shown).
 */
const { tabId } = defineProps<{ tabId: string }>()

const category = computed(() => settingsCategoryOf(tabId))
const label = computed(() => settingsCategoryLabel(category.value))

const query = ref('')
const searching = computed(() => query.value.trim() !== '')
const shown = computed<readonly SettingRowSpec[]>(() =>
  (searching.value ? rowsMatching(query.value) : rowsOf(category.value)).filter(
    (row) => row.inEditor !== true,
  ),
)
const heading = computed(() => (searching.value ? 'Search results' : label.value))
const showsActions = computed(() => !searching.value && category.value === 'advanced')
/** The colour editor sits under the Appearance rows, not in search results. */
const showsColors = computed(() => !searching.value && category.value === 'appearance')
/** The Keyboard category is a list of commands, not of settings, so it has its own panel. */
const showsKeyboard = computed(() => !searching.value && category.value === 'keyboard')

/** The box on the Keyboard title row; it filters the list of shortcuts, not the settings. */
const keyboardQuery = ref('')

function choose(id: SettingsCategory): void {
  query.value = ''
  keyboardQuery.value = ''
  setSettingsCategory(tabId, id)
}

/** What `MDMATE_LINKS_ON_RENAME` makes a rename do for this run, or null when it is not set. */
const linksLock = ref<LinksOnRename | null>(null)

onMounted(() => {
  // The Syntax colors row names languages, so the list is read with the screen (a lazy chunk).
  loadLanguages(true)
  getHost()
    .then((host) => host.linksOnRenameOverride())
    .then((mode) => {
      linksLock.value = mode
    })
    .catch(() => {
      linksLock.value = null
    })
})

/** Text typed into a field and not yet accepted, by key; the file's value shows when there is none. */
const drafts = reactive<Record<string, string>>({})
/** Why a typed value was refused, by key. The file keeps its last good value. */
const refused = reactive<Record<string, string>>({})

function valueOf(key: SettingKey): unknown {
  return getSettingFrom(settings, key)
}

function lockOf(key: SettingKey): string | null {
  if (key !== 'links.onRename' || linksLock.value === null) return null
  return `Set by the ${LINKS_ENV_VAR} environment variable for this run, so it cannot be changed here.`
}

function errorOf(key: SettingKey): string | null {
  const own = refused[key] ?? settingsFileState.problems[key] ?? null
  if (key === 'theme') return own ?? themeProblem.value
  if (key === 'fonts.preset') return own ?? fontPresetProblem.value
  return own
}

const DENSITY_CHOICES: readonly { readonly value: FontDensity; readonly label: string }[] = [
  { value: 'comfort', label: 'Comfort' },
  { value: 'compact', label: 'Compact' },
]

/** The active preset record and resolved Comfort/effective font metrics. */
const activePreset = activeFontPreset
const fontMetrics = computed(() => resolveFontMetrics(settings.fonts, activePreset.value))

function shownText(key: SettingKey): string {
  if (drafts[key] !== undefined) return drafts[key]
  if (key === 'fonts.size') return String(fontMetrics.value.base.size)
  if (key === 'fonts.lineHeight') return String(fontMetrics.value.base.lineHeight)
  if (key === 'fonts.codeSize') return String(fontMetrics.value.base.codeSize)
  if (key === 'fonts.codeLineHeight') return String(fontMetrics.value.base.codeLineHeight)
  return String(valueOf(key))
}

function choiceValue(spec: SettingRowSpec): string {
  if (spec.key === 'links.onRename' && linksLock.value !== null) return linksLock.value
  return String(valueOf(spec.key))
}

/** The options of a choice, with the current value added when the file holds one not in the list. */
function optionsOf(spec: SettingRowSpec): readonly { value: string; label: string }[] {
  if (spec.control.kind !== 'choice') return []
  const current = choiceValue(spec)
  const known = spec.key === 'theme' ? themeChoices.value : spec.control.options
  return known.some((option) => option.value === current)
    ? known
    : [...known, { value: current, label: current }]
}

/**
 * Brings the color editor to the top of the screen when a theme was made, copied or picked to edit:
 * the "Theme colors" heading goes to the top edge, so what follows it is what is in view.
 */
watch(editorScrollRequests, async () => {
  await nextTick()
  // One more turn: a form that closes right after the request moves what is below it, and the
  // heading has to be measured once that has happened.
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await nextTick()
  const heading = document.querySelector(
    '[data-settings-view] [data-settings-group-heading="Theme colors"]',
  )
  const calm =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  heading?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
})

/** The name form of the Themes list comes into view when it opens, in the middle of the screen. */
watch(themeForm, async (request) => {
  if (request === null) return
  await nextTick()
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  const calm =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  document
    .querySelector('[data-settings-view] [data-theme-new-form]')
    ?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
})

/**
 * The heading a row starts a sub-group with, or null: the row's group when it differs from the row
 * before it. A search lists rows from every category with no headings.
 */
function headingBefore(spec: SettingRowSpec, at: number): string | null {
  if (searching.value || spec.group === undefined) return null
  return shown.value[at - 1]?.group === spec.group ? null : spec.group
}

function set<K extends SettingKey>(key: K, value: SettingValueMap[K]): void {
  void requestSettingChange(key, value)
}

function reset(key: SettingKey): void {
  delete drafts[key]
  delete refused[key]
  void requestResetSetting(key)
}

/** Whether any individual font family or typography metric override is currently set. */
const fontOverridesActive = computed(() => fontMetrics.value.customized)

function chooseFontPreset(preset: FontPresetId): void {
  for (const key of FONT_OVERRIDE_KEYS) {
    delete drafts[key]
    delete refused[key]
  }
  revertScale()
  void requestFontPreset(preset)
}

function fontDefaultLabel(family: FontKind): string {
  return `Preset default (${activePreset.value[family].name})`
}

/** The font stack the sample line under a family field is drawn in: what is typed, then the fallbacks. */
function sampleStack(spec: SettingRowSpec): string {
  if (spec.control.kind !== 'font') return ''
  return familyStack(spec.control.family, shownText(spec.key), activePreset.value)
}

const HEADING_SCALE = 'fonts.headingScale' as const
/** Heading sizes typed and not yet accepted, by level index. */
const scaleDrafts = reactive<Record<number, string>>({})

function scaleText(index: number): string {
  return scaleDrafts[index] ?? String(fontMetrics.value.base.headingScale[index] ?? '')
}

function onScaleType(index: number, text: string | number): void {
  scaleDrafts[index] = String(text)
}

function revertScale(): void {
  for (const index of Object.keys(scaleDrafts)) delete scaleDrafts[Number(index)]
  delete refused[HEADING_SCALE]
}

/** Accepts the six sizes together when one is left: the list is checked and written as one value. */
function acceptScale(): void {
  const numbers = fontMetrics.value.base.headingScale.map((_, index) => {
    const text = scaleText(index).trim()
    return text === '' ? undefined : Number(text)
  })
  const checked = SETTING_DEFS[HEADING_SCALE].check(numbers)
  if (!checked.ok) {
    refused[HEADING_SCALE] = checked.why
    return
  }
  revertScale()
  set(HEADING_SCALE, checked.value)
}

function onType(key: SettingKey, text: string | number): void {
  drafts[key] = String(text)
}

/** Accepts what was typed when the field is left or Enter is pressed: checked, then written. */
function accept(spec: SettingRowSpec): void {
  acceptKey(spec.key, spec.control.kind === 'number')
}

function acceptKey(key: SettingKey, numeric: boolean): void {
  const text = drafts[key]
  if (text === undefined) return
  const raw = numeric ? (text.trim() === '' ? undefined : Number(text)) : text
  const checked = SETTING_DEFS[key].check(raw)
  if (!checked.ok) {
    refused[key] = checked.why
    return
  }
  delete drafts[key]
  delete refused[key]
  set(key, checked.value as never)
}

/** Scrolls a field to the end of its text, so the file name of a long path shows (not while typing). */
function showEnd(field: HTMLElement): void {
  if (field !== document.activeElement) field.scrollLeft = field.scrollWidth
}
const vEndVisible = { mounted: showEnd, updated: showEnd }

/** Asks the host for a program with the system's file dialog, then takes it as if it were typed. */
async function browse(spec: SettingRowSpec): Promise<void> {
  try {
    const picked = await (await getHost()).pickExecutable()
    if (picked === null) return
    onType(spec.key, picked)
    accept(spec)
  } catch {
    refused[spec.key] = 'The file dialog could not be opened.'
  }
}

function revert(key: SettingKey): void {
  delete drafts[key]
  delete refused[key]
}

/** The two keys a paired row holds, with the words that name each field for a screen reader. */
function pairFields(spec: SettingRowSpec): readonly { key: SettingKey; label: string }[] {
  if (spec.control.kind !== 'pair') return []
  return [
    { key: spec.key, label: spec.control.labels[0] },
    { key: spec.control.second, label: spec.control.labels[1] },
  ]
}

/** Whether either setting of a paired row differs from its default. */
function pairModified(spec: SettingRowSpec): boolean {
  return pairFields(spec).some((field) => isModified(field.key))
}

/** The error shown in a row's heading: a paired row shows its errors under each field instead. */
function rowError(spec: SettingRowSpec): string | null {
  return spec.control.kind === 'pair' ? null : errorOf(spec.key)
}

/** The two lists of names, each drawn as chips with an add field. */
type NameListKey = 'workspace.excludedFolders' | 'workspace.hiddenNames'
const nameDrafts = reactive<Record<NameListKey, string>>({
  'workspace.excludedFolders': '',
  'workspace.hiddenNames': '',
})

/** The setting a names row stands for. */
function nameKey(key: SettingKey): NameListKey {
  return key === 'workspace.hiddenNames' ? key : 'workspace.excludedFolders'
}

/** The names a list holds now. */
function namesOf(key: NameListKey): readonly string[] {
  return key === 'workspace.hiddenNames'
    ? settings.workspace.hiddenNames
    : settings.workspace.excludedFolders
}

/** The chips, A to Z whatever the case. Shown sorted; the file keeps the order it was written in. */
function sortedNames(key: NameListKey): string[] {
  return [...namesOf(key)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

function addName(key: NameListKey): void {
  const name = nameDrafts[key].trim()
  if (name === '') return
  const list = [...namesOf(key)]
  if (list.some((have) => have.toLowerCase() === name.toLowerCase())) {
    refused[key] = `${name} is already in the list.`
    return
  }
  const next = SETTING_DEFS[key].check([...list, name])
  if (!next.ok) {
    refused[key] = next.why
    return
  }
  delete refused[key]
  nameDrafts[key] = ''
  set(key, next.value)
}

function removeName(key: NameListKey, name: string): void {
  delete refused[key]
  set(
    key,
    namesOf(key).filter((have) => have !== name),
  )
}

/** The installed font families the font fields list: null until the first field opens. */
const fonts = ref<readonly string[] | null>(null)

function loadFonts(): void {
  if (fonts.value !== null) return
  void fontFamilies().then((list) => {
    fonts.value = list
  })
}

const EXTENSIONS = 'editor.highlightExtensions' as const

/** The languages the picker offers: null until the list has loaded, which waits for the first open. */
const languages = ref<readonly LanguageChoice[] | null>(null)
const languageSearch = ref('')

function loadLanguages(open: boolean): void {
  if (!open || languages.value !== null) return
  void languageChoices().then((list) => {
    languages.value = list
  })
}

/** A language's extensions that the list can hold; the picker adds exactly these. */
function usableExtensions(language: LanguageChoice): string[] {
  const usable = language.extensions
    .filter((extension) => checkExtension(extension).ok)
    .map((extension) => extension.toLowerCase())
  return [...new Set(usable)]
}

/** A language's extensions on one line, each with its dot: `.ts .mts .cts`. */
function extensionsText(language: LanguageChoice): string {
  return usableExtensions(language)
    .map((extension) => `.${extension}`)
    .join(' ')
}

function allEnabled(language: LanguageChoice): boolean {
  return usableExtensions(language).every((extension) =>
    settings.editor.highlightExtensions.includes(extension.toLowerCase()),
  )
}

/**
 * The languages for what is typed in the picker's search box: every word is part of the name, or is
 * exactly one of its extensions (`rs` finds Rust, though the name has no `rs` in it). The options
 * show names only, so a match is never one the label cannot explain, apart from that exact case.
 */
const matchingLanguages = computed(() => {
  const words = languageSearch.value.toLowerCase().split(/\s+/).filter(Boolean)
  return (languages.value ?? []).filter((language) => {
    if (usableExtensions(language).length === 0) return false
    const name = language.name.toLowerCase()
    const extensions = language.extensions.map((extension) => extension.toLowerCase())
    return words.every(
      (word) => name.includes(word) || extensions.includes(word.replace(/^\./, '')),
    )
  })
})

function addLanguage(name: string): void {
  const language = languages.value?.find((have) => have.name === name)
  if (language === undefined) return
  const next = SETTING_DEFS[EXTENSIONS].check([
    ...settings.editor.highlightExtensions,
    ...usableExtensions(language),
  ])
  if (!next.ok) {
    refused[EXTENSIONS] = next.why
    return
  }
  delete refused[EXTENSIONS]
  languageSearch.value = ''
  set(EXTENSIONS, next.value)
}

/** One tag in the Syntax colors row: a language, or a bare extension no language in the list owns. */
interface ColorTag {
  readonly key: string
  readonly label: string
  /** What a hover shows: the language's extensions. Empty for a bare extension. */
  readonly hint: string
  /** The extensions that go when the tag is removed. */
  readonly extensions: readonly string[]
  readonly language: boolean
}

/**
 * The tags: each language with at least one of its extensions in the list, A to Z by name, then any
 * extension no language owns (a hand-written one), so nothing in the file is out of sight. Until
 * the language list has loaded every extension shows as its own tag. The file keeps its own order.
 */
const colorTags = computed<readonly ColorTag[]>(() => {
  const have = new Set(settings.editor.highlightExtensions)
  const covered = new Set<string>()
  const tags: ColorTag[] = []
  for (const language of languages.value ?? []) {
    const extensions = usableExtensions(language)
    const on = extensions.filter((extension) => have.has(extension))
    if (on.length === 0) continue
    on.forEach((extension) => covered.add(extension))
    tags.push({
      key: `language:${language.name}`,
      label: language.name,
      hint: extensionsText(language),
      extensions,
      language: true,
    })
  }
  for (const extension of [...have].sort()) {
    if (covered.has(extension)) continue
    tags.push({
      key: `extension:${extension}`,
      label: `.${extension}`,
      hint: '',
      extensions: [extension],
      language: false,
    })
  }
  return tags
})

function removeTag(tag: ColorTag): void {
  delete refused[EXTENSIONS]
  set(
    EXTENSIONS,
    settings.editor.highlightExtensions.filter((have) => !tag.extensions.includes(have)),
  )
}

const bannerHint = computed(() => settingsFileState.broken)

const asking = computed(() => pendingSettingChange.value)
const askingLabel = computed(() => {
  const key = asking.value?.key
  if (key === null) return 'all settings'
  return SETTING_ROWS.find((row) => row.key === key)?.label ?? 'a setting'
})
const askingError = computed(() => {
  const pending = asking.value
  return pending === null ? null : (docMeta(pending.docId)?.saveError ?? null)
})

function answer(choice: 'save' | 'discard' | 'cancel'): void {
  void answered(resolvePendingSettingChange(choice), 'settings')
}

/** The control that last had the keyboard, outside the save first questions. */
let lastControl: HTMLElement | null = null
/** The control a question that waits was asked from. */
let askedFrom: HTMLElement | null = null
const screen = useTemplateRef<HTMLElement>('screen')

function noteControl(event: FocusEvent): void {
  const target = event.target
  if (target instanceof HTMLElement && target.closest('[data-question]') === null)
    lastControl = target
}

watch(
  () => pendingSettingChange.value ?? pendingKeybindingChange.value,
  (pending) => {
    if (pending !== null) askedFrom = lastControl
  },
  { flush: 'sync' },
)

/**
 * Waits for the answer to take effect, then gives the keyboard back to the control that asked. One
 * that is gone or switched off by then (the card of a deleted preset, a reset button with nothing
 * left to reset) leaves it on the shown category.
 */
async function answered(work: Promise<unknown>, file: string): Promise<void> {
  try {
    await work
  } catch (error) {
    console.error(`Could not answer the ${file} question`, error)
    return
  }
  // A save that failed keeps its question, and the keyboard stays on it.
  if (pendingSettingChange.value !== null || pendingKeybindingChange.value !== null) return
  await nextTick()
  const asker = askedFrom
  const usable = asker !== null && asker.isConnected && !asker.matches(':disabled')
  const target = usable
    ? asker
    : (screen.value?.querySelector<HTMLElement>('[data-settings-category][aria-current]') ??
      screen.value?.querySelector<HTMLElement>('[data-settings-category]'))
  target?.focus()
}

/** The question the Keyboard page's changes and the Advanced page's reset share. */
const askingShortcuts = computed(() => pendingKeybindingChange.value)
const askingShortcutsError = computed(() => {
  const pending = askingShortcuts.value
  return pending === null ? null : (docMeta(pending.docId)?.saveError ?? null)
})

function answerShortcuts(choice: 'save' | 'discard' | 'cancel'): void {
  void answered(resolvePendingKeybindingChange(choice), 'shortcuts')
}

/** Which reset the dialog asks about, and whether it is open. */
const resetKind = ref<ResetKind>('settings')
const resetOpen = ref(false)
const settingsHaveAny = computed(() => settingsHaveEntries())
const shortcutsHaveAny = computed(() => keybindingsHaveEntries())

function askReset(kind: ResetKind): void {
  resetKind.value = kind
  resetOpen.value = true
}

function resetAll(kind: ResetKind): void {
  const done =
    kind === 'settings'
      ? requestResetAllSettings()
      : requestKeybindingChange('all', 'all shortcuts')
  done.catch((error: unknown) => {
    console.error(`Could not reset all ${kind}`, error)
  })
}

function openKeybindingsFile(): void {
  runCommand(COMMAND_IDS.openKeybindingsFile).catch((error: unknown) => {
    console.error('Could not open keybindings.json', error)
  })
}

function openFile(): void {
  runCommand(COMMAND_IDS.openSettingsFile).catch((error: unknown) => {
    console.error('Could not open settings.json', error)
  })
}
</script>

<template>
  <div
    ref="screen"
    class="flex min-h-0 flex-1 flex-col"
    data-settings-view
    @focusin="noteControl"
  >
    <div
      v-if="bannerHint !== null"
      role="alert"
      class="flex shrink-0 items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
      data-settings-banner
    >
      <span class="min-w-0 flex-1">
        settings.json has a problem: {{ bannerHint.message }} The last good settings stay in use.
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        @click="openFile"
      >
        Open settings.json
      </Button>
    </div>
    <SaveFirstQuestion
      v-if="asking !== null"
      :question="asking"
      file="settings.json"
      :label="askingLabel"
      :error="askingError"
      data-settings-confirm
      @answer="answer"
    />
    <SaveFirstQuestion
      v-if="askingShortcuts !== null"
      :question="askingShortcuts"
      file="keybindings.json"
      :label="askingShortcuts.label"
      :error="askingShortcutsError"
      data-keyboard-confirm
      @answer="answerShortcuts"
    />
    <div class="flex min-h-0 flex-1">
      <nav
        aria-label="Settings groups"
        class="flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-none border-r border-border p-2"
      >
        <div class="relative mb-1.5">
          <Search
            class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            v-model="query"
            type="search"
            placeholder="Search settings"
            aria-label="Search settings"
            class="pr-7 pl-8"
            data-settings-search
          />
          <button
            v-if="query !== ''"
            type="button"
            aria-label="Clear search settings"
            class="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            data-settings-search-clear
            @click="query = ''"
          >
            <X class="size-3.5" />
          </button>
        </div>
        <button
          v-for="item in SETTINGS_CATEGORIES"
          :key="item.id"
          type="button"
          :data-settings-category="item.id"
          :aria-current="category === item.id && !searching ? 'page' : undefined"
          class="cursor-default rounded-sm px-3 py-1.5 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
          :class="
            category === item.id && !searching
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground'
          "
          @click="choose(item.id)"
        >
          {{ item.label }}
        </button>
      </nav>
      <section
        :aria-label="heading"
        class="min-w-0 flex-1 overflow-y-auto overscroll-none p-6"
        data-settings-panel
      >
        <div class="flex items-center justify-between gap-3">
          <h1
            class="min-w-0 text-lg font-medium"
            data-settings-heading
          >
            {{ heading }}
          </h1>
          <div
            v-if="showsKeyboard"
            class="relative w-64 max-w-[50%] shrink-0"
          >
            <Search
              class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              v-model="keyboardQuery"
              type="search"
              placeholder="Search shortcuts"
              aria-label="Search shortcuts"
              class="pr-7 pl-8"
              data-keyboard-search
              @keydown.escape="keyboardQuery = ''"
            />
            <button
              v-if="keyboardQuery !== ''"
              type="button"
              aria-label="Clear search shortcuts"
              class="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              data-keyboard-search-clear
              @click="keyboardQuery = ''"
            >
              <X class="size-3.5" />
            </button>
          </div>
        </div>
        <KeyboardPanel
          v-if="showsKeyboard"
          :query="keyboardQuery"
        />
        <div
          v-else
          class="mt-2"
        >
          <template
            v-for="(spec, at) in shown"
            :key="spec.key"
          >
            <template v-if="headingBefore(spec, at) === 'Theme colors'">
              <SubGroupHeading data-settings-themes-heading>Themes</SubGroupHeading>
              <ThemeList />
            </template>
            <!-- The theme colors have a Preview button at their heading: it opens the tab that shows them. -->
            <div
              v-if="headingBefore(spec, at) === 'Theme colors'"
              class="flex items-baseline justify-between gap-3"
            >
              <SubGroupHeading
                :first="at === 0"
                data-settings-group-heading="Theme colors"
              >
                Theme colors
              </SubGroupHeading>
              <HoverHint text="Open a preview of the theme beside Settings">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-theme-preview-open
                  @click="openThemePreviewTab()"
                >
                  Preview
                </Button>
              </HoverHint>
            </div>
            <SubGroupHeading
              v-else-if="headingBefore(spec, at) !== null"
              :first="at === 0"
              :data-settings-group-heading="headingBefore(spec, at)"
            >
              {{ headingBefore(spec, at) }}
            </SubGroupHeading>
            <SettingRow
              :setting-key="spec.key"
              :label="spec.label"
              :description="spec.description"
              :modified="spec.control.kind === 'pair' ? pairModified(spec) : isModified(spec.key)"
              :error="rowError(spec)"
              :locked="lockOf(spec.key)"
              :field-resets="spec.control.kind === 'pair'"
              :also-key="spec.control.kind === 'pair' ? spec.control.second : undefined"
              :stacked="spec.control.kind === 'fontPreset'"
              @reset="reset(spec.key)"
            >
              <FontPresetCards
                v-if="spec.control.kind === 'fontPreset'"
                :model-value="settings.fonts.preset"
                :customized="fontOverridesActive"
                :density="settings.fonts.density"
                @select="chooseFontPreset"
              />
              <div
                v-else-if="spec.control.kind === 'fontDensity'"
                class="flex flex-col items-end gap-1"
                data-font-density
              >
                <ChoiceGroup
                  :model-value="settings.fonts.density"
                  :options="DENSITY_CHOICES"
                  label="Font density"
                  item-attr="data-font-density-choice"
                  @update:model-value="(value: FontDensity) => set('fonts.density', value)"
                />
                <p
                  v-if="settings.fonts.density === 'compact'"
                  class="text-right text-xs text-muted-foreground"
                  data-font-density-effective
                >
                  Effective: {{ fontMetrics.effective.size }}px /
                  {{ fontMetrics.effective.lineHeight }} · Code
                  {{ fontMetrics.effective.codeSize }}px /
                  {{ fontMetrics.effective.codeLineHeight }}
                </p>
              </div>
              <Switch
                v-else-if="spec.control.kind === 'switch'"
                :model-value="valueOf(spec.key) === true"
                :aria-label="spec.label"
                @update:model-value="(on: boolean) => set(spec.key as 'devtools', on)"
              />
              <Input
                v-else-if="spec.control.kind === 'number'"
                :model-value="shownText(spec.key)"
                inputmode="decimal"
                :aria-label="spec.label"
                :aria-invalid="refused[spec.key] !== undefined ? true : undefined"
                @update:model-value="(text: string | number) => onType(spec.key, text)"
                @change="accept(spec)"
                @keydown.enter="accept(spec)"
                @keydown.esc="revert(spec.key)"
              />
              <div
                v-else-if="spec.control.kind === 'text' && spec.control.browse === true"
                class="flex items-center gap-2"
              >
                <Input
                  v-end-visible
                  :model-value="shownText(spec.key)"
                  :placeholder="spec.control.placeholder"
                  :aria-label="spec.label"
                  :aria-invalid="refused[spec.key] !== undefined ? true : undefined"
                  class="min-w-0 flex-1 text-right"
                  @update:model-value="(text: string | number) => onType(spec.key, text)"
                  @change="accept(spec)"
                  @blur="(event: FocusEvent) => showEnd(event.target as HTMLElement)"
                  @keydown.enter="accept(spec)"
                  @keydown.esc="revert(spec.key)"
                />
                <Button
                  type="button"
                  variant="outline"
                  :aria-label="`Browse for ${spec.label}`"
                  data-browse
                  @click="browse(spec)"
                >
                  Browse…
                </Button>
              </div>
              <Input
                v-else-if="spec.control.kind === 'text'"
                :model-value="shownText(spec.key)"
                :placeholder="spec.control.placeholder"
                :aria-label="spec.label"
                :aria-invalid="refused[spec.key] !== undefined ? true : undefined"
                @update:model-value="(text: string | number) => onType(spec.key, text)"
                @change="accept(spec)"
                @keydown.enter="accept(spec)"
                @keydown.esc="revert(spec.key)"
              />
              <div
                v-else-if="spec.control.kind === 'font'"
                class="flex flex-col gap-1"
              >
                <FontPicker
                  :model-value="shownText(spec.key)"
                  :label="spec.label"
                  :invalid="refused[spec.key] !== undefined"
                  :fonts="fonts"
                  :default-label="fontDefaultLabel(spec.control.family)"
                  @update:model-value="(text: string) => onType(spec.key, text)"
                  @accept="accept(spec)"
                  @revert="revert(spec.key)"
                  @open="loadFonts"
                />
                <p
                  class="truncate text-sm text-foreground"
                  :style="{ fontFamily: sampleStack(spec) }"
                  data-font-sample
                >
                  The quick brown fox jumps over the lazy dog
                </p>
              </div>
              <div
                v-else-if="spec.control.kind === 'pair'"
                class="grid grid-cols-[repeat(2,minmax(4.5rem,1fr))] gap-2"
                data-setting-pair
              >
                <div
                  v-for="field in pairFields(spec)"
                  :key="field.key"
                  class="flex min-w-0 flex-col gap-1"
                  :data-pair-field="field.key"
                >
                  <span class="flex h-6 items-center gap-1 text-xs text-muted-foreground">
                    {{ field.key === spec.key ? 'Size' : 'Line height' }}
                    <HoverHint
                      v-if="isModified(field.key)"
                      text="Reset to the default"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        :aria-label="`Reset ${field.label}`"
                        :data-setting-reset="field.key"
                        @click="reset(field.key)"
                      >
                        <RotateCcw />
                      </Button>
                    </HoverHint>
                  </span>
                  <Input
                    :model-value="shownText(field.key)"
                    inputmode="decimal"
                    :aria-label="field.label"
                    :aria-invalid="errorOf(field.key) !== null ? true : undefined"
                    @update:model-value="(text: string | number) => onType(field.key, text)"
                    @change="acceptKey(field.key, true)"
                    @keydown.enter="acceptKey(field.key, true)"
                    @keydown.esc="revert(field.key)"
                  />
                  <p
                    v-if="errorOf(field.key) !== null"
                    role="alert"
                    class="text-xs text-destructive"
                    :data-setting-error="field.key"
                  >
                    {{ errorOf(field.key) }}
                  </p>
                </div>
              </div>
              <div
                v-else-if="spec.control.kind === 'scale'"
                class="grid grid-cols-6 gap-1"
                data-heading-scale
              >
                <label
                  v-for="(_, index) in fontMetrics.base.headingScale"
                  :key="index"
                  class="flex flex-col items-center gap-0.5 text-xs text-muted-foreground"
                >
                  H{{ index + 1 }}
                  <Input
                    :model-value="scaleText(index)"
                    inputmode="decimal"
                    :aria-label="`Heading ${index + 1} size`"
                    :aria-invalid="refused[spec.key] !== undefined ? true : undefined"
                    class="px-1 text-center"
                    @update:model-value="(text: string | number) => onScaleType(index, text)"
                    @change="acceptScale"
                    @keydown.enter="acceptScale"
                    @keydown.esc="revertScale"
                  />
                </label>
              </div>
              <Select
                v-else-if="spec.control.kind === 'choice'"
                :model-value="choiceValue(spec)"
                :disabled="lockOf(spec.key) !== null"
                @update:model-value="(value) => set(spec.key as 'theme', String(value))"
              >
                <SelectTrigger
                  class="w-full"
                  :aria-label="spec.label"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="option in optionsOf(spec)"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </SelectItem>
                </SelectContent>
              </Select>
              <div
                v-else-if="spec.control.kind === 'folders'"
                class="flex flex-col gap-2"
                data-name-list
              >
                <ul class="flex flex-wrap gap-1">
                  <li
                    v-for="name in sortedNames(nameKey(spec.key))"
                    :key="name"
                    class="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                    data-name-chip
                  >
                    {{ name }}
                    <button
                      type="button"
                      class="cursor-default rounded-sm text-muted-foreground hover:text-foreground"
                      :aria-label="`Remove ${name}`"
                      @click="removeName(nameKey(spec.key), name)"
                    >
                      <X class="size-3" />
                    </button>
                  </li>
                </ul>
                <div class="flex gap-1">
                  <Input
                    v-model="nameDrafts[nameKey(spec.key)]"
                    placeholder="Add a name"
                    :aria-label="`Add to ${spec.label}`"
                    @keydown.enter.prevent="addName(nameKey(spec.key))"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    data-name-add
                    @click="addName(nameKey(spec.key))"
                  >
                    Add
                  </Button>
                </div>
                <Button
                  v-if="isModified(spec.key)"
                  type="button"
                  variant="outline"
                  size="sm"
                  data-name-reset
                  @click="reset(spec.key)"
                >
                  Reset to built-in list
                </Button>
              </div>
              <div
                v-else-if="spec.control.kind === 'extensions'"
                class="flex flex-col gap-2"
                data-highlight-extensions
              >
                <ul class="flex flex-wrap gap-1">
                  <HoverHint
                    v-for="tag in colorTags"
                    :key="tag.key"
                    :text="tag.hint"
                  >
                    <li
                      class="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                      data-extension-chip
                      :data-language-chip="tag.language ? 'true' : undefined"
                    >
                      {{ tag.label }}
                      <button
                        type="button"
                        class="cursor-default rounded-sm text-muted-foreground hover:text-foreground"
                        :aria-label="`Remove ${tag.label}`"
                        @click="removeTag(tag)"
                      >
                        <X class="size-3" />
                      </button>
                    </li>
                  </HoverHint>
                </ul>
                <Combobox
                  :model-value="''"
                  ignore-filter
                  @update:model-value="(value) => addLanguage(String(value))"
                  @update:open="loadLanguages"
                >
                  <ComboboxAnchor as-child>
                    <ComboboxTrigger as-child>
                      <Button
                        type="button"
                        variant="outline"
                        class="w-full justify-between font-normal"
                        aria-label="Add a language"
                        data-extension-picker
                      >
                        Add a language
                        <ChevronsUpDown class="opacity-50" />
                      </Button>
                    </ComboboxTrigger>
                  </ComboboxAnchor>
                  <ComboboxList>
                    <ComboboxInput
                      v-model="languageSearch"
                      placeholder="Search languages"
                    />
                    <p
                      v-if="languages === null"
                      class="px-2 py-2 text-center text-sm text-muted-foreground"
                    >
                      Loading languages…
                    </p>
                    <p
                      v-else-if="matchingLanguages.length === 0"
                      class="px-2 py-2 text-center text-sm text-muted-foreground"
                      data-language-empty
                    >
                      No language found.
                    </p>
                    <ComboboxViewport class="max-h-60">
                      <ComboboxGroup>
                        <ComboboxItem
                          v-for="language in matchingLanguages"
                          :key="language.name"
                          :value="language.name"
                          :disabled="allEnabled(language)"
                          data-language-item
                        >
                          <span class="flex min-w-0 flex-1 flex-col">
                            <span data-language-name>{{ language.name }}</span>
                            <HoverHint :text="extensionsText(language)">
                              <span
                                class="truncate text-xs text-muted-foreground!"
                                data-language-extensions
                                >{{ extensionsText(language) }}</span
                              >
                            </HoverHint>
                          </span>
                          <Check
                            v-if="allEnabled(language)"
                            class="size-4 shrink-0"
                          />
                        </ComboboxItem>
                      </ComboboxGroup>
                    </ComboboxViewport>
                  </ComboboxList>
                </Combobox>
                <Button
                  v-if="isModified(spec.key)"
                  type="button"
                  variant="outline"
                  size="sm"
                  data-extension-reset
                  @click="reset(spec.key)"
                >
                  Reset to the default list
                </Button>
              </div>
            </SettingRow>
          </template>
          <SettingRow
            v-if="showsActions"
            :setting-key="null"
            label="settings.json"
            description="The file behind these settings. Edit it by hand and this screen follows."
            :modified="false"
            :error="null"
            :locked="null"
          >
            <div class="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-[4.5rem]"
                :disabled="!settingsHaveAny"
                aria-label="Reset all settings"
                data-reset-all-settings
                @click="askReset('settings')"
              >
                Reset all
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-[10.25rem]"
                data-open-settings-file
                @click="openFile"
              >
                Open settings.json
              </Button>
            </div>
          </SettingRow>
          <SettingRow
            v-if="showsActions"
            :setting-key="null"
            label="keybindings.json"
            description="The file behind the shortcuts. Edit it by hand and the Keyboard group follows."
            :modified="false"
            :error="null"
            :locked="null"
          >
            <div class="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-[4.5rem]"
                :disabled="!shortcutsHaveAny"
                aria-label="Reset all shortcuts"
                data-reset-all-shortcuts
                @click="askReset('shortcuts')"
              >
                Reset all
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-[10.25rem]"
                data-open-keybindings-file
                @click="openKeybindingsFile"
              >
                Open keybindings.json
              </Button>
            </div>
          </SettingRow>
          <SettingRow
            v-if="showsActions"
            :setting-key="null"
            label="themes folder"
            description="Your own themes, one .json file each. Add or edit one and this screen follows."
            :modified="false"
            :error="null"
            :locked="null"
          >
            <div class="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-[10.25rem]"
                data-open-themes-folder
                @click="openThemesFolder"
              >
                Open themes folder
              </Button>
            </div>
          </SettingRow>
          <SettingRow
            v-if="showsActions"
            :setting-key="null"
            label="font-presets folder"
            description="Your custom font presets, one .json file each. Add or edit one and this screen follows."
            :modified="false"
            :error="null"
            :locked="null"
          >
            <div class="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-[10.25rem]"
                data-open-font-presets-folder
                @click="openFontPresetsFolder"
              >
                Open font presets folder
              </Button>
            </div>
          </SettingRow>
          <p
            v-if="shown.length === 0 && !showsActions"
            class="mt-2 text-sm text-muted-foreground"
            data-settings-empty
          >
            {{ searching ? 'No setting matches that.' : 'This group has no settings yet.' }}
          </p>
        </div>
        <ThemeColors v-if="showsColors">
          <template #user-options>
            <SettingRow
              setting-key="themes.hideContrastWarnings"
              label="Hide contrast warnings"
              description="Leave out the lines below about text that is hard to read on its background."
              :modified="isModified('themes.hideContrastWarnings')"
              :error="null"
              :locked="null"
              @reset="reset('themes.hideContrastWarnings')"
            >
              <Switch
                :model-value="settings.themes.hideContrastWarnings"
                aria-label="Hide contrast warnings"
                @update:model-value="(on: boolean) => set('themes.hideContrastWarnings', on)"
              />
            </SettingRow>
          </template>
        </ThemeColors>
      </section>
    </div>
    <ResetAllDialog
      v-model:open="resetOpen"
      :kind="resetKind"
      @confirm="resetAll"
    />
  </div>
</template>
