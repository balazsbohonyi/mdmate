// @vitest-environment jsdom
/**
 * Maximizing a pane by a double-click on its tab (P9.2-T46, ISC-1173, ISC-1174, ISC-1176), through
 * the real workbench and the real splitter. jsdom has no layout, so every split is given a box of
 * 1000 by 1000 px: a floor of 150 px in a row is then 15 percent, and a tab strip (which has no
 * box here) falls back to 40 px, which is 4 percent in a column.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { panesOf, type Direction } from '@/workbench/splitTree'
import {
  closeTabById,
  FOLLOW_GRACE_MS,
  focusPane,
  resetWorkbench,
  splitActivePane,
  toggleMaximize,
  workbenchLayout,
} from '@/workbench/store'
import { tabDrag } from '@/workbench/tabDrag'
import WorkbenchView from '@/workbench/WorkbenchView.vue'

/** Every element a ResizeObserver was told to watch, with what it is to call when that resizes. */
const observed: { target: Element; callback: () => void }[] = []

class FakeObserver {
  readonly #callback: () => void
  constructor(callback: () => void) {
    this.#callback = callback
  }
  observe = (target: Element): void => {
    observed.push({ target, callback: this.#callback })
  }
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
let now = 10_000
/** The width every split is given; a test changes it to stand for a window that was resized. */
let groupWidth = 1000

async function flush(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}

beforeEach(async () => {
  now = 10_000
  groupWidth = 1000
  observed.length = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  setHost(createMockHost({ files: { 'C:/n/a.md': '# A\n' } }))
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.hasAttribute('data-resize-handle')) {
      // The line sits where a maximized row of 85 / 15 has it.
      return this.getAttribute('data-orientation') === 'horizontal'
        ? new DOMRect(844, 0, 12, 1000)
        : new DOMRect(0, 844, 1000, 12)
    }
    return this.hasAttribute('data-panel-group')
      ? new DOMRect(0, 0, groupWidth, 1000)
      : new DOMRect()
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
  resetWorkbench()
  resetDocuments()
  vi.restoreAllMocks()
})

/** The sizes the panels of the first split show on screen, in percent. */
function shownSizes(): number[] {
  return [...document.querySelectorAll<HTMLElement>('[data-panel]')]
    .filter((panel) => panel.parentElement?.getAttribute('data-panel-group-id') === rootId())
    .map((panel) => Math.round(Number.parseFloat(panel.style.flexGrow) * 10) / 10)
}

function rootId(): string {
  const { root } = workbenchLayout.value
  if (root.kind !== 'split') throw new Error('expected a split')
  return root.id
}

function modelSizes(): number[] {
  const { root } = workbenchLayout.value
  if (root.kind !== 'split') throw new Error('expected a split')
  return root.sizes.map((size) => Math.round(size * 10) / 10)
}

function paneIds(): string[] {
  return panesOf(workbenchLayout.value).map((pane) => pane.id)
}

function tab(paneId: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-pane-id="${paneId}"] [data-tab-id]`)
  if (found === null) throw new Error(`no tab in ${paneId}`)
  return found
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Longer than the wait before the floors are measured again (`REFLOOR_MS` in SplitNodeView). */
const REFLOOR_WAIT = 220

function doubleClick(target: Element): void {
  target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
}

function press(target: Element, button = 0): void {
  target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button }))
}

async function twoPanes(direction: Direction = 'row'): Promise<void> {
  splitActivePane(direction)
  await flush()
}

describe('a double-click on a tab maximizes its pane (ISC-1173)', () => {
  it('gives the pane the room and the other a floor, in the live groups, without rebuilding the editors', async () => {
    await twoPanes('row')
    const editor = document.querySelector('[data-pane-id="p1"] .cm-editor')
    expect(editor).not.toBeNull()
    expect(shownSizes()).toEqual([50, 50])

    doubleClick(tab('p1'))
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    expect(modelSizes()).toEqual([85, 15])
    expect(shownSizes()).toEqual([85, 15])
    // The same editor object is still there: the group was not rebuilt.
    expect(document.querySelector('[data-pane-id="p1"] .cm-editor')).toBe(editor)
  })

  it('puts the sizes back on a second double-click, as they were', async () => {
    await twoPanes('row')
    doubleClick(tab('p1'))
    await flush()
    doubleClick(tab('p1'))
    await flush()
    expect(workbenchLayout.value.maximized).toBeUndefined()
    expect(modelSizes()).toEqual([50, 50])
    expect(shownSizes()).toEqual([50, 50])
  })

  it('shrinks the pane beside it in a column to its tab strip, which is below the usual least', async () => {
    await twoPanes('column')
    doubleClick(tab('p2'))
    await flush()
    // 40 px of 1000 is 4 percent, and the splitter's least is 6: it must show the 4.
    expect(modelSizes()).toEqual([4, 96])
    expect(shownSizes()).toEqual([4, 96])
    doubleClick(tab('p2'))
    await flush()
    expect(shownSizes()).toEqual([50, 50])
  })

  it('does nothing for a lone pane', async () => {
    const before = workbenchLayout.value
    doubleClick(tab('p1'))
    await flush()
    expect(workbenchLayout.value).toBe(before)
  })

  it('does nothing for a double-click on a tab button', async () => {
    await twoPanes('row')
    const close = document.querySelector('[data-pane-id="p1"] [aria-label="Close tab"]')
    expect(close).not.toBeNull()
    if (close) doubleClick(close)
    await flush()
    expect(workbenchLayout.value.maximized).toBeUndefined()
  })

  it('does not take what the splitter reports while it sets the panels for a resize by hand', async () => {
    await twoPanes('row')
    doubleClick(tab('p1'))
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    expect(modelSizes()).toEqual([85, 15])
  })

  it('keeps the maximize through a press and release on the handle with no move', async () => {
    await twoPanes('row')
    doubleClick(tab('p1'))
    await flush()
    const before = workbenchLayout.value
    const handle = document.querySelector('[data-resize-handle]')
    expect(handle).not.toBeNull()
    if (handle === null) return
    const at = (type: string, x: number): MouseEvent =>
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: 300,
        buttons: 1,
      })
    handle.dispatchEvent(at('mousemove', 850))
    handle.dispatchEvent(at('mousedown', 850))
    await flush()
    document.body.dispatchEvent(at('mouseup', 850))
    await flush()
    expect(workbenchLayout.value).toBe(before)
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
  })
})

describe('the maximize follows the focus (ISC-1174)', () => {
  /** Three panes in a row, with the first maximized. */
  async function threeWithFirstMaximized(): Promise<void> {
    splitActivePane('row')
    await flush()
    focusPane('p2')
    splitActivePane('row')
    await flush()
    doubleClick(tab('p1'))
    await flush()
    expect(shownSizes()).toEqual([70, 15, 15])
  }

  it('moves to a pane that is pressed, and keeps the sizes from before for the restore', async () => {
    await threeWithFirstMaximized()
    const third = paneIds()[2] ?? ''
    press(document.querySelector(`[data-pane-id="${third}"] [data-pane-body]`) ?? document.body)
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe(third)
    expect(shownSizes()).toEqual([15, 15, 70])

    now += 1000
    doubleClick(tab(third))
    await flush()
    expect(workbenchLayout.value.maximized).toBeUndefined()
    expect(shownSizes().map(Math.round)).toEqual([33, 33, 33])
  })

  it('moves to a pane a tab is chosen in, as Quick Open and the tab list do', async () => {
    await threeWithFirstMaximized()
    const second = paneIds()[1] ?? ''
    const id = tab(second).dataset.tabId ?? ''
    const { selectTab } = await import('@/workbench/store')
    selectTab(id)
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe(second)
  })

  it('does not move on a press on a button, nor on a right-click, so the layout stays under the pointer', async () => {
    await threeWithFirstMaximized()
    const second = paneIds()[1] ?? ''
    const close = document.querySelector(`[data-pane-id="${second}"] [aria-label="Close tab"]`)
    if (close) press(close)
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    expect(workbenchLayout.value.activePane).toBe(second)
    expect(shownSizes()).toEqual([70, 15, 15])

    press(tab(second), 2)
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    expect(shownSizes()).toEqual([70, 15, 15])
  })

  it('stays maximized when the double-click that began on a minimized pane ends', async () => {
    await threeWithFirstMaximized()
    const third = paneIds()[2] ?? ''
    // The press on the strip waits: the layout holds still for the second click, a double-click
    // event, which maximizes the pane it is on.
    press(tab(third))
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    expect(shownSizes()).toEqual([70, 15, 15])
    doubleClick(tab(third))
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe(third)
    expect(shownSizes()).toEqual([15, 15, 70])
    // The waiting switch has nothing left to do.
    await wait(FOLLOW_GRACE_MS + 60)
    expect(workbenchLayout.value.maximized?.paneId).toBe(third)
  })

  it('keeps the maximize on the pane when its own tab is pressed', async () => {
    await threeWithFirstMaximized()
    press(tab('p1'))
    await flush()
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    expect(shownSizes()).toEqual([70, 15, 15])
  })

  describe('a press on a tab strip holds the layout still for a moment', () => {
    it('moves the maximize once the grace has gone with no second press and no drag', async () => {
      await threeWithFirstMaximized()
      const third = paneIds()[2] ?? ''
      press(tab(third))
      await flush()
      expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
      await wait(FOLLOW_GRACE_MS + 80)
      expect(workbenchLayout.value.maximized?.paneId).toBe(third)
      expect(shownSizes()).toEqual([15, 15, 70])
    })

    it('does not move it when a drag out of the tab begins, and does when the drag is cancelled', async () => {
      await threeWithFirstMaximized()
      const third = paneIds()[2] ?? ''
      press(tab(third))
      tabDrag.value = {
        tabId: tab(third).dataset.tabId ?? '',
        title: 't',
        x: 0,
        y: 0,
        target: null,
      }
      await wait(FOLLOW_GRACE_MS + 80)
      expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
      expect(shownSizes()).toEqual([70, 15, 15])
      tabDrag.value = null
      await wait(FOLLOW_GRACE_MS + 80)
      expect(workbenchLayout.value.maximized?.paneId).toBe(third)
    })

    it('opens a tab for a double-click on blank space in a minimized pane, where it was pressed', async () => {
      await threeWithFirstMaximized()
      const third = paneIds()[2] ?? ''
      const strip = document.querySelector(`[data-pane-id="${third}"] [role="tablist"]`)
      expect(strip).not.toBeNull()
      if (strip === null) return
      expect(document.querySelectorAll(`[data-pane-id="${third}"] [data-tab-id]`)).toHaveLength(1)
      press(strip)
      await flush()
      expect(shownSizes()).toEqual([70, 15, 15])
      press(strip)
      doubleClick(strip)
      await flush()
      expect(document.querySelectorAll(`[data-pane-id="${third}"] [data-tab-id]`)).toHaveLength(2)
      // The new tab moved the maximize to its pane at once.
      expect(workbenchLayout.value.maximized?.paneId).toBe(third)
    })

    it('drops a waiting switch when a press on a button, or a right-click, comes before it', async () => {
      await threeWithFirstMaximized()
      const third = paneIds()[2] ?? ''
      const close = document.querySelector(`[data-pane-id="${third}"] [aria-label="Close tab"]`)
      expect(close).not.toBeNull()
      press(tab(third))
      if (close) press(close)
      await wait(FOLLOW_GRACE_MS + 80)
      expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
      expect(shownSizes()).toEqual([70, 15, 15])

      press(tab(third))
      press(tab(third), 2)
      await wait(FOLLOW_GRACE_MS + 80)
      expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
      expect(shownSizes()).toEqual([70, 15, 15])
    })

    it('presses in the editor, not on the strip, still move it at once', async () => {
      await threeWithFirstMaximized()
      const third = paneIds()[2] ?? ''
      press(document.querySelector(`[data-pane-id="${third}"] [data-pane-body]`) ?? document.body)
      await flush()
      expect(workbenchLayout.value.maximized?.paneId).toBe(third)
    })
  })
})

describe('the floors follow the size of the split while a pane is maximized', () => {
  /** What the splits' resize observers say when the window changed size. */
  function resized(): void {
    for (const { target, callback } of observed) {
      // The splitter watches its group too and reads the entries it is given; ours takes none.
      if (target.hasAttribute('data-panel-group') && callback.length === 0) callback()
    }
  }

  it('measures the floors again when the split gets another width', async () => {
    await twoPanes('row')
    doubleClick(tab('p1'))
    await flush()
    // 150 px of 1000 is 15 percent.
    expect(shownSizes()).toEqual([85, 15])
    groupWidth = 500
    resized()
    await wait(REFLOOR_WAIT)
    await flush()
    // The same 150 px of 500 is 30.
    expect(modelSizes()).toEqual([70, 30])
    expect(shownSizes()).toEqual([70, 30])
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    // The restore is not touched by any of it.
    doubleClick(tab('p1'))
    await flush()
    expect(shownSizes()).toEqual([50, 50])
  })

  it('does not touch a layout that is not maximized, nor one whose floors did not move', async () => {
    await twoPanes('row')
    const plain = workbenchLayout.value
    groupWidth = 500
    resized()
    await wait(REFLOOR_WAIT)
    expect(workbenchLayout.value).toBe(plain)

    groupWidth = 1000
    doubleClick(tab('p1'))
    await flush()
    const maximized = workbenchLayout.value
    resized()
    await wait(REFLOOR_WAIT)
    expect(workbenchLayout.value).toBe(maximized)
  })

  it('measures once for a run of resizes, after the last', async () => {
    await twoPanes('row')
    doubleClick(tab('p1'))
    await flush()
    groupWidth = 600
    resized()
    await wait(40)
    groupWidth = 500
    resized()
    // Not yet: the width has not stayed put.
    expect(modelSizes()).toEqual([85, 15])
    await wait(REFLOOR_WAIT)
    await flush()
    expect(modelSizes()).toEqual([70, 30])
  })
})

describe('layout changes while a pane is maximized (ISC-1175)', () => {
  async function threeWithFirstMaximized(): Promise<void> {
    splitActivePane('row')
    await flush()
    focusPane('p2')
    splitActivePane('row')
    await flush()
    toggleMaximize('p1')
    await flush()
    expect(shownSizes()).toEqual([70, 15, 15])
  }

  it('a new split restores the sizes first and shares the row in four', async () => {
    await threeWithFirstMaximized()
    focusPane('p1', 'never')
    splitActivePane('row')
    await flush()
    expect(workbenchLayout.value.maximized).toBeUndefined()
    expect(shownSizes()).toEqual([25, 25, 25, 25])
  })

  it('closing a minimized pane keeps the first pane maximized and shares the room again', async () => {
    await threeWithFirstMaximized()
    const second = paneIds()[1] ?? ''
    const id = tab(second).dataset.tabId ?? ''
    closeTabById(id)
    await flush()
    expect(paneIds()).toHaveLength(2)
    expect(workbenchLayout.value.maximized?.paneId).toBe('p1')
    expect(shownSizes()).toEqual([85, 15])
    // Restoring gives the two that are left what they had, in proportion.
    toggleMaximize('p1')
    await flush()
    expect(shownSizes()).toEqual([50, 50])
  })

  it('closing the maximized pane moves the maximize to the pane that takes the focus', async () => {
    await threeWithFirstMaximized()
    const id = tab('p1').dataset.tabId ?? ''
    closeTabById(id)
    await flush()
    expect(paneIds()).toHaveLength(2)
    expect(workbenchLayout.value.maximized?.paneId).toBe(workbenchLayout.value.activePane)
    expect([...shownSizes()].sort((a, b) => a - b)).toEqual([15, 85])
  })

  it('closing down to one pane leaves it alone, not maximized', async () => {
    splitActivePane('row')
    await flush()
    toggleMaximize('p1')
    await flush()
    closeTabById(tab('p2').dataset.tabId ?? '')
    await flush()
    expect(workbenchLayout.value.root.kind).toBe('pane')
    expect(workbenchLayout.value.maximized).toBeUndefined()
  })

  it('a keyboard resize of the handle ends the maximize and keeps the sizes it made', async () => {
    splitActivePane('row')
    await flush()
    toggleMaximize('p1')
    await flush()
    const handle = document.querySelector<HTMLElement>('[data-resize-handle]')
    expect(handle).not.toBeNull()
    handle?.focus()
    handle?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
    )
    await flush()
    expect(workbenchLayout.value.maximized).toBeUndefined()
    const [first = 0, second = 0] = modelSizes()
    expect(first).toBeLessThan(85)
    expect(second).toBeGreaterThan(15)
    expect(shownSizes()).toEqual(modelSizes())
  })
})
