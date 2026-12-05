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
 * editor and takes no room from the text; `right` keeps it left of the minimap and the scrollbar.
 */
const { tabId, view, right } = defineProps<{
  tabId: string
  view: TabView
  /** How far from the right edge the minimap and the scrollbar end, in CSS pixels. */
  right: number
}>()

const reading = computed(() => view === 'reading')
const hint = computed(() => viewButtonHint(view))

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
      class="absolute top-1.5 z-10 flex size-7 items-center justify-center rounded-md border border-border bg-background/80 text-muted-foreground shadow-xs backdrop-blur-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      :style="{ right: `${String(right + 8)}px` }"
      :aria-label="reading ? 'Edit this file' : 'Read this file'"
      @mousedown.prevent
      @click="press"
    >
      <Pencil
        v-if="reading"
        class="size-4"
      />
      <Glasses
        v-else
        class="size-4"
      />
    </button>
  </HoverHint>
</template>
