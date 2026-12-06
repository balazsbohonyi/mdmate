<script setup lang="ts">
import { computed } from 'vue'
import { fileDrop, tabDrag } from './tabDrag'

/**
 * The drop preview, as inline geometry. An insertion bar in a strip is solid, a pane preview is a
 * tint with no border. It jumps from one target to the next: a glide was tried and the owner did not
 * like it, so nothing here may carry a transition.
 */
const preview = computed(() => {
  const target = tabDrag.value?.target ?? fileDrop.value
  if (!target) return null
  const { left, top, right, bottom } = target.preview
  return {
    // A bar marks a place between things: a spot in a strip, or in a document's text.
    solid: target.kind === 'strip' || target.kind === 'text',
    style: {
      left: `${left}px`,
      top: `${top}px`,
      width: `${right - left}px`,
      height: `${bottom - top}px`,
    },
  }
})

/** Room the label needs beside the pointer: its widest size plus a gap. */
const LABEL_ROOM_PX = 240

/** The label sits right of and below the pointer, and flips to its left near the window's right edge. */
const labelStyle = computed(() => {
  const drag = tabDrag.value
  if (!drag) return {}
  const top = `${drag.y + 12}px`
  return drag.x > window.innerWidth - LABEL_ROOM_PX
    ? { right: `${window.innerWidth - drag.x + 12}px`, top }
    : { left: `${drag.x + 12}px`, top }
})
</script>

<template>
  <div
    v-if="tabDrag"
    class="fixed inset-0 z-50 cursor-grabbing select-none"
    data-tab-drag-layer
  >
    <div
      v-if="preview"
      class="pointer-events-none fixed"
      :class="preview.solid ? 'bg-primary' : 'bg-drop-preview'"
      :style="preview.style"
      data-drop-preview
    />
    <div
      class="pointer-events-none fixed max-w-56 truncate rounded-sm border border-border bg-popover px-3 py-1 text-chrome text-popover-foreground shadow-md"
      :style="labelStyle"
      data-drag-label
    >
      {{ tabDrag.title }}
    </div>
  </div>
  <!-- A drag of files from the sidebar: the preview alone. A layer over the window would hide the
       tree's rows from the tree, which looks under the pointer for the folder to move into. -->
  <div
    v-else-if="preview"
    class="pointer-events-none fixed z-50"
    :class="preview.solid ? 'bg-primary' : 'bg-drop-preview'"
    :style="preview.style"
    data-drop-preview
  />
</template>
