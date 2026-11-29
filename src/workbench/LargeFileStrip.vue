<script setup lang="ts">
import { computed } from 'vue'
import { largeFileNotice } from '@/documents/largeFile'
import { docMeta } from '@/documents/meta'
import { shortcutLabel } from './commands'
import { COMMAND_IDS } from './defaultCommands'
import { detectPlatform } from './keybinding'
import { isTabRendered } from './store'

// The strip at the foot of a pane whose Markdown tab shows its source because of its size. It has
// no way to be closed: it goes when the tab is rendered.
const { docId, tabId } = defineProps<{ docId: number; tabId: string }>()

const shown = computed(() => {
  const meta = docMeta(docId)
  return meta?.plainSource === true && meta.kind === 'markdown' && !isTabRendered(tabId)
})
const text = computed(() =>
  largeFileNotice(shortcutLabel(COMMAND_IDS.toggleRawSource, detectPlatform())),
)
</script>

<template>
  <div
    v-if="shown"
    role="status"
    data-testid="large-file-strip"
    class="bg-warning-strip text-warning-strip-foreground shrink-0 px-3 py-1.5 text-chrome"
  >
    {{ text }}
  </div>
</template>
