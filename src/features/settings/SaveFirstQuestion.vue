<script setup lang="ts">
import { moveButtonFocus, vAskedFocus } from '@/components/questionKeys'
import { Button } from '@/components/ui/button'

/**
 * The bar shown while a change waits because the file's own tab holds edits that are not saved:
 * Save, Don't save, or Cancel the change. The Settings screen shows one for `settings.json` and one
 * for `keybindings.json`, whichever page asked.
 */
defineProps<{
  /** The pending change itself: a new one takes the keyboard again. */
  question: object
  file: string
  /** What the change is about: a setting's name, a command's title, or "all shortcuts". */
  label: string
  /** Why the last Save failed, or null. */
  error: string | null
}>()
const emit = defineEmits<{ answer: [choice: 'save' | 'discard' | 'cancel'] }>()
</script>

<template>
  <div
    role="alert"
    data-question
    class="flex shrink-0 items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
    @keydown="moveButtonFocus"
    @keydown.esc.stop.prevent="emit('answer', 'cancel')"
  >
    <span class="min-w-0 flex-1">
      {{ file }} has changes you have not saved. Save them before changing {{ label }}?
      <span
        v-if="error !== null"
        class="text-destructive"
      >
        Could not save: {{ error }}
      </span>
    </span>
    <Button
      v-asked-focus="question"
      type="button"
      variant="ghost"
      size="sm"
      @click="emit('answer', 'save')"
    >
      Save
    </Button>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      @click="emit('answer', 'discard')"
    >
      Don't save
    </Button>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      @click="emit('answer', 'cancel')"
    >
      Cancel
    </Button>
  </div>
</template>
