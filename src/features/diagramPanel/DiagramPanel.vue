<script setup lang="ts">
import { Copy, GripVertical, RotateCcw, Square, X, ZoomIn, ZoomOut } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import HoverHint from '@/components/HoverHint.vue'
import { Button } from '@/components/ui/button'
import { DIAGRAM_FONT_VARIABLES, drawDiagram } from '@/editor/diagram'
import { onDiagramsRedraw } from '@/editor/mermaid'
import {
  clampRect,
  firstPlace,
  moveRect,
  resizeRect,
  type Bounds,
  type PanelArea,
  type PanelEdge,
  type PanelRect,
} from './geometry'
import {
  clampPlacement,
  fitPlacement,
  isFitted,
  MAX_ZOOM,
  MIN_ZOOM,
  panPlacement,
  wheelFactor,
  ZOOM_STEP,
  zoomPlacement,
  type Placement,
  type Size,
} from './placement'
import { panelRect, setPanelRect } from './rect'
import { closePanel, panelShown } from './store'

/**
 * The preview panel (P9.2-T9): one diagram in a window of its own inside the main window, with a
 * header to move it by, edges and corners to resize it from, the wheel to zoom it about the pointer
 * and a drag to pan it. It never takes the focus (a press on it is not allowed to move it), so typing
 * stays in the editor, and it keeps the last good drawing while the text is wrong.
 */

/** How long after the last change of the text the diagram is drawn again, in ms. */
const REDRAW_MS = 200
/**
 * The width a diagram is laid out for, whatever the size of the panel: about the column of the page, so a
 * left-to-right flowchart stays left to right in a small panel and is scaled down to fit it, as in the page.
 */
const LAYOUT_WIDTH = 960
const EDGES: readonly PanelEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

const shown = panelShown
const open = computed(() => shown.value !== null)

const rect = ref<PanelRect>({ x: 0, y: 0, width: 0, height: 0 })
const transform = ref('')
const error = ref<string | null>(null)
const drawn = ref(false)
/** Which of the two hosts shows the drawing; Pele draws the next one in the other and they swap. */
const front = ref<0 | 1>(0)
const gesture = ref<'move' | 'resize' | 'pan' | null>(null)
/**
 * Where the size stands: `full` fills the window, and `free` is the panel's own size and place, the one the
 * owner dragged it to (or the first one, until a drag). The maximize button and a double click on the
 * header switch between the two.
 */
const sizing = ref<'free' | 'full'>('free')
/** How much larger than its natural size the maximized panel may draw a diagram that fits with room to spare. */
const FULL_LARGEST = 3
/** What the zoom buttons can still do: they follow the placement. */
const zoomState = ref({ canIn: false, canOut: false, fitted: true })

const viewport = useTemplateRef<HTMLElement>('viewport')
const hosts = [useTemplateRef<HTMLElement>('hostA'), useTemplateRef<HTMLElement>('hostB')] as const
const mounted: ({ destroy(): void } | null)[] = [null, null]

/** Null is the fitted placement; it follows the size of the viewport and of the drawing. */
let placement: Placement | null = null
let wanted: string | null = null
let drawing = false
let timer: ReturnType<typeof setTimeout> | undefined
let gone = false

/** The window under its title bar and over its status bar, so the panel cannot cover the window's own buttons. */
function boundsOf(): Bounds {
  const middle = document.querySelector('main')?.getBoundingClientRect()
  const usable = middle !== undefined && middle.height > 0
  return {
    left: 0,
    top: usable ? middle.top : 0,
    right: window.innerWidth,
    bottom: usable ? middle.bottom : window.innerHeight,
  }
}

/** The bottom right of the pane that holds the view the panel follows, or of the editor area. */
function areaOf(owner: object | null): PanelArea {
  const dom = (owner as { dom?: unknown } | null)?.dom
  const box =
    dom instanceof HTMLElement
      ? dom.getBoundingClientRect()
      : (document.querySelector('main')?.getBoundingClientRect() ?? null)
  return box === null || box.width === 0
    ? boundsOf()
    : { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
}

/** Where the panel is: where it was left, kept inside the window, or the first place. */
function place(owner: object | null): void {
  const saved = panelRect.value
  rect.value = saved === null ? firstPlace(areaOf(owner), boundsOf()) : clampRect(saved, boundsOf())
  sizing.value = 'free'
}

/** The whole of the window the panel may lie in: under the title bar, over the status bar. */
function fullRect(): PanelRect {
  const bounds = boundsOf()
  return {
    x: bounds.left,
    y: bounds.top,
    width: bounds.right - bounds.left,
    height: bounds.bottom - bounds.top,
  }
}

const sameRect = (a: PanelRect, b: PanelRect): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** What a drag ends with: a place that changed is kept, and is the owner's own; one that did not, is not. */
function keepDragged(start: PanelRect): void {
  if (sameRect(start, rect.value)) return
  setPanelRect(rect.value)
  sizing.value = 'free'
}

interface Sizes {
  readonly viewport: Size
  /** The drawing itself: its svg, which lies in the middle of a host that is laid out wider. */
  readonly content: Size
  /** Where the drawing's top-left corner is in its host. */
  readonly inset: { readonly x: number; readonly y: number }
}

/** `size` if it is a size at all (a svg that has no layout says 0), or `fallback`. */
const positive = (size: number | undefined, fallback: number): number =>
  size !== undefined && size > 0 ? size : fallback

function sizes(): Sizes | null {
  const view = viewport.value
  const host = hosts[front.value].value
  if (view === null || host === null) return null
  const svg = host.querySelector('svg')
  const content = {
    width: positive(svg?.clientWidth, host.offsetWidth),
    height: positive(svg?.clientHeight, host.offsetHeight),
  }
  const box = { width: view.clientWidth, height: view.clientHeight }
  if (box.width === 0 || box.height === 0 || content.width === 0 || content.height === 0)
    return null
  return {
    viewport: box,
    content,
    inset: { x: Math.max(0, (host.offsetWidth - content.width) / 2), y: 0 },
  }
}

/** The fitted placement: the natural size, or in the maximized panel up to `FULL_LARGEST` times it. */
function fitOf(found: Sizes): Placement {
  return fitPlacement(found.viewport, found.content, sizing.value === 'full' ? FULL_LARGEST : 1)
}

/** Puts the drawing where its placement says, after the viewport or the drawing changed size. */
function layout(): void {
  const found = sizes()
  if (found === null) return
  const fit = fitOf(found)
  let now = fit
  if (placement !== null) {
    now = clampPlacement(placement, found.viewport, found.content, fit)
    if (isFitted(now, fit)) placement = null
    else placement = now
  }
  zoomState.value = {
    canIn: now.scale < fit.scale * MAX_ZOOM - 1e-6,
    canOut: now.scale > fit.scale * MIN_ZOOM + 1e-6,
    fitted: isFitted(now, fit),
  }
  const x = now.x - found.inset.x * now.scale
  const y = now.y - found.inset.y * now.scale
  transform.value = `translate(${String(x)}px, ${String(y)}px) scale(${String(now.scale)})`
}

/** Applies a new placement made from the current one. */
function change(make: (now: Placement, found: Sizes, fit: Placement) => Placement): void {
  const found = sizes()
  if (found === null) return
  const fit = fitOf(found)
  placement = make(placement ?? fit, found, fit)
  layout()
}

function onWheel(event: WheelEvent): void {
  // Ctrl+wheel is the app's zoom (`workbench/zoomWheel.ts`).
  if (event.ctrlKey) return
  event.preventDefault()
  const box = viewport.value?.getBoundingClientRect()
  if (box === undefined) return
  const factor = wheelFactor(event.deltaY, event.deltaMode)
  change((now, found, fit) =>
    zoomPlacement(
      now,
      factor,
      event.clientX - box.left,
      event.clientY - box.top,
      found.viewport,
      found.content,
      fit,
    ),
  )
}

/** The zoom buttons: one step about the middle of the viewport. */
function zoomBy(factor: number): void {
  change((now, found, fit) =>
    zoomPlacement(
      now,
      factor,
      found.viewport.width / 2,
      found.viewport.height / 2,
      found.viewport,
      found.content,
      fit,
    ),
  )
}

/** Runs a drag: `move` for every mouse move, until the button is up. */
function drag(
  kind: 'move' | 'resize' | 'pan',
  event: MouseEvent,
  move: (dx: number, dy: number) => void,
  done?: () => void,
): void {
  if (event.button !== 0) return
  event.preventDefault()
  const startX = event.clientX
  const startY = event.clientY
  gesture.value = kind
  const finish = (): void => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', finish)
    gesture.value = null
    done?.()
  }
  const onMove = (next: MouseEvent): void => {
    // A release outside the window never reaches us as a mouseup.
    if (next.buttons === 0) {
      finish()
      return
    }
    move(next.clientX - startX, next.clientY - startY)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', finish)
}

function startMove(event: MouseEvent): void {
  const start = rect.value
  drag(
    'move',
    event,
    (dx, dy) => {
      rect.value = moveRect(start, dx, dy, boundsOf())
    },
    () => {
      keepDragged(start)
    },
  )
}

function startResize(edge: PanelEdge, event: MouseEvent): void {
  const start = rect.value
  drag(
    'resize',
    event,
    (dx, dy) => {
      rect.value = resizeRect(start, edge, dx, dy, boundsOf())
    },
    () => {
      keepDragged(start)
    },
  )
}

function startPan(event: MouseEvent): void {
  const found = sizes()
  if (found === null) return
  const start = placement ?? fitOf(found)
  drag('pan', event, (dx, dy) => {
    const now = sizes()
    if (now === null) return
    const fit = fitOf(now)
    placement = panPlacement(start, dx, dy, now.viewport, now.content, fit)
    layout()
  })
}

function resetView(): void {
  placement = null
  layout()
}

/**
 * The maximize button, or a double click on the header: from the panel's own size and place to the whole
 * window, and from the whole window back to the own one. The full size is not saved, so the own size
 * stays what was dragged, and the panel does not open that large again. Either way the diagram is fitted
 * again to the room it now has (a zoom made in the other size does not fit this one): in the whole window
 * a small diagram is drawn larger than its natural size, in the own size it is not.
 */
function toggleMaximized(): void {
  if (sizing.value === 'full') {
    place(shown.value?.owner ?? null)
  } else {
    rect.value = fullRect()
    sizing.value = 'full'
  }
  placement = null
  void nextTick(layout)
}

/** The window got smaller: the panel stays inside it. */
function keepInside(): void {
  if (!open.value) return
  rect.value = sizing.value === 'full' ? fullRect() : clampRect(rect.value, boundsOf())
}

/** Draws every text that was asked for, one at a time, newest last; a drawing that fails changes nothing. */
async function drawWanted(): Promise<void> {
  if (drawing) return
  drawing = true
  try {
    while (wanted !== null && !gone) {
      const code = wanted
      wanted = null
      const back = front.value === 0 ? 1 : 0
      const host = hosts[back].value
      if (host === null) return
      const entry = shown.value?.entry
      const outcome = await drawDiagram(host, code)
      if (gone || !open.value) {
        if (outcome.state === 'drawn') outcome.mounted.destroy()
        return
      }
      if (shown.value?.entry !== entry) {
        // The panel moved to another diagram, or was closed and opened again, while this one was being
        // drawn: it is not shown, and what was asked for since is drawn next.
        if (outcome.state === 'drawn') outcome.mounted.destroy()
        host.replaceChildren()
        continue
      }
      if (outcome.state === 'drawn') {
        const old = front.value
        mounted[old]?.destroy()
        mounted[old] = null
        hosts[old].value?.replaceChildren()
        mounted[back] = outcome.mounted
        front.value = back
        error.value = null
        drawn.value = true
        await nextTick()
        layout()
      } else {
        error.value =
          outcome.state === 'unsupported' ? 'This diagram type is not supported.' : outcome.message
      }
    }
  } finally {
    drawing = false
  }
}

function ask(code: string, at: number | 'now'): void {
  wanted = code
  clearTimeout(timer)
  if (at === 'now') void drawWanted()
  else timer = setTimeout(() => void drawWanted(), at)
}

/** Forgets the drawings, as the panel is shown on another diagram or closed. */
function clear(): void {
  clearTimeout(timer)
  wanted = null
  for (const index of [0, 1] as const) {
    mounted[index]?.destroy()
    mounted[index] = null
    hosts[index].value?.replaceChildren()
  }
  error.value = null
  drawn.value = false
  placement = null
  transform.value = ''
}

// A new diagram is drawn at once and from the fitted view; an edit of the one shown, after the last key.
watch(
  shown,
  (now, before) => {
    if (now === null) {
      clear()
      return
    }
    if (before?.entry !== now.entry) {
      clear()
      place(now.owner)
      ask(now.code, 'now')
    } else if (now.code !== before.code) {
      ask(now.code, REDRAW_MS)
    }
  },
  { flush: 'post' },
)

let observer: ResizeObserver | undefined
let stopRedraws: (() => void) | undefined
onMounted(() => {
  // A change of the document fonts: Pele measured its labels with the old ones, so the one shown is drawn again.
  stopRedraws = onDiagramsRedraw(() => {
    if (open.value && shown.value !== null) ask(shown.value.code, 'now')
  })
  // A panel opened before this one was mounted (a view restored at the start follows its caret at once).
  const now = shown.value
  if (now !== null) {
    place(now.owner)
    ask(now.code, 'now')
  }
  window.addEventListener('resize', keepInside)
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(layout)
  }
})
watch(
  () => [viewport.value, hosts[0].value, hosts[1].value],
  (elements) => {
    observer?.disconnect()
    for (const element of elements) if (element !== null) observer?.observe(element)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => {
  gone = true
  stopRedraws?.()
  window.removeEventListener('resize', keepInside)
  observer?.disconnect()
  clear()
})

const style = computed(() => ({
  left: `${String(rect.value.x)}px`,
  top: `${String(rect.value.y)}px`,
  width: `${String(rect.value.width)}px`,
  height: `${String(rect.value.height)}px`,
}))
const edgeClasses: Record<PanelEdge, string> = {
  n: 'left-3 right-3 top-0 h-1.5 cursor-ns-resize',
  s: 'bottom-0 left-3 right-4 h-1.5 cursor-ns-resize',
  e: 'bottom-4 right-0 top-3 w-1.5 cursor-ew-resize',
  w: 'bottom-3 left-0 top-3 w-1.5 cursor-ew-resize',
  ne: 'right-0 top-0 size-3 cursor-nesw-resize',
  nw: 'left-0 top-0 size-3 cursor-nwse-resize',
  se: 'bottom-0 right-0 size-4 cursor-nwse-resize',
  sw: 'bottom-0 left-0 size-3 cursor-nesw-resize',
}
const MOVE_HINT =
  'Drag to move. Drag an edge or corner to resize. Double-click to switch between your size and the whole window.'
const zoomStep = ZOOM_STEP
const layoutWidth = `${String(LAYOUT_WIDTH)}px`
</script>

<template>
  <section
    v-if="open"
    data-diagram-panel
    :data-origin="shown?.origin"
    :data-gesture="gesture ?? undefined"
    role="dialog"
    aria-label="Diagram preview"
    class="fixed z-40 flex flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
    :style="style"
    @mousedown.prevent
  >
    <header
      data-panel-header
      class="flex h-8 shrink-0 cursor-grab items-center justify-between border-b border-border bg-muted pr-1 pl-3 text-chrome text-muted-foreground select-none active:cursor-grabbing"
      @mousedown="startMove"
      @dblclick="toggleMaximized"
    >
      <HoverHint :text="MOVE_HINT">
        <span class="flex items-center gap-1.5">
          <GripVertical class="size-3.5 opacity-60" />
          Diagram preview
        </span>
      </HoverHint>
      <div
        class="flex items-center gap-0.5"
        @dblclick.stop
      >
        <HoverHint text="Zoom out">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Zoom out"
            data-panel-zoom-out
            :disabled="!zoomState.canOut"
            @mousedown.stop.prevent
            @click="zoomBy(1 / zoomStep)"
          >
            <ZoomOut />
          </Button>
        </HoverHint>
        <HoverHint text="Zoom in">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Zoom in"
            data-panel-zoom-in
            :disabled="!zoomState.canIn"
            @mousedown.stop.prevent
            @click="zoomBy(zoomStep)"
          >
            <ZoomIn />
          </Button>
        </HoverHint>
        <HoverHint text="Fit the diagram">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Fit the diagram"
            data-panel-zoom-reset
            :disabled="zoomState.fitted"
            @mousedown.stop.prevent
            @click="resetView"
          >
            <RotateCcw />
          </Button>
        </HoverHint>
        <HoverHint :text="sizing === 'full' ? 'Restore' : 'Maximize'">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            :aria-label="sizing === 'full' ? 'Restore' : 'Maximize'"
            data-panel-maximize
            :data-sizing="sizing"
            @mousedown.stop.prevent
            @click="toggleMaximized"
          >
            <Copy
              v-if="sizing === 'full'"
              class="size-3"
              :stroke-width="1.5"
            />
            <Square
              v-else
              class="size-3"
              :stroke-width="1.5"
            />
          </Button>
        </HoverHint>
        <HoverHint text="Close">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Close the preview"
            data-panel-close
            @mousedown.stop.prevent
            @click="closePanel"
          >
            <X />
          </Button>
        </HoverHint>
      </div>
    </header>
    <div
      ref="viewport"
      data-panel-viewport
      :style="DIAGRAM_FONT_VARIABLES"
      class="diagram-panel-viewport relative min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
      @wheel="onWheel"
      @mousedown="startPan"
      @dblclick="resetView"
    >
      <div
        ref="hostA"
        data-panel-host
        class="diagram-panel-host absolute top-0 left-0 origin-top-left"
        :class="{ invisible: front !== 0 }"
        :style="front === 0 ? { width: layoutWidth, transform } : { width: layoutWidth }"
      />
      <div
        ref="hostB"
        data-panel-host
        class="diagram-panel-host absolute top-0 left-0 origin-top-left"
        :class="{ invisible: front !== 1 }"
        :style="front === 1 ? { width: layoutWidth, transform } : { width: layoutWidth }"
      />
      <p
        v-if="!drawn && error === null"
        class="absolute inset-0 flex items-center justify-center text-chrome text-muted-foreground"
      >
        Drawing…
      </p>
    </div>
    <p
      v-if="error !== null"
      data-panel-error
      role="status"
      class="shrink-0 border-t border-border bg-destructive/10 px-3 py-1.5 text-chrome text-destructive"
    >
      {{ error }}
    </p>
    <div
      v-for="edge in EDGES"
      :key="edge"
      :data-panel-edge="edge"
      class="absolute z-10"
      :class="edgeClasses[edge]"
      @mousedown="startResize(edge, $event)"
    />
  </section>
</template>

<style scoped>
/*
 * Pele colours a diagram from these variables, which come from the theme's tokens, as they do for a
 * diagram in the page (`blocks/theme.ts`): a theme change re-skins a drawing with no redraw. The drawing sits
 * on the page background too, not the code container's lighter one, so its outlines, bands and bars have the
 * contrast measured for the page and look the same in the panel as in the note.
 */
.diagram-panel-viewport {
  --pele-bg: var(--background);
  --pele-fg: var(--foreground);
  --pele-muted: var(--muted-foreground);
  --pele-line: var(--muted-foreground);
  --pele-surface: var(--card);
  --pele-surface-alt: var(--muted);
  --pele-border: var(--diagram-outline);
  --pele-accent: var(--primary);
  --pele-error: var(--destructive);
  --pele-critical: var(--destructive);
  --pele-radius: var(--radius);
  --pele-series-1: var(--diagram-series-1);
  --pele-series-2: var(--diagram-series-2);
  --pele-series-3: var(--diagram-series-3);
  --pele-series-4: var(--diagram-series-4);
  --pele-series-5: var(--diagram-series-5);
  --pele-series-6: var(--diagram-series-6);
  --pele-series-7: var(--diagram-series-7);
  --pele-series-8: var(--diagram-series-8);
  background-color: var(--background);
  color: var(--foreground);
  font-family: var(--pele-font);
}
/* The lifelines of a sequence diagram, as in the page (blocks/theme.ts): the line colour, softened. */
.diagram-panel-host :deep(.pele-lifeline) {
  stroke: var(--pele-line);
  stroke-opacity: 0.75;
}
/* A Gantt task that is under way, as in the page (blocks/theme.ts): the fifth chart colour, solid. */
.diagram-panel-host :deep(.pele-gantt .pele-active rect) {
  fill: var(--diagram-series-5);
  fill-opacity: 1;
  stroke: var(--diagram-series-5);
}
.diagram-panel-host :deep(.pele-gantt .pele-active .pele-label) {
  fill: var(--background);
}
/* The filled section bands of a Gantt chart: the muted colour, as on the page (blocks/theme.ts). */
.diagram-panel-host :deep(.pele-gantt .pele-section-0) {
  fill: var(--muted);
}
/* A task that is done: the outline in the line colour, softened (blocks/theme.ts). */
.diagram-panel-host :deep(.pele-gantt .pele-done rect) {
  stroke: var(--pele-line);
  stroke-opacity: 0.9;
}
.diagram-panel-host :deep(svg) {
  display: block;
  margin: 0 auto;
}
</style>
