<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  cancelRenameHeading,
  confirmRenameHeading,
  renameHeadingPrompt,
  slugPreviewFor,
} from './store'

const input = useTemplateRef<HTMLInputElement>('input')
const draft = ref('')
const updateLinks = ref(true)

const open = computed(() => renameHeadingPrompt.value !== null)
const oldSlug = computed(() => renameHeadingPrompt.value?.heading.slug ?? '')
const nextSlug = computed(() => slugPreviewFor(draft.value))
const canSubmit = computed(() => draft.value.trim() !== '')

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`
}

const linkSummary = computed(() => {
  const prompt = renameHeadingPrompt.value
  if (prompt === null) return ''
  if (prompt.loading) return 'Scanning workspace for matching heading links...'
  const plan = prompt.plan
  if (plan === null) return 'No matching heading links found.'
  const total = plan.sameFileLinks + plan.otherFileLinks
  if (total === 0) return 'No links point to this heading.'
  const parts: string[] = []
  if (plan.sameFileLinks > 0) {
    parts.push(`${String(plan.sameFileLinks)} in this file`)
  }
  if (plan.otherFileLinks > 0) {
    parts.push(
      `${String(plan.otherFileLinks)} in ${plural(plan.otherFiles, 'other file', 'other files')}`,
    )
  }
  return `Updates ${plural(total, 'link', 'links')} (${parts.join(', ')})`
})

watch(renameHeadingPrompt, async (next, prev) => {
  if (next !== null && (prev?.docId !== next.docId || prev.heading.line !== next.heading.line)) {
    draft.value = next.heading.rawText
    updateLinks.value = true
    await nextTick()
    const el = input.value
    if (el !== null) {
      el.focus()
      el.select()
    }
  }
})

function onOpenChange(next: boolean): void {
  if (!next) cancelRenameHeading()
}

function submit(): void {
  if (!canSubmit.value) return
  void confirmRenameHeading(draft.value, updateLinks.value)
}
</script>

<template>
  <Dialog
    :open="open"
    @update:open="onOpenChange"
  >
    <DialogContent
      data-rename-heading-dialog
      class="sm:max-w-md"
    >
      <DialogHeader>
        <DialogTitle>Rename Heading</DialogTitle>
        <DialogDescription class="text-compact">
          Rename this heading and update matching anchor links across the workspace.
        </DialogDescription>
      </DialogHeader>

      <form
        class="flex flex-col gap-3"
        @submit.prevent="submit"
      >
        <label class="flex flex-col gap-1.5 text-compact">
          <span class="font-medium text-foreground">New heading text</span>
          <input
            ref="input"
            v-model="draft"
            type="text"
            data-rename-heading-input
            class="h-8 w-full rounded-md border border-input bg-background px-2.5 text-chrome text-foreground outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring"
            @keydown.esc.stop.prevent="cancelRenameHeading"
          />
        </label>

        <div
          v-if="oldSlug !== ''"
          data-rename-heading-slug
          class="flex items-center gap-1.5 text-compact text-muted-foreground"
        >
          <span>#{{ oldSlug }}</span>
          <span aria-hidden="true">→</span>
          <span class="text-foreground">#{{ nextSlug || oldSlug }}</span>
        </div>

        <label
          class="flex cursor-pointer items-center gap-2 text-compact text-foreground select-none"
        >
          <input
            v-model="updateLinks"
            type="checkbox"
            data-rename-heading-update-links
            class="size-3.5 accent-primary"
          />
          <span>Update matching heading links</span>
        </label>

        <p
          data-rename-heading-summary
          class="text-compact text-muted-foreground"
        >
          {{ linkSummary }}
        </p>

        <DialogFooter class="mt-1">
          <Button
            type="button"
            variant="outline"
            @click="cancelRenameHeading"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            data-rename-heading-submit
            :disabled="!canSubmit"
          >
            Rename
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
