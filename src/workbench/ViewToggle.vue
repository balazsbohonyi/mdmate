<script setup lang="ts">
import { Glasses, Pencil } from '@lucide/vue'
import { computed } from 'vue'
import HoverHint from '@/components/HoverHint.vue'
import type { TabView } from './tabs'
import { openLinkedView } from './linkedScroll'
import { toggleReading, viewButtonHint } from './viewMode'

/**
 * The button over the top right of a Markdown tab's content: it shows the view a press goes to, the
 * glasses to read and the pencil to edit, and a press changes only this tab. It is laid over the
 * editor and takes no room from the text. With a minimap its centre is on the minimap's left edge,
 * so half of it covers the minimap; with none it stands a few pixels from the scrollbar.
 */
const { tabId, view, right, minimap } = defineProps<{
  tabId: string
  view: TabView
  /** How far from the right edge the minimap and the scrollbar reach in, in CSS pixels. */
  right: number
  /** The minimap's share of `right`: 0 when there is none. */
  minimap: number
}>()

/** The width and height of the button: 28 px made 25% larger. */
const SIZE = 35
/** The room between the button and the scrollbar when there is no minimap to cover. */
const GAP = 8

const reading = computed(() => view === 'reading')
const hint = computed(() => viewButtonHint(view))
const offset = computed(() => (minimap > 0 ? right - SIZE / 2 : right + GAP))

function press(event: MouseEvent): void {
  // Ctrl+click is the other action of the button: open the other view to the right, or show the
  // partner the tab has. It never switches this tab.
  if (event.ctrlKey || event.metaKey) openLinkedView(tabId)
  else toggleReading(tabId)
}
</script>

<template>
  <HoverHint
    :text="hint"
    side="bottom"
  >
    <button
      type="button"
      data-view-toggle
      class="absolute top-1.5 z-10 flex size-[35px] items-center justify-center rounded-full border border-border bg-tabstrip text-tab-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      :style="{ right: `${String(offset)}px` }"
      :aria-label="reading ? 'Edit this file' : 'Read this file'"
      @mousedown.prevent
      @click="press"
    >
      <Pencil
        v-if="reading"
        class="size-5"
      />
      <Glasses
        v-else
        class="size-5"
      />
    </button>
  </HoverHint>
</template>
