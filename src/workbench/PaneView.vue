<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { requestCloseTab } from '@/documents/store'
import { newUntitledTab } from '@/documents/untitled'
import EditorHost from './EditorHost.vue'
import FindBar from './FindBar.vue'
import { findBars } from './find'
import { focusActiveEditor } from './focus'
import ImageView from './ImageView.vue'
import LargeFileStrip from './LargeFileStrip.vue'
import PaneNotice from './PaneNotice.vue'
import { pinnedCount, type PaneNode } from './splitTree'
import { isLinked, unlinkTab } from './tabLinks'
import {
  focusPane,
  isTabRendered,
  selectTab,
  tabInfo,
  tabRecord,
  tabTitle,
  tabView,
  toggleMaximize,
  unpinTabById,
} from './store'
import { docIdOf } from './tabs'
import { beginTabDrag, tabDrag } from './tabDrag'
import { cancelCycle, markedTab, tabCycle } from './tabCycle'
import TabStrip from './TabStrip.vue'

// The Settings screen loads the first time its tab is shown (check-arch: settings-lazy), so a
// window that never opens it never pays for it.
const SettingsView = defineAsyncComponent(() => import('@/features/settings/SettingsView.vue'))
// The Theme preview loads the same way: the first time its tab is shown (theme-preview-lazy).
const ThemePreview = defineAsyncComponent(
  () => import('@/features/themes/preview/ThemePreview.vue'),
)

const { pane, active } = defineProps<{ pane: PaneNode; active: boolean }>()

const tabs = computed(() =>
  pane.tabs.map((id, at) => ({
    ...tabInfo(id),
    ...(at < pinnedCount(pane) ? { pinned: true } : {}),
    ...(isLinked(id) ? { linked: true } : {}),
  })),
)
const activeRecord = computed(() =>
  pane.activeTab === null ? undefined : tabRecord(pane.activeTab),
)
/** The tab Ctrl+Tab has marked in this pane, or null when no cycle is open here. */
const cycleMark = computed(() => {
  const cycle = tabCycle.value
  return cycle !== null && cycle.paneId === pane.id ? markedTab(cycle) : null
})
/** The document the pane's active tab shows, if it shows one. */
const activeDocId = computed(() => docIdOf(activeRecord.value) ?? null)
/** The image the pane's active tab shows, if it shows one. */
const activeImage = computed(() => {
  const record = activeRecord.value
  return record?.kind === 'image' ? record : null
})

/** True while the pane's active tab is the Settings tab. */
const activeSettings = computed(() => activeRecord.value?.kind === 'settings')

/** True while the pane's active tab is the Theme preview. */
const activePreview = computed(() => activeRecord.value?.kind === 'themePreview')

/** A click on a tab puts the caret in its editor, also when that tab was already the one shown (ISC-255). */
function onSelect(id: string): void {
  // The click ends a press on the strip: the maximize follows after the grace, so a second click
  // of a double-click on the tab still lands on it.
  selectTab(id, 'soon')
  focusActiveEditor()
}

/** A tab chosen in the tab-list menu: no drag or double-click can follow, so the maximize follows at once. */
function onPick(id: string): void {
  selectTab(id)
  focusActiveEditor()
}

/**
 * A press in the pane gives it the focus. While another pane is maximized, that also moves the
 * maximize here, except for a press on a button (close, pin, unlink, new tab, the tab list, and the
 * buttons of the notices) and for any other mouse button: the layout must not shift under the
 * pointer before a click on a button is done, or the right-click menu opens at a place that moved.
 * A button that opens or selects something moves the maximize when it does (the store follows it).
 * A press on the tab strip moves it after a short grace instead: it may start a drag out of a tab,
 * or be the first half of a double-click, and either needs the layout to hold still.
 */
function onPanePress(event: PointerEvent): void {
  const target = event.target instanceof Element ? event.target : null
  const onButton = target !== null && target.closest('button') !== null
  const onStrip = target !== null && target.closest('[data-tab-strip]') !== null
  focusPane(pane.id, event.button !== 0 || onButton ? 'never' : onStrip ? 'soon' : 'now')
}

function startDrag(id: string, event: PointerEvent): void {
  beginTabDrag(event, {
    id,
    title: tabTitle(id),
    paneId: pane.id,
    paneTabCount: pane.tabs.length,
    pinned: pane.tabs.indexOf(id) < pinnedCount(pane),
  })
}
</script>

<template>
  <section
    class="flex h-full min-h-0 min-w-0 flex-col bg-background"
    :data-pane-id="pane.id"
    :data-active="active"
    @pointerdown.capture="onPanePress"
  >
    <TabStrip
      :tabs="tabs"
      :active-id="pane.activeTab"
      :focused="active"
      :dragging-id="tabDrag?.tabId ?? null"
      :cycle-mark="cycleMark"
      @select="onSelect"
      @pick="onPick"
      @close="requestCloseTab"
      @unpin="unpinTabById"
      @unlink="unlinkTab"
      @press="startDrag"
      @maximize="toggleMaximize(pane.id)"
      @new="void newUntitledTab(pane.id)"
      @cycle-cancel="cancelCycle"
    />
    <div
      data-pane-body
      class="flex min-h-0 flex-1 flex-col"
    >
      <template v-if="activeDocId !== null && pane.activeTab !== null">
        <PaneNotice
          :doc-id="activeDocId"
          :tab-id="pane.activeTab"
        />
        <div class="min-h-0 flex-1">
          <EditorHost
            :tab-id="pane.activeTab"
            :active="active"
            :view="tabView(pane.activeTab)"
            :rendered="isTabRendered(pane.activeTab)"
          />
        </div>
        <FindBar
          v-if="findBars.has(pane.id)"
          :pane-id="pane.id"
          :tab-id="pane.activeTab"
          :doc-id="activeDocId"
        />
        <LargeFileStrip
          :doc-id="activeDocId"
          :tab-id="pane.activeTab"
        />
      </template>
      <ImageView
        v-else-if="activeImage !== null"
        :key="pane.activeTab ?? ''"
        :tab-id="pane.activeTab ?? ''"
        :path="activeImage.path"
        :size="activeImage.size"
      />
      <SettingsView
        v-else-if="activeSettings"
        :key="pane.activeTab ?? ''"
        :tab-id="pane.activeTab ?? ''"
      />
      <ThemePreview
        v-else-if="activePreview"
        :key="pane.activeTab ?? ''"
      />
      <div
        v-else
        class="flex flex-1 items-center justify-center text-muted-foreground"
      >
        Open a file to start writing.
      </div>
    </div>
  </section>
</template>
