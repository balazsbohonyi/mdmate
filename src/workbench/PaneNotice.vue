<script setup lang="ts">
import { computed } from 'vue'
import { moveButtonFocus, vAskedFocus } from '@/components/questionKeys'
import { docMeta } from '@/documents/meta'
import {
  pendingClose,
  pendingRevert,
  resolveConflict,
  resolvePendingClose,
  resolvePendingRevert,
} from '@/documents/store'
import { pendingLink, resolvePendingLink } from '@/documents/links'
import { focusActiveEditor } from './focus'
import { findPane } from './splitTree'
import { workbenchLayout } from './store'

const { docId, tabId } = defineProps<{ docId: number; tabId: string }>()

const meta = computed(() => docMeta(docId))
const asking = computed(() => (pendingLink.value?.tabId === tabId ? pendingLink.value : null))

function answer(choice: 'open' | 'create' | 'cancel'): void {
  void settled(resolvePendingLink(choice), () => asking.value !== null, 'answer the link question')
}
const closing = computed(() => pendingClose.value?.tabId === tabId)
const reverting = computed(() => pendingRevert.value?.tabId === tabId)

function revert(choice: 'revert' | 'cancel'): void {
  void settled(resolvePendingRevert(choice), () => reverting.value, 'settle the revert')
}
const conflict = computed(() => meta.value?.conflict ?? null)

function settle(choice: 'mine' | 'theirs'): void {
  void settled(resolveConflict(docId, choice), () => conflict.value !== null, 'settle the conflict')
}

function resolve(choice: 'save' | 'discard' | 'cancel'): void {
  void settled(resolvePendingClose(choice), () => closing.value, 'settle the pending close')
}

/**
 * Waits for an answer to take effect, then puts the caret back in the editor, if the answered bar
 * is gone (a save that failed keeps its own) and its tab is still the one shown.
 */
async function settled(
  work: Promise<unknown>,
  stillAsked: () => boolean,
  what: string,
): Promise<void> {
  try {
    await work
  } catch (error) {
    console.error(`Could not ${what}`, error)
    return
  }
  const layout = workbenchLayout.value
  if (stillAsked() || findPane(layout, layout.activePane)?.activeTab !== tabId) return
  focusActiveEditor()
}
</script>

<template>
  <div
    v-if="closing"
    role="alert"
    class="flex shrink-0 items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
    @keydown="moveButtonFocus"
    @keydown.esc.stop.prevent="resolve('cancel')"
  >
    <span class="min-w-0 flex-1 truncate">
      Save the changes to {{ meta?.name }} before closing?
      <span
        v-if="meta?.saveError"
        class="text-destructive"
      >
        Could not save: {{ meta.saveError }}
      </span>
    </span>
    <button
      v-asked-focus="pendingClose"
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="resolve('save')"
    >
      Save
    </button>
    <button
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="resolve('discard')"
    >
      Don't save
    </button>
    <button
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="resolve('cancel')"
    >
      Cancel
    </button>
  </div>
  <div
    v-if="reverting"
    role="alert"
    data-testid="revert-confirm"
    class="flex shrink-0 items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
    @keydown="moveButtonFocus"
    @keydown.esc.stop.prevent="revert('cancel')"
  >
    <span class="min-w-0 flex-1 truncate">
      Throw away your changes to {{ meta?.name }} and reload it from disk?
    </span>
    <button
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="revert('revert')"
    >
      Revert
    </button>
    <button
      v-asked-focus="pendingRevert"
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="revert('cancel')"
    >
      Cancel
    </button>
  </div>
  <div
    v-if="asking !== null && asking.kind === 'open'"
    role="alert"
    data-testid="link-confirm"
    class="flex shrink-0 items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
    @keydown="moveButtonFocus"
    @keydown.esc.stop.prevent="answer('cancel')"
  >
    <span class="min-w-0 flex-1 truncate"> Open {{ asking.path }} in its default app? </span>
    <button
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="answer('open')"
    >
      Open
    </button>
    <button
      v-asked-focus="asking"
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="answer('cancel')"
    >
      Cancel
    </button>
  </div>
  <div
    v-if="asking !== null && asking.kind === 'create'"
    role="alert"
    data-testid="link-create-confirm"
    class="flex shrink-0 items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
    @keydown="moveButtonFocus"
    @keydown.esc.stop.prevent="answer('cancel')"
  >
    <span class="min-w-0 flex-1 truncate"> Create {{ asking.href }}? </span>
    <button
      v-asked-focus="asking"
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="answer('create')"
    >
      Create
    </button>
    <button
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="answer('cancel')"
    >
      Cancel
    </button>
  </div>
  <div
    v-if="conflict !== null"
    role="alert"
    data-testid="conflict-notice"
    class="flex shrink-0 items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
    @keydown="moveButtonFocus"
  >
    <span class="min-w-0 flex-1 truncate">
      {{ meta?.name }} changed on disk and no longer matches your text.
    </span>
    <button
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="settle('mine')"
    >
      Keep mine
    </button>
    <button
      type="button"
      class="rounded-sm px-2 py-0.5 hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
      @click="settle('theirs')"
    >
      Load theirs
    </button>
  </div>
  <div
    v-if="!closing && conflict === null && meta?.readOnly"
    role="status"
    class="shrink-0 border-b border-border bg-muted px-3 py-1.5 text-chrome text-muted-foreground"
  >
    Read-only:
    {{
      meta.readOnly === 'unsupported-encoding'
        ? "this file's encoding is not UTF-8 or UTF-16, so Flitmark shows it but will not save it."
        : 'saving it would change bytes you did not edit.'
    }}
  </div>
  <div
    v-else-if="!closing && conflict === null && meta?.saveError"
    role="alert"
    class="shrink-0 border-b border-border bg-muted px-3 py-1.5 text-chrome text-destructive"
  >
    Could not save {{ meta.name }}: {{ meta.saveError }}
  </div>
</template>
