// @vitest-environment jsdom
/**
 * A drag of the split handle follows the pointer for as long as the button is down (P9.2-T40,
 * ISC-1153). A hand moves the mouse in many small steps, and the splitter drops a drag whose handle
 * it registered again half way, so one jump proves nothing: these tests move step by step through
 * the real workbench and the real splitter. jsdom has no layout, so the boxes are given.
 *
 * The app compares all of the handle's props when a drag draws the view again; this test build
 * compares only those the template marks as changing, so the drag alone cannot show the fault here.
 * The cause is tested as itself: the margins object must stay the same one.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App, type SetupContext } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import type { Direction } from '@/workbench/splitTree'
import { resetWorkbench, splitActivePane, workbenchLayout } from '@/workbench/store'
import WorkbenchView from '@/workbench/WorkbenchView.vue'

/** The margins object the template gave the handle, once for every time the group drew its slot. */
const given: unknown[] = []

vi.mock('@/components/ui/resizable', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const { SplitterGroup } = await import('reka-ui')
  const read = (nodes: unknown): void => {
    if (Array.isArray(nodes)) {
      nodes.forEach(read)
      return
    }
    const node = nodes as { props?: Record<string, unknown> | null; children?: unknown }
    const margins = node.props?.['hit-area-margins']
    if (margins !== undefined) given.push(margins)
    if (Array.isArray(node.children)) read(node.children)
  }
  const ResizablePanelGroup = {
    inheritAttrs: false,
    setup(_: unknown, { attrs, slots }: SetupContext) {
      return () =>
        h(SplitterGroup, attrs as { direction: 'horizontal' | 'vertical' }, {
          default: () => {
            const nodes = slots.default?.()
            read(nodes)
            return nodes
          },
        })
    },
  }
  return { ...real, ResizablePanelGroup }
})

class FakeObserver {
  observe = (): undefined => undefined
  unobserve = (): undefined => undefined
  disconnect = (): undefined => undefined
}
Object.assign(globalThis, { ResizeObserver: FakeObserver })

beforeAll(() => {
  // jsdom has no layout; CodeMirror asks ranges for their boxes.
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

afterAll(() => {
  document.body.replaceChildren()
})

let app: App | null = null

async function flush(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}

beforeEach(async () => {
  setHost(createMockHost({ files: { 'C:/n/a.md': '# A\n' } }))
  // The group is 1000 by 1000, and the handle's box sits across its middle.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.hasAttribute('data-resize-handle')) {
      return this.getAttribute('data-orientation') === 'horizontal'
        ? new DOMRect(497, 0, 12, 1000)
        : new DOMRect(0, 495, 1000, 13)
    }
    return this.hasAttribute('data-panel-group') ? new DOMRect(0, 0, 1000, 1000) : new DOMRect()
  })
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp({ render: () => h(TooltipProvider, null, { default: () => h(WorkbenchView) }) })
  app.mount(root)
  await openPath('C:/n/a.md')
})

afterEach(() => {
  app?.unmount()
  app = null
  document.body.replaceChildren()
  given.length = 0
  resetWorkbench()
  resetDocuments()
  vi.restoreAllMocks()
})

function mouse(target: EventTarget, type: string, direction: Direction, along: number): void {
  const [clientX, clientY] = direction === 'row' ? [along, 300] : [300, along]
  target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, buttons: 1 }),
  )
}

function firstSize(): number {
  const { root } = workbenchLayout.value
  if (root.kind !== 'split') throw new Error('expected a split')
  return root.sizes[0] ?? 0
}

/** Presses on the line, moves in steps of 10 px, and releases. Gives the first pane's size by step. */
async function drag(direction: Direction, steps: number): Promise<number[]> {
  const handle = document.querySelector('[data-resize-handle]')
  const first = document.querySelector<HTMLElement>('[data-panel]')
  if (handle === null || first === null) throw new Error('expected a split view')
  mouse(handle, 'mousemove', direction, 500)
  mouse(handle, 'mousedown', direction, 500)
  await flush()
  const seen: number[] = []
  for (let step = 1; step <= steps; step++) {
    mouse(document.body, 'mousemove', direction, 500 + step * 10)
    await flush()
    seen.push(Math.round(Number.parseFloat(first.style.flexGrow)))
  }
  mouse(document.body, 'mouseup', direction, 500 + steps * 10)
  await flush()
  return seen
}

describe('a split handle follows the pointer through a whole drag (ISC-1153)', () => {
  it.each<Direction>(['row', 'column'])(
    'moves with every step in a %s split, saves the sizes on release, and drags again after',
    async (direction) => {
      splitActivePane(direction)
      await flush()
      expect(firstSize()).toBe(50)
      expect(await drag(direction, 5)).toEqual([51, 52, 53, 54, 55])
      expect(firstSize()).toBeCloseTo(55)
      await drag(direction, 3)
      expect(firstSize()).toBeCloseTo(58)
    },
  )

  it('gives the handle the same margins object every time the view is drawn: the splitter registers a handle again when it gets another one, and drops the drag', async () => {
    splitActivePane('row')
    await flush()
    await drag('row', 5)
    expect(given.length).toBeGreaterThan(2)
    expect(new Set(given).size).toBe(1)
  })
})
