<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { refreshRecent } from '@/documents/recent'
import { activeDocument, refreshMissing } from '@/documents/store'
import { Toaster } from '@/components/ui/sonner'
import AboutDialog from '@/features/about/AboutDialog.vue'
import RenameHeadingDialog from '@/features/headingRename/RenameHeadingDialog.vue'
import LicensesDialog from '@/features/licenses/LicensesDialog.vue'
import DiagramPanel from '@/features/diagramPanel/DiagramPanel.vue'
import { paletteMode } from '@/features/palette/state'
import DeleteDialog from '@/features/tree/DeleteDialog.vue'
import DeleteProgressDialog from '@/features/tree/DeleteProgressDialog.vue'
import { runCommand } from '@/workbench/commands'
import { registerDefaultCommands } from '@/workbench/defaultCommands'
import { refreshDevtools } from '@/workbench/devtools'
import { installKeybindings } from '@/workbench/keyboard'
import { installMouseHistory } from '@/workbench/mouseHistory'
import { installZoomWheel } from '@/workbench/zoomWheel'
import { activeTabId } from '@/workbench/tabMenu'
import { sidebarVisible } from '@/workbench/sidebar'
import { isZen, windowMode } from '@/workbench/windowMode'
import WorkbenchView from '@/workbench/WorkbenchView.vue'
import ActivityBar from './ActivityBar.vue'
import { buildMenuBar, findMenuItem } from './menuModel'
import MenuBar from './MenuBar.vue'
import { menuBarVisible, menuOpen, openMenuName } from './menuState'
import SidebarFrame from './SidebarFrame.vue'
import StatusBar from './StatusBar.vue'
import TitleBar from './TitleBar.vue'
import { dismissAllToasts } from './toasts'

// The pickers are code the user may never need, so they load the first time one opens.
const PaletteHost = defineAsyncComponent(() => import('@/features/palette/PaletteHost.vue'))

// The menu and the shortcuts both run commands from the registry, through `runCommand`.
const removeCommands = registerDefaultCommands()
const removeKeybindings = installKeybindings(window)
const removeMouseHistory = installMouseHistory(window)
const removeZoomWheel = installZoomWheel(window)
onUnmounted(() => {
  removeZoomWheel()
  removeMouseHistory()
  removeKeybindings()
  removeCommands()
})

// A toast is about what the user just tried, so it goes when they move to another tab: a tab
// switch, another pane taking the focus, or the tab closing all change the active tab.
watch(() => activeTabId(), dismissAllToasts)

// The menus are made again each time one opens, since some of what they show (whether an editor
// has anything to undo) is not reactive; the rest of the time they follow what is.
const menuStamp = ref(0)
const menus = computed(() => {
  void menuStamp.value
  return buildMenuBar()
})

function runMenuEntry(id: string): void {
  // A recent file or folder runs its own action; everything else is a command.
  const own = findMenuItem(menus.value, id)?.run
  const done = own === undefined ? runCommand(id) : own()
  done.catch((error: unknown) => {
    console.error(`Menu command "${id}" failed`, error)
  })
}

/**
 * Opening the menu, by the button, Ctrl+. or Alt+letter, is the moment to look again at what it
 * shows: recent files, a file that may be gone, and whether the developer tools are open.
 */
function menuOpened(): void {
  menuStamp.value += 1
  void refreshRecent()
  void refreshDevtools()
  const doc = activeDocument()
  if (doc !== undefined) void refreshMissing(doc.id)
}

// Every way in lands here: the button, Ctrl+. and Alt+letter.
watch(menuOpen, (open) => {
  if (open) menuOpened()
})

// Changing where the menus are puts the bar somewhere else, so an open menu is put away first.
watch([menuBarVisible, windowMode], () => {
  openMenuName.value = ''
})

/**
 * Whether the top menu row renders: always in visible mode (outside Zen), or temporarily while a
 * menu is open (e.g. Alt+F or Ctrl+.) in Full Screen compact mode and Zen mode.
 */
const showMenuRow = computed(
  () => (!isZen.value && menuBarVisible.value) || (windowMode.value !== 'normal' && menuOpen.value),
)

// A menu that stays open while another window has the focus would be a stray bar on screen.
function closeMenuOnBlur(): void {
  openMenuName.value = ''
}
onMounted(() => {
  window.addEventListener('blur', closeMenuOnBlur)
})
onUnmounted(() => {
  window.removeEventListener('blur', closeMenuOnBlur)
})
</script>

<template>
  <div class="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
    <TitleBar
      v-if="windowMode === 'normal'"
      :menus="menus"
      @menu-select="runMenuEntry"
    />
    <!-- With the bar always visible it is a row of its own, across the window above everything else.
         In Full Screen compact mode it appears temporarily while a menu is open (e.g. Alt+F). -->
    <div
      v-if="showMenuRow"
      data-menu-row
      class="flex h-menubar shrink-0 items-stretch bg-popover text-popover-foreground select-none"
    >
      <MenuBar
        :menus="menus"
        @select="runMenuEntry"
      />
    </div>
    <div class="flex min-h-0 flex-1">
      <ActivityBar v-if="!isZen" />
      <SidebarFrame v-if="!isZen && sidebarVisible" />
      <main class="flex min-w-0 flex-1 flex-col">
        <WorkbenchView />
      </main>
    </div>
    <StatusBar v-if="!isZen" />
    <PaletteHost
      v-if="paletteMode !== null"
      :key="paletteMode"
      :mode="paletteMode"
    />
    <DiagramPanel />
    <AboutDialog />
    <LicensesDialog />
    <DeleteDialog />
    <DeleteProgressDialog />
    <RenameHeadingDialog />
    <Toaster
      position="bottom-right"
      expand
      close-button
      close-button-position="top-right"
      :visible-toasts="4"
    />
  </div>
</template>
