<script setup lang="ts">
import { Check, ChevronDown, Plus } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import HoverHint from '@/components/HoverHint.vue'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { shortcutLabel } from './commands'
import { COMMAND_IDS } from './defaultCommands'
import { detectPlatform } from './keybinding'
import TabStripItem from './TabStripItem.vue'
import {
  closeEveryTab,
  closeTabsToTheRight,
  closeOtherTabs,
  closeTab,
  copyTabPath,
  copyTabRelativePath,
  findTabReferences,
  keepNameBoxFocus,
  renameTab,
  OPEN_CONTAINING_FOLDER,
  revealTabInExplorer,
  revealTabInSidebar,
  tabMenuState,
  togglePinTab,
} from './tabMenu'
import { keepQuestionFocus } from '@/components/questionKeys'
import type { TabInfo } from './tabs'

/**
 * `focused` is true when this strip's pane is the active pane; `draggingId` is the tab being dragged.
 * `cycleMark` is the tab Ctrl+Tab has marked: while it is set the tab-list menu is open on that row.
 */
const {
  tabs,
  activeId,
  focused = true,
  draggingId = null,
  cycleMark = null,
} = defineProps<{
  tabs: readonly TabInfo[]
  activeId: string | null
  focused?: boolean
  draggingId?: string | null
  cycleMark?: string | null
}>()
const emit = defineEmits<{
  select: [id: string]
  /** A tab was chosen in the tab-list menu: unlike a click on the tab, it starts no drag or double-click. */
  pick: [id: string]
  close: [id: string]
  /** The pin icon of a pinned tab was clicked. */
  unpin: [id: string]
  /** The link icon of a linked tab was clicked. */
  unlink: [id: string]
  press: [id: string, event: PointerEvent]
  /** A tab was double-clicked: maximize its pane, or put the sizes back. */
  maximize: []
  /** The + button, or a double-click on blank space in the strip: a new file in this pane. */
  new: []
  /** The tab-list menu was dismissed (a click outside it) while Ctrl+Tab had it open. */
  cycleCancel: []
}>()

/** True while the chevron button has the tab-list menu open. */
const listOpen = ref(false)
/** The menu is open for the chevron's own open state, or for a Ctrl+Tab cycle. */
const menuOpen = computed(() => listOpen.value || cycleMark !== null)

function onMenuOpenChange(open: boolean): void {
  if (!open && cycleMark !== null) emit('cycleCancel')
  listOpen.value = open && cycleMark === null
}

/**
 * A menu a Ctrl+Tab cycle opened leaves the focus where it was: the keys that drive it are read by
 * the page, and the editor keeps its caret. The menu of the chevron keeps Reka's focus handling.
 */
let wasCycling = false
watch(
  () => cycleMark !== null,
  (now) => {
    if (now) wasCycling = true
  },
  { flush: 'sync' },
)
function openAutoFocus(event: Event): void {
  if (cycleMark !== null) event.preventDefault()
}
function closeAutoFocus(event: Event): void {
  if (wasCycling) event.preventDefault()
  wasCycling = false
  keepQuestionFocus(event)
}

/** A tab's menu closes: a rename box or a question it opened keeps the keyboard. */
function tabMenuClosed(event: Event): void {
  keepNameBoxFocus(event)
  keepQuestionFocus(event)
}

/** The marked row stays inside the menu's own scroll. */
watch(
  () => cycleMark,
  async (id) => {
    if (id === null) return
    await nextTick()
    document.body
      .querySelector<HTMLElement>(`[data-tab-list-item="${CSS.escape(id)}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  },
  { flush: 'post' },
)

const scroller = useTemplateRef<HTMLElement>('scroller')

/**
 * A double-click on blank space opens a new file. Blank means the scroller itself: a tab, or
 * anything inside one, is a different target, and the strip buttons sit outside the scroller.
 */
function onBlankDoubleClick(event: MouseEvent): void {
  if (event.target === scroller.value) emit('new')
}

/**
 * Scrolls the strip just far enough to show a tab, with no effect on any other scroller (a plain
 * `scrollIntoView` would move every ancestor too).
 */
function showTab(id: string): void {
  const strip = scroller.value
  const tab = [...(strip?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? [])].find(
    (element) => element.dataset.tabId === id,
  )
  if (!strip || !tab) return
  const bar = strip.getBoundingClientRect()
  const box = tab.getBoundingClientRect()
  if (box.left < bar.left) strip.scrollLeft += box.left - bar.left
  else if (box.right > bar.right) strip.scrollLeft += box.right - bar.right
}

/**
 * The active tab is brought into view when it changes, moves in the strip or is drawn at another
 * width (a new name, the link icon), and when a tab is added or removed, and at no other time. The
 * source is a string, so that a redraw with the same values does not run this: a strip scrolled by
 * hand would jump back under the pointer, and a press on a tab of a pane without the focus redraws
 * it, which lost the click.
 */
watch(
  () => {
    const at = tabs.findIndex((tab) => tab.id === activeId)
    return JSON.stringify([activeId, tabs.length, at, tabs[at]?.title, tabs[at]?.linked])
  },
  async () => {
    await nextTick()
    if (activeId !== null) showTab(activeId)
  },
  { flush: 'post' },
)

/** A mouse wheel turns the strip sideways, as a mouse has no horizontal wheel. */
function onWheel(event: WheelEvent): void {
  const strip = scroller.value
  if (!strip || event.ctrlKey || strip.scrollWidth <= strip.clientWidth) return
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
  event.preventDefault()
  strip.scrollLeft += event.deltaY
}

onMounted(() => {
  // Not through `@wheel`: a listener Vue adds is passive, and a passive one cannot cancel the scroll.
  scroller.value?.addEventListener('wheel', onWheel, { passive: false })
  if (activeId !== null) showTab(activeId)
})
onBeforeUnmount(() => {
  scroller.value?.removeEventListener('wheel', onWheel)
})

const platform = detectPlatform()
const shortcut = (id: string): string | undefined => shortcutLabel(id, platform)

/** Each menu item runs for the tab that was right-clicked. A failure shows in the status bar. */
function run(action: () => Promise<unknown> | void): void {
  void Promise.resolve(action()).catch((error: unknown) => {
    console.error('Tab menu command failed', error)
  })
}
</script>

<template>
  <div
    data-tab-strip
    class="flex h-tabstrip shrink-0 items-stretch border-b border-border bg-tabstrip pt-2 text-tab-foreground select-none"
  >
    <div
      ref="scroller"
      role="tablist"
      class="flex min-w-0 flex-1 items-stretch overflow-x-auto overscroll-x-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      @dblclick="onBlankDoubleClick"
    >
      <ContextMenu
        v-for="tab in tabs"
        :key="tab.id"
      >
        <ContextMenuTrigger as-child>
          <TabStripItem
            :tab="tab"
            :active="tab.id === activeId"
            :focused="focused"
            :dragging="tab.id === draggingId"
            @select="emit('select', tab.id)"
            @close="emit('close', tab.id)"
            @unpin="emit('unpin', tab.id)"
            @unlink="emit('unlink', tab.id)"
            @press="(event) => emit('press', tab.id, event)"
            @maximize="emit('maximize')"
          />
        </ContextMenuTrigger>
        <ContextMenuContent
          data-tab-menu
          @close-auto-focus="tabMenuClosed"
        >
          <ContextMenuItem @select="run(() => closeTab(tab.id))">
            Close
            <ContextMenuShortcut>{{ shortcut(COMMAND_IDS.closeTab) }}</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).canCloseOthers"
            @select="run(() => closeOtherTabs(tab.id))"
          >
            Close Others
          </ContextMenuItem>
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).canCloseToTheRight"
            @select="run(() => closeTabsToTheRight(tab.id))"
          >
            Close to the Right
          </ContextMenuItem>
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).canCloseAll"
            @select="run(() => closeEveryTab(tab.id))"
          >
            Close All
            <ContextMenuShortcut>{{ shortcut(COMMAND_IDS.closeAll) }}</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem @select="togglePinTab(tab.id)">
            {{ tabMenuState(tab.id).pinned ? 'Unpin Tab' : 'Pin Tab' }}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).hasPath"
            @select="run(() => copyTabPath(tab.id))"
          >
            Copy Path
          </ContextMenuItem>
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).hasPath"
            @select="run(() => copyTabRelativePath(tab.id))"
          >
            Copy Relative Path
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).hasPath"
            @select="run(() => revealTabInExplorer(tab.id))"
          >
            {{ OPEN_CONTAINING_FOLDER }}
          </ContextMenuItem>
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).canRevealInSidebar"
            @select="run(() => revealTabInSidebar(tab.id))"
          >
            Reveal in Sidebar
          </ContextMenuItem>
          <ContextMenuSeparator />
          <!-- A disabled item takes no pointer events, so the tooltip sits on a wrapper. -->
          <Tooltip :disabled="tabMenuState(tab.id).renameWhyNot === null">
            <TooltipTrigger as-child>
              <div data-rename-item>
                <ContextMenuItem
                  :disabled="!tabMenuState(tab.id).canRename"
                  @select="run(() => renameTab(tab.id))"
                >
                  Rename...
                  <ContextMenuShortcut>{{ shortcut(COMMAND_IDS.rename) }}</ContextMenuShortcut>
                </ContextMenuItem>
              </div>
            </TooltipTrigger>
            <TooltipContent
              data-rename-why
              side="right"
            >
              {{ tabMenuState(tab.id).renameWhyNot }}
            </TooltipContent>
          </Tooltip>
          <ContextMenuItem
            :disabled="!tabMenuState(tab.id).hasPath"
            @select="run(() => findTabReferences(tab.id))"
          >
            Find File References
            <ContextMenuShortcut>{{ shortcut(COMMAND_IDS.findReferences) }}</ContextMenuShortcut>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
    <div
      data-tab-actions
      class="flex shrink-0 items-center gap-0.5 px-1"
    >
      <HoverHint
        text="New File"
        side="bottom"
      >
        <button
          type="button"
          aria-label="New file"
          data-new-tab
          tabindex="-1"
          class="flex size-6 items-center justify-center rounded-sm text-tab-foreground hover:bg-accent hover:text-accent-foreground"
          @click="emit('new')"
        >
          <Plus class="size-4" />
        </button>
      </HoverHint>
      <!--
        The hint is on a wrapper around the whole menu. A tooltip and a menu each anchor to the
        nearest popper root, so a trigger inside a tooltip's trigger leaves the menu with no anchor
        and it never leaves the corner of the window.
      -->
      <HoverHint
        text="Open Tabs"
        side="bottom"
      >
        <span class="flex">
          <DropdownMenu
            :open="menuOpen"
            @update:open="onMenuOpenChange"
          >
            <DropdownMenuTrigger as-child>
              <button
                type="button"
                aria-label="Open tabs"
                data-tab-list
                tabindex="-1"
                class="flex size-6 items-center justify-center rounded-sm text-tab-foreground hover:bg-accent hover:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground"
              >
                <ChevronDown class="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              class="w-auto max-w-96 min-w-56"
              data-tab-list-menu
              @open-auto-focus="openAutoFocus"
              @close-auto-focus="closeAutoFocus"
            >
              <DropdownMenuItem
                v-for="tab in tabs"
                :key="tab.id"
                class="whitespace-nowrap data-[marked=true]:bg-accent data-[marked=true]:text-accent-foreground"
                :data-tab-list-item="tab.id"
                :data-marked="tab.id === cycleMark"
                @select="emit('pick', tab.id)"
              >
                <Check
                  class="size-4 shrink-0"
                  :class="tab.id === activeId ? 'opacity-100' : 'opacity-0'"
                />
                <span class="truncate">{{ tab.title }}</span>
                <span
                  v-if="tab.dirty"
                  role="img"
                  aria-label="Unsaved changes"
                  class="ml-auto size-2 shrink-0 rounded-full bg-primary"
                />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </HoverHint>
    </div>
  </div>
</template>
