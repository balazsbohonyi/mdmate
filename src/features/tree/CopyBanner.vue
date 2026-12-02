<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { focusAnswer, moveButtonFocus } from '@/components/questionKeys'
import { baseName } from './model'
import { answerClash, cancelCopy, copyPrompt, currentClash } from './ops'

const applyToAll = ref(false)
const box = ref<HTMLElement | null>(null)

const name = computed(() => {
  const prompt = copyPrompt.value
  return prompt === null ? undefined : currentClash(prompt)
})
const folder = computed(() => {
  const prompt = copyPrompt.value
  return prompt === null ? '' : baseName(prompt.into)
})
/** How many names, this one included, still wait for an answer. */
const remaining = computed(() => {
  const prompt = copyPrompt.value
  return prompt === null ? 0 : prompt.clashes.length - prompt.answers.length
})
/** Why Replace is not offered for the name asked about, or null when it is. */
const kept = computed(() => copyPrompt.value?.kept.get(name.value ?? '') ?? null)

// A new question starts with "apply to all" off, and takes the keyboard on Keep both, which loses
// nothing, so the arrows, Escape and Enter work at once.
watch(
  () => copyPrompt.value?.answers.length,
  async (answered) => {
    applyToAll.value = false
    if (answered === undefined) return
    await nextTick()
    focusAnswer(box.value?.querySelector<HTMLElement>('[data-answer="keep-both"]'))
  },
  { flush: 'post' },
)
</script>

<template>
  <div
    v-if="copyPrompt !== null"
    ref="box"
    role="alertdialog"
    aria-label="Name already exists"
    data-copy-banner
    class="flex shrink-0 flex-col gap-2 border-b border-sidebar-border bg-sidebar-accent/40 p-3 text-chrome"
    @keydown="moveButtonFocus"
    @keydown.esc.stop="cancelCopy()"
  >
    <p class="break-words">
      <span class="font-medium">{{ name }}</span>
      already exists in
      <span class="font-medium">{{ folder }}</span
      >.
    </p>
    <div class="flex flex-wrap gap-1.5">
      <button
        v-if="kept === null"
        type="button"
        class="rounded border border-sidebar-border bg-sidebar px-2 py-1 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:bg-sidebar-accent focus-visible:text-sidebar-accent-foreground"
        data-answer="replace"
        @click="answerClash('replace', applyToAll)"
      >
        Replace
      </button>
      <button
        type="button"
        class="rounded border border-sidebar-border bg-sidebar px-2 py-1 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:bg-sidebar-accent focus-visible:text-sidebar-accent-foreground"
        data-answer="keep-both"
        @click="answerClash('keep-both', applyToAll)"
      >
        Keep both
      </button>
      <button
        type="button"
        class="rounded border border-sidebar-border bg-sidebar px-2 py-1 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:bg-sidebar-accent focus-visible:text-sidebar-accent-foreground"
        data-answer="skip"
        @click="answerClash('skip', applyToAll)"
      >
        Skip
      </button>
      <button
        type="button"
        class="rounded px-2 py-1 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:bg-sidebar-accent focus-visible:text-sidebar-accent-foreground"
        data-answer="cancel"
        @click="cancelCopy()"
      >
        Cancel
      </button>
    </div>
    <label
      v-if="remaining > 1"
      class="flex items-center gap-1.5 text-muted-foreground"
    >
      <input
        v-model="applyToAll"
        type="checkbox"
        data-apply-all
      />
      Apply to all {{ remaining }} names
    </label>
    <p class="text-muted-foreground">
      {{ kept ?? 'Replace sends the old one to the Recycle Bin first.' }}
    </p>
  </div>
</template>
