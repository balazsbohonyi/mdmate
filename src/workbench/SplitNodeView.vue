<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, watch } from 'vue'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { holdPlaces, putPlacesBack } from './paneEditor'
import PaneView from './PaneView.vue'
import { registerSplit } from './splitMeasure'
import type { SplitNode } from './splitTree'
import { refloorMaximize, resizeSplit, workbenchLayout } from './store'

const { node, activePane } = defineProps<{ node: SplitNode; activePane: string }>()

/**
 * A group is rebuilt whenever its children change, so it always starts from the sizes in the
 * model. Resizing alone changes no key: sizes are written back when the drag ends, and the live
 * group already shows them, so nothing jumps. A maximize changes no key either: it would rebuild
 * every editor in the group. It sets the sizes of the live panels instead (see `showSizes`).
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

/** The least a panel can be dragged to, in percent. */
const MIN_PANEL = 6

/** What a panel offers its holder: the splitter's own methods, forwarded by the panel wrapper. */
interface PanelHandle {
  resize(size: number): void
  getSize(): number
}

const panels: (PanelHandle | null)[] = []
const maximized = computed(() => workbenchLayout.value.maximized !== undefined)

/**
 * A panel can be dragged down to `MIN_PANEL`, but a maximize leaves the panes beside the maximized
 * one at a floor that can be below it (a pane in a column shrinks to its tab strip), and the
 * splitter would lift such a panel back up to the minimum. So while maximized, a panel's minimum
 * is the lesser of the two.
 */
function minSizeOf(index: number): number {
  if (!maximized.value || node.kind !== 'split') return MIN_PANEL
  return Math.min(MIN_PANEL, Math.max((node.sizes[index] ?? MIN_PANEL) - 0.05, 0.1))
}

function setPanel(index: number, panel: unknown): void {
  panels[index] = (panel as PanelHandle | null) ?? null
}

let unregister: (() => void) | null = null
let watching: ResizeObserver | null = null
let watched: HTMLElement | null = null
let refloorTimer: ReturnType<typeof setTimeout> | undefined

/** How long the size of a split must stay put before the floors of a maximize are measured again. */
const REFLOOR_MS = 100

/**
 * Called after the size of the split changed while a pane is maximized (a window resize, a sidebar
 * toggled, a restart in a window of another size): the floors are measured again. A split with no
 * box, as when it is hidden, is skipped, since nothing can be measured then.
 */
function refloor(element: HTMLElement): void {
  clearTimeout(refloorTimer)
  refloorTimer = setTimeout(() => {
    if (!maximized.value) return
    const box = element.getBoundingClientRect()
    if (box.width > 0 && box.height > 0) refloorMaximize()
  }, REFLOOR_MS)
}

/**
 * The group's element is how a maximize turns a floor in pixels into a share of the split, and the
 * place to see that the split changed size, which leaves the floors of a maximize stale. A function
 * ref is called again at every draw, so the observer is made once per element.
 */
function bindGroup(instance: unknown): void {
  const element = (instance as { $el?: unknown } | null)?.$el
  const split = node.kind === 'split' && element instanceof HTMLElement
  unregister?.()
  unregister = split ? registerSplit(node.id, element) : null
  if (split && element === watched) return
  watching?.disconnect()
  watching = null
  watched = null
  if (split && typeof ResizeObserver !== 'undefined') {
    watched = element
    watching = new ResizeObserver(() => {
      refloor(element)
    })
    watching.observe(element)
  }
}
onBeforeUnmount(() => {
  unregister?.()
  watching?.disconnect()
  clearTimeout(refloorTimer)
})

let latest: number[] = []
let dragging = false
/**
 * True from the moment the model's sizes or the minimums change until the live panels show them.
 * The splitter reports a layout when its panels are set, and a change of minimum makes it lift a
 * panel that is below the new one: those reports are not a resize by hand and must not be saved.
 */
let setting = false

watch(
  () => [node.kind === 'split' ? node.sizes : null, maximized.value],
  () => {
    setting = true
    // The editors keep the line on top through the change of room that is about to come.
    holdPlaces()
  },
  { flush: 'sync' },
)

const SETTLED = 0.05

function shown(sizes: readonly number[]): boolean {
  return sizes.every((size, at) => {
    const live = panels[at]?.getSize()
    return live !== undefined && Math.abs(live - size) < SETTLED
  })
}

/**
 * Makes the live panels show the model's sizes, after the minimums have been redrawn. The splitter
 * has no setter for a whole layout, so each panel but the last is resized in turn from the first:
 * a resize hands the difference to the next panel, which leaves the last one with the rest.
 */
watch(
  () => [node.kind === 'split' ? node.sizes : null, maximized.value],
  async () => {
    const sizes = node.kind === 'split' ? node.sizes : null
    if (sizes === null) {
      setting = false
      return
    }
    await nextTick()
    for (let pass = 0; pass < 3 && !shown(sizes); pass++) {
      for (let at = 0; at < sizes.length - 1; at++) panels[at]?.resize(sizes[at] ?? 0)
      await nextTick()
    }
    await nextTick()
    setting = false
    putPlacesBack()
  },
  { flush: 'post' },
)

/** True when the group reports what the model already holds, as it does once on mount. */
function sameSizes(sizes: readonly number[]): boolean {
  if (node.kind !== 'split' || sizes.length !== node.sizes.length) return false
  return sizes.every((size, index) => Math.abs(size - (node.sizes[index] ?? 0)) < 0.01)
}

function onLayout(sizes: number[]): void {
  if (node.kind !== 'split') return
  latest = sizes
  // A keyboard resize emits with no drag, so it is saved at once.
  if (!dragging && !setting && !sameSizes(sizes)) resizeSplit(node.id, sizes)
}

/**
 * The splitter listens for the press on the whole page, so the press lands on the editor next to
 * the handle, and its own focus is cancelled. The handle is focused when a drag starts instead, so
 * the arrow keys, which resize a focused handle, do not go to the editor's caret.
 */
function onDragging(isDragging: boolean, handleId: string): void {
  if (isDragging) document.getElementById(handleId)?.focus()
  dragging = isDragging
  // A press and release on the line with no move says what the model has: nothing to save, and
  // saving it would end a maximize over a stray click.
  if (!isDragging && node.kind === 'split' && !sameSizes(latest)) resizeSplit(node.id, latest)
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
    :ref="bindGroup"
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
        :ref="(panel: unknown) => setPanel(index, panel)"
        :order="index"
        :default-size="node.sizes[index] ?? 50"
        :min-size="minSizeOf(index)"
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
