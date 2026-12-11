<script setup lang="ts">
import { watch } from 'vue'
import SplitNodeView from './SplitNodeView.vue'
import { followFocusSoon, holdFollow, workbenchLayout } from './store'
import { tabDrag } from './tabDrag'
import TabDragLayer from './TabDragLayer.vue'

// A press on a tab strip lets the maximize follow it after a grace (see `FOLLOW_GRACE_MS`). A drag
// out of the tab holds that switch, so the panes stay where they are for the drag; a drag that
// ends with no drop lets it go ahead. A drop moves the tab, and the store follows that itself.
watch(
  () => tabDrag.value !== null,
  (dragging) => {
    if (dragging) holdFollow()
    else followFocusSoon()
  },
)
</script>

<template>
  <div class="h-full min-h-0 w-full min-w-0 flex-1">
    <SplitNodeView
      :node="workbenchLayout.root"
      :active-pane="workbenchLayout.activePane"
    />
    <TabDragLayer />
  </div>
</template>
