<script setup lang="ts">
import { computed } from 'vue'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import PaneView from './PaneView.vue'
import type { SplitNode } from './splitTree'
import { resizeSplit } from './store'

const { node, activePane } = defineProps<{ node: SplitNode; activePane: string }>()

/**
 * A group is rebuilt whenever its children change, so it always starts from the sizes in the
 * model. Resizing alone changes no key: sizes are written back when the drag ends, and the live
 * group already shows them, so nothing jumps.
 */
const groupKey = computed(() =>
  node.kind === 'split' ? `${node.id}:${node.children.map((child) => child.id).join(',')}` : '',
)

/**
 * The handle's grab margins. This must stay one object and never a literal in the template: a drag
 * draws the view again at every step, and the splitter registers a handle again when it is given a
 * new object, which drops the drag after its first step.
 */
const HIT_AREA = { coarse: 8, fine: 0 }

let latest: number[] = []
let dragging = false

/** True when the group reports what the model already holds, as it does once on mount. */
function sameSizes(sizes: readonly number[]): boolean {
  if (node.kind !== 'split' || sizes.length !== node.sizes.length) return false
  return sizes.every((size, index) => Math.abs(size - (node.sizes[index] ?? 0)) < 0.01)
}

function onLayout(sizes: number[]): void {
  if (node.kind !== 'split') return
  latest = sizes
  // A keyboard resize emits with no drag, so it is saved at once.
  if (!dragging && !sameSizes(sizes)) resizeSplit(node.id, sizes)
}

/**
 * The splitter listens for the press on the whole page, so the press lands on the editor next to
 * the handle, and its own focus is cancelled. The handle is focused when a drag starts instead, so
 * the arrow keys, which resize a focused handle, do not go to the editor's caret.
 */
function onDragging(isDragging: boolean, handleId: string): void {
  if (isDragging) document.getElementById(handleId)?.focus()
  dragging = isDragging
  if (!isDragging && node.kind === 'split') resizeSplit(node.id, latest)
}
</script>

<template>
  <PaneView
    v-if="node.kind === 'pane'"
    :pane="node"
    :active="node.id === activePane"
  />
  <ResizablePanelGroup
    v-else
    :id="node.id"
    :key="groupKey"
    :direction="node.direction === 'row' ? 'horizontal' : 'vertical'"
    @layout="onLayout"
  >
    <template
      v-for="(child, index) in node.children"
      :key="child.id"
    >
      <ResizableHandle
        v-if="index > 0"
        :id="`${node.id}-handle-${index}`"
        :hit-area-margins="HIT_AREA"
        class="z-10 -mr-[8px] -ml-[3px] w-[12px] bg-handle bg-clip-content pr-[8px] pl-[3px] before:pointer-events-none before:absolute before:inset-y-0 before:left-[3.5px] before:z-10 before:w-1 before:-translate-x-1/2 before:bg-handle-active before:opacity-0 after:hidden hover:bg-handle-active hover:before:opacity-100 focus-visible:ring-0 focus-visible:before:opacity-100 data-[state=drag]:bg-handle-active data-[state=drag]:before:opacity-100 data-[state=hover]:bg-handle-active data-[state=hover]:before:opacity-100 data-[orientation=vertical]:m-0 data-[orientation=vertical]:-mt-[5px] data-[orientation=vertical]:-mb-[7px] data-[orientation=vertical]:h-[13px] data-[orientation=vertical]:p-0 data-[orientation=vertical]:pt-[5px] data-[orientation=vertical]:pb-[7px] data-[orientation=vertical]:before:inset-y-auto data-[orientation=vertical]:before:top-[5.5px] data-[orientation=vertical]:before:left-0 data-[orientation=vertical]:before:h-1 data-[orientation=vertical]:before:w-full data-[orientation=vertical]:before:translate-x-0 data-[orientation=vertical]:before:-translate-y-1/2"
        @dragging="(isDragging: boolean) => onDragging(isDragging, `${node.id}-handle-${index}`)"
      />
      <ResizablePanel
        :id="child.id"
        :order="index"
        :default-size="node.sizes[index] ?? 50"
        :min-size="6"
        class="min-h-0 min-w-0"
      >
        <SplitNodeView
          :node="child"
          :active-pane="activePane"
        />
      </ResizablePanel>
    </template>
  </ResizablePanelGroup>
</template>
