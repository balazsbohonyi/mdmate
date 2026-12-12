import { describe, expect, it } from 'vitest'
import {
  activatePane,
  activateTab,
  allTabs,
  closePane,
  closeTab,
  createLayout,
  deserialize,
  depthOf,
  findPane,
  isMaximized,
  isTabPinned,
  maximizePane,
  moveTab,
  moveTabToEdge,
  openTab,
  paneOfTab,
  panesOf,
  pinnedCount,
  pinTab,
  refloorMaximized,
  restoreMaximized,
  serialize,
  setSizes,
  splitPane,
  toggleMaximizePane,
  unpinTab,
  validateLayout,
  type Layout,
  type SplitBranch,
  type SplitNode,
} from '@/workbench/splitTree'

/** A layout with these tabs open in the first pane. */
function withTabs(...tabs: string[]): Layout {
  return tabs.reduce((layout, tab) => openTab(layout, tab), createLayout())
}

function expectValid(layout: Layout): void {
  expect(validateLayout(layout)).toEqual([])
}

function branch(node: SplitNode): SplitBranch {
  if (node.kind !== 'split') throw new Error('expected a split')
  return node
}

/** The id of the pane that holds a tab. */
function idOf(layout: Layout, tab: string): string {
  const pane = paneOfTab(layout, tab)
  if (!pane) throw new Error(`no pane holds ${tab}`)
  return pane.id
}

/** The sizes of a split, compared to the expected ones as percentages (floats, so close is enough). */
function expectSizes(node: SplitNode, expected: readonly number[]): void {
  const { sizes } = branch(node)
  expect(sizes).toHaveLength(expected.length)
  expected.forEach((size, at) => expect(sizes[at]).toBeCloseTo(size, 9))
}

/** The shape of a tree without ids or sizes: panes as their tab lists, splits as `row[...]`. */
function shape(node: SplitNode): string {
  if (node.kind === 'pane') return `[${node.tabs.join(',')}]`
  return `${node.direction}(${node.children.map(shape).join(' ')})`
}

describe('a new layout', () => {
  it('is one empty pane', () => {
    const layout = createLayout()
    expect(shape(layout.root)).toBe('[]')
    expect(layout.activePane).toBe('p1')
    expectValid(layout)
  })
})

describe('split right (ISC-28)', () => {
  it('makes two panes side by side, sharing the space equally', () => {
    const layout = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    const root = branch(layout.root)
    expect(root.direction).toBe('row')
    expect(shape(root)).toBe('row([a] [b])')
    expect(root.sizes).toEqual([50, 50])
    expectValid(layout)
  })

  it('makes the new pane the active one', () => {
    const layout = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    expect(findPane(layout, layout.activePane)?.tabs).toEqual(['b'])
  })

  it('can put the new pane before the old one', () => {
    const layout = splitPane(withTabs('a'), 'p1', 'row', 'before', ['b'])
    expect(shape(layout.root)).toBe('row([b] [a])')
  })

  it('adds an empty pane when no tab is given', () => {
    const layout = splitPane(withTabs('a'), 'p1', 'row')
    expect(shape(layout.root)).toBe('row([a] [])')
    expectValid(layout)
  })

  it('adds to the row it is already in, sharing the row in equal thirds (ISC-1170)', () => {
    const first = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    const second = splitPane(first, 'p2', 'row', 'after', ['c'])
    expect(shape(second.root)).toBe('row([a] [b] [c])')
    expectSizes(second.root, [100 / 3, 100 / 3, 100 / 3])
    expectValid(second)
  })

  it('shrinks the old panes in proportion when they were resized by hand (ISC-1170)', () => {
    const first = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    const resized = setSizes(first, branch(first.root).id, [20, 80])
    const after = splitPane(resized, 'p1', 'row', 'after', ['c'])
    expect(shape(after.root)).toBe('row([a] [c] [b])')
    expectSizes(after.root, [40 / 3, 100 / 3, 160 / 3])
    expectValid(after)
    const before = splitPane(resized, 'p2', 'row', 'before', ['c'])
    expect(shape(before.root)).toBe('row([a] [c] [b])')
    expectSizes(before.root, [40 / 3, 100 / 3, 160 / 3])
    expectValid(before)
  })

  it('shares a column in equal thirds too (ISC-1170)', () => {
    const first = splitPane(withTabs('a'), 'p1', 'column', 'after', ['b'])
    const second = splitPane(first, 'p2', 'column', 'after', ['c'])
    expect(shape(second.root)).toBe('column([a] [b] [c])')
    expectSizes(second.root, [100 / 3, 100 / 3, 100 / 3])
    const third = splitPane(second, 'p1', 'column', 'before', ['d'])
    expectSizes(third.root, [25, 25, 25, 25])
  })

  it('splits only the pane in a nested split, leaving the outer sizes alone (ISC-1170)', () => {
    const row = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    const next = splitPane(row, 'p2', 'column', 'after', ['c'])
    expectSizes(next.root, [50, 50])
    expectSizes(branch(next.root).children[1] ?? next.root, [50, 50])
  })

  it('refuses a tab that is already open, and a pane that does not exist', () => {
    const layout = withTabs('a')
    expect(splitPane(layout, 'p1', 'row', 'after', ['a'])).toBe(layout)
    expect(splitPane(layout, 'nope', 'row')).toBe(layout)
  })
})

describe('split down (ISC-29)', () => {
  it('makes two stacked panes', () => {
    const layout = splitPane(withTabs('a'), 'p1', 'column', 'after', ['b'])
    expect(shape(layout.root)).toBe('column([a] [b])')
    expect(branch(layout.root).sizes).toEqual([50, 50])
    expectValid(layout)
  })

  it('nests a column inside a row when the pane is already in a row', () => {
    const row = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    const layout = splitPane(row, 'p2', 'column', 'after', ['c'])
    expect(shape(layout.root)).toBe('row([a] column([b] [c]))')
    expectValid(layout)
  })
})

describe('nesting (ISC-30)', () => {
  /** row( column([a] row([c] [d])) [b] ): three levels of splits, each running a different way. */
  function threeLevels(): Layout {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    layout = splitPane(layout, 'p1', 'column', 'after', ['c'])
    const c = paneOfTab(layout, 'c')
    if (!c) throw new Error('c is missing')
    return splitPane(layout, c.id, 'row', 'after', ['d'])
  }

  it('builds three levels in mixed directions', () => {
    const layout = threeLevels()
    expect(shape(layout.root)).toBe('row(column([a] row([c] [d])) [b])')
    expect(depthOf(layout.root)).toBe(4)
    expectValid(layout)
  })

  it('keeps every pane reachable in reading order', () => {
    expect(panesOf(threeLevels()).flatMap((pane) => pane.tabs)).toEqual(['a', 'c', 'd', 'b'])
  })

  it('never nests a split inside a split that runs the same way', () => {
    // A column split of a pane that sits in a column joins that column instead.
    const layout = splitPane(threeLevels(), 'p1', 'column', 'after', ['e'])
    expect(shape(layout.root)).toBe('row(column([a] [e] row([c] [d])) [b])')
    expectValid(layout)
  })
})

describe('closing (ISC-31)', () => {
  it('removes a pane when its last tab closes, and the sibling takes the space', () => {
    const layout = closeTab(splitPane(withTabs('a'), 'p1', 'row', 'after', ['b']), 'b')
    expect(shape(layout.root)).toBe('[a]')
    expect(layout.root.kind).toBe('pane')
    expectValid(layout)
  })

  it('collapses a split left with one child', () => {
    const row = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    const nested = splitPane(row, 'p2', 'column', 'after', ['c'])
    expect(shape(closeTab(nested, 'c').root)).toBe('row([a] [b])')
  })

  it('merges a collapsed split into its parent when they run the same way', () => {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    layout = splitPane(layout, 'p2', 'column', 'after', ['c'])
    layout = splitPane(layout, paneOfTab(layout, 'c')?.id ?? '', 'row', 'after', ['d'])
    expect(shape(layout.root)).toBe('row([a] column([b] row([c] [d])))')

    const closed = closeTab(layout, 'b')
    expect(shape(closed.root)).toBe('row([a] [c] [d])')
    expectSizes(closed.root, [50, 25, 25])
    expectValid(closed)
  })

  it('shares the closed pane space among the others in proportion (ISC-1171)', () => {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    layout = splitPane(layout, 'p2', 'row', 'after', ['c'])
    layout = setSizes(layout, branch(layout.root).id, [20, 30, 50])

    expectSizes(closeTab(layout, 'b').root, [(20 / 70) * 100, (50 / 70) * 100])
    expectSizes(closeTab(layout, 'a').root, [(30 / 80) * 100, (50 / 80) * 100])
    expectSizes(closeTab(layout, 'c').root, [40, 60])
  })

  it('returns three equal panes to two equal halves when one closes (ISC-1171)', () => {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'column', 'after', ['b'])
    layout = splitPane(layout, 'p2', 'column', 'after', ['c'])
    expectSizes(layout.root, [100 / 3, 100 / 3, 100 / 3])
    for (const tab of ['a', 'b', 'c']) expectSizes(closeTab(layout, tab).root, [50, 50])
  })

  it('keeps the last pane, empty', () => {
    const layout = closeTab(withTabs('a'), 'a')
    expect(shape(layout.root)).toBe('[]')
    expect(panesOf(layout)).toHaveLength(1)
    expectValid(layout)
  })

  it('moves the active tab to a neighbour, preferring the one on the right', () => {
    const layout = activateTab(withTabs('a', 'b', 'c'), 'b')
    expect(findPane(closeTab(layout, 'b'), 'p1')?.activeTab).toBe('c')
    expect(findPane(closeTab(withTabs('a', 'b', 'c'), 'c'), 'p1')?.activeTab).toBe('b')
  })

  it('leaves the active tab alone when another tab closes', () => {
    const layout = activateTab(withTabs('a', 'b', 'c'), 'c')
    expect(findPane(closeTab(layout, 'a'), 'p1')?.activeTab).toBe('c')
  })

  it('moves the active pane to a neighbour when its pane closes', () => {
    const layout = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    expect(layout.activePane).toBe('p2')
    const closed = closeTab(layout, 'b')
    expect(closed.activePane).toBe('p1')
  })

  it('ignores a tab that is not open', () => {
    const layout = withTabs('a')
    expect(closeTab(layout, 'nope')).toBe(layout)
  })

  it('closes an empty pane, and the last pane just empties', () => {
    const split = splitPane(withTabs('a'), 'p1', 'row')
    expect(shape(closePane(split, 'p2').root)).toBe('[a]')
    expect(shape(closePane(withTabs('a', 'b'), 'p1').root)).toBe('[]')
  })
})

describe('moving a tab between panes (ISC-32)', () => {
  const two = (): Layout => splitPane(withTabs('a', 'b'), 'p1', 'row', 'after', ['c'])

  it('moves it to the end of the other pane and makes it active there', () => {
    const layout = moveTab(two(), 'a', 'p2')
    expect(shape(layout.root)).toBe('row([b] [c,a])')
    expect(findPane(layout, 'p2')?.activeTab).toBe('a')
    expect(layout.activePane).toBe('p2')
    expectValid(layout)
  })

  it('moves it to a chosen position', () => {
    expect(shape(moveTab(two(), 'a', 'p2', 0).root)).toBe('row([b] [a,c])')
  })

  it('closes the source pane when it is left empty', () => {
    const layout = moveTab(two(), 'c', 'p1')
    expect(shape(layout.root)).toBe('[a,b,c]')
    expectValid(layout)
  })

  it('picks a new active tab in the source pane', () => {
    const layout = activateTab(two(), 'a')
    expect(findPane(moveTab(layout, 'a', 'p2'), 'p1')?.activeTab).toBe('b')
  })
})

describe('reordering within a strip (ISC-176)', () => {
  it('puts the tab at the new position', () => {
    expect(findPane(moveTab(withTabs('a', 'b', 'c'), 'a', 'p1', 2), 'p1')?.tabs).toEqual([
      'b',
      'c',
      'a',
    ])
    expect(findPane(moveTab(withTabs('a', 'b', 'c'), 'c', 'p1', 0), 'p1')?.tabs).toEqual([
      'c',
      'a',
      'b',
    ])
  })

  it('clamps a position past either end', () => {
    expect(findPane(moveTab(withTabs('a', 'b', 'c'), 'a', 'p1', 99), 'p1')?.tabs).toEqual([
      'b',
      'c',
      'a',
    ])
    expect(findPane(moveTab(withTabs('a', 'b', 'c'), 'c', 'p1', -5), 'p1')?.tabs).toEqual([
      'c',
      'a',
      'b',
    ])
  })

  it('makes the moved tab active and changes no other pane', () => {
    const layout = moveTab(withTabs('a', 'b', 'c'), 'a', 'p1', 1)
    expect(findPane(layout, 'p1')?.activeTab).toBe('a')
    expectValid(layout)
  })
})

describe('moving a tab to a pane edge (ISC-33)', () => {
  const edges = [
    ['left', 'row([x] [a,b])'],
    ['right', 'row([a,b] [x])'],
    ['top', 'column([x] [a,b])'],
    ['bottom', 'column([a,b] [x])'],
  ] as const

  it.each(edges)('splits the pane at its %s edge', (edge, expected) => {
    const layout = moveTabToEdge(
      splitPane(withTabs('a', 'b'), 'p1', 'row', 'after', ['x']),
      'x',
      'p1',
      edge,
    )
    expect(shape(layout.root)).toBe(expected)
    expect(layout.activePane).toBe(paneOfTab(layout, 'x')?.id)
    expectValid(layout)
  })

  it('splits a pane off itself when it has other tabs', () => {
    const layout = moveTabToEdge(withTabs('a', 'b'), 'a', 'p1', 'right')
    expect(shape(layout.root)).toBe('row([b] [a])')
    expectValid(layout)
  })

  it('does nothing for the only tab of a pane dropped on its own edge', () => {
    const layout = withTabs('a')
    expect(moveTabToEdge(layout, 'a', 'p1', 'left')).toBe(layout)
  })

  it('closes the source pane when the move empties it, even next to the target', () => {
    const layout = splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])
    expect(shape(moveTabToEdge(layout, 'b', 'p1', 'bottom').root)).toBe('column([a] [b])')
    expectValid(moveTabToEdge(layout, 'b', 'p1', 'bottom'))
  })

  it('joins the row it is dropped into', () => {
    let layout = splitPane(withTabs('a', 'b'), 'p1', 'row', 'after', ['c'])
    layout = moveTabToEdge(layout, 'b', 'p1', 'right')
    expect(shape(layout.root)).toBe('row([a] [b] [c])')
    expectSizes(layout.root, [100 / 3, 100 / 3, 100 / 3])
    expectValid(layout)
  })
})

describe('resizing', () => {
  const layout = (): Layout => splitPane(withTabs('a'), 'p1', 'row', 'after', ['b'])

  it('sets the sizes of a split', () => {
    const start = layout()
    const next = setSizes(start, branch(start.root).id, [30, 70])
    expect(branch(next.root).sizes).toEqual([30, 70])
  })

  it('scales sizes that do not add up to 100', () => {
    const start = layout()
    const next = setSizes(start, branch(start.root).id, [1, 3])
    expect(branch(next.root).sizes).toEqual([25, 75])
    expectValid(next)
  })

  it('ignores a wrong count, a size of zero, a negative or non-finite size, and an unknown split', () => {
    const start = layout()
    const id = branch(start.root).id
    expect(setSizes(start, id, [100])).toEqual(start)
    expect(setSizes(start, id, [0, 100])).toBe(start)
    expect(setSizes(start, id, [-10, 110])).toBe(start)
    expect(setSizes(start, id, [Number.NaN, 50])).toBe(start)
    expect(setSizes(start, 'nope', [30, 70])).toBe(start)
  })

  it('resizes a nested split without touching the others', () => {
    const start = splitPane(layout(), 'p2', 'column', 'after', ['c'])
    const inner = branch(branch(start.root).children[1] ?? start.root)
    const next = setSizes(start, inner.id, [80, 20])
    expect(branch(next.root).sizes).toEqual([50, 50])
    expect(branch(branch(next.root).children[1] ?? next.root).sizes).toEqual([80, 20])
  })
})

describe('active tab and pane', () => {
  it('activates a tab and the pane that holds it', () => {
    const layout = splitPane(withTabs('a', 'b'), 'p1', 'row', 'after', ['c'])
    const next = activateTab(layout, 'a')
    expect(findPane(next, 'p1')?.activeTab).toBe('a')
    expect(next.activePane).toBe('p1')
  })

  it('opens a tab that is already open by activating it', () => {
    const layout = splitPane(withTabs('a', 'b'), 'p1', 'row', 'after', ['c'])
    const next = openTab(layout, 'a', 'p2')
    expect(paneOfTab(next, 'a')?.id).toBe('p1')
    expect(allTabs(next)).toEqual(['a', 'b', 'c'])
  })

  it('ignores an unknown pane', () => {
    const layout = withTabs('a')
    expect(activatePane(layout, 'nope')).toBe(layout)
    expect(openTab(layout, 'b', 'nope')).toBe(layout)
  })
})

describe('saving and loading', () => {
  function sample(): Layout {
    let layout = withTabs('a', 'b')
    layout = splitPane(layout, 'p1', 'row', 'after', ['c'])
    layout = splitPane(layout, 'p2', 'column', 'before', ['d'])
    return setSizes(layout, branch(layout.root).id, [35, 65])
  }

  it('round-trips a layout exactly', () => {
    const layout = sample()
    const loaded = deserialize(serialize(layout))
    expect(loaded).toEqual({ ok: true, layout })
  })

  it('round-trips an empty layout', () => {
    expect(deserialize(serialize(createLayout()))).toEqual({ ok: true, layout: createLayout() })
  })

  const broken: [string, (value: Record<string, unknown>) => unknown][] = [
    ['text that is not JSON', () => 'not json'],
    ['a layout that is not an object', () => []],
    [
      'a missing root',
      (value) => Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'root')),
    ],
    ['an unknown node kind', (value) => ({ ...value, root: { kind: 'tab', id: 'x' } })],
    [
      'a split with one child',
      (value) => ({
        ...value,
        root: {
          kind: 'split',
          id: 's9',
          direction: 'row',
          sizes: [100],
          children: [{ kind: 'pane', id: 'p1', tabs: [], activeTab: null }],
        },
      }),
    ],
    ['a missing active pane', (value) => ({ ...value, activePane: 'p99' })],
    ['a non-numeric nextId', (value) => ({ ...value, nextId: 'two' })],
  ]

  it.each(broken)('rejects %s', (_name, damage) => {
    const base = JSON.parse(serialize(sample())) as Record<string, unknown>
    const damaged = damage(base)
    const result = deserialize(typeof damaged === 'string' ? damaged : JSON.stringify(damaged))
    expect(result.ok).toBe(false)
  })

  it('rejects sizes that do not add up, a tab in two panes and a repeated id', () => {
    const base = sample()
    const root = branch(base.root)
    const badSizes = { ...base, root: { ...root, sizes: [10, 10] } }
    expect(deserialize(JSON.stringify(badSizes)).ok).toBe(false)

    const firstPane = root.children[0]
    if (firstPane?.kind !== 'pane') throw new Error('expected a pane first')
    const twoPlaces = {
      ...base,
      root: {
        ...root,
        children: [{ ...firstPane, tabs: ['c', ...firstPane.tabs] }, ...root.children.slice(1)],
      },
    }
    expect(deserialize(JSON.stringify(twoPlaces)).ok).toBe(false)

    const repeatedId = { ...base, root: { ...root, id: firstPane.id } }
    expect(deserialize(JSON.stringify(repeatedId)).ok).toBe(false)
  })
})

/** A small seeded generator, so a failing sequence can be replayed from its number. */
function mulberry32(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The tabs of the first pane, with a `*` before each pinned one. */
function strip(layout: Layout, paneId = 'p1'): string {
  const pane = findPane(layout, paneId)
  if (!pane) throw new Error(`no pane ${paneId}`)
  return pane.tabs.map((tab, at) => (at < pinnedCount(pane) ? `*${tab}` : tab)).join(' ')
}

describe('pinned tabs (ISC-569)', () => {
  it('goes to the end of the pinned tabs, so the pinned tabs keep the order they were pinned in', () => {
    let layout = withTabs('a', 'b', 'c', 'd')
    layout = pinTab(layout, 'c')
    expect(strip(layout)).toBe('*c a b d')
    layout = pinTab(layout, 'd')
    expect(strip(layout)).toBe('*c *d a b')
    layout = pinTab(layout, 'a')
    expect(strip(layout)).toBe('*c *d *a b')
    expectValid(layout)
  })

  it('leaves the layout as it was when the tab is pinned already, or is not open', () => {
    const layout = pinTab(withTabs('a', 'b'), 'b')
    expect(pinTab(layout, 'b')).toBe(layout)
    expect(pinTab(layout, 'nope')).toBe(layout)
    expect(unpinTab(layout, 'a')).toBe(layout)
    expect(unpinTab(layout, 'nope')).toBe(layout)
  })

  it('puts an unpinned tab first among the tabs that are not pinned', () => {
    let layout = withTabs('a', 'b', 'c', 'd')
    for (const tab of ['b', 'c', 'd']) layout = pinTab(layout, tab)
    expect(strip(layout)).toBe('*b *c *d a')
    layout = unpinTab(layout, 'b')
    expect(strip(layout)).toBe('*c *d b a')
    layout = unpinTab(layout, 'd')
    expect(strip(layout)).toBe('*c d b a')
    layout = unpinTab(layout, 'c')
    expect(strip(layout)).toBe('c d b a')
    // With none pinned the pane carries no count, like a layout from before pinning.
    expect(findPane(layout, 'p1')).toEqual({
      kind: 'pane',
      id: 'p1',
      tabs: [...'cdba'],
      activeTab: 'd',
    })
    expectValid(layout)
  })

  it('keeps the active tab where it is, and the active pane', () => {
    const layout = pinTab(withTabs('a', 'b', 'c'), 'a')
    expect(findPane(layout, 'p1')?.activeTab).toBe('c')
    expect(unpinTab(layout, 'a')).toMatchObject({ activePane: 'p1' })
  })

  it('opens a new tab after the pinned ones, at the end', () => {
    const layout = openTab(pinTab(withTabs('a', 'b'), 'b'), 'c')
    expect(strip(layout)).toBe('*b a c')
  })

  it('counts one fewer when a pinned tab closes, and the same when another one does', () => {
    let layout = withTabs('a', 'b', 'c', 'd')
    layout = pinTab(pinTab(layout, 'b'), 'c')
    expect(strip(closeTab(layout, 'd'))).toBe('*b *c a')
    expect(strip(closeTab(layout, 'b'))).toBe('*c a d')
    expect(strip(closeTab(closeTab(layout, 'b'), 'c'))).toBe('a d')
    expectValid(closeTab(layout, 'b'))
  })

  it('closes the pane when its only pinned tab closes, like any last tab', () => {
    const layout = splitPane(pinTab(withTabs('a'), 'a'), 'p1', 'row', 'after', ['b'])
    expect(panesOf(closeTab(layout, 'b'))).toHaveLength(1)
    expect(panesOf(closeTab(layout, 'a'))).toHaveLength(1)
    expectValid(closeTab(layout, 'a'))
  })

  it('holds a dragged tab inside its own group, within a pane', () => {
    let layout = withTabs('a', 'b', 'c', 'd', 'e')
    layout = pinTab(pinTab(layout, 'b'), 'c') // *b *c a d e
    // A pinned tab cannot go past the pinned ones, an unpinned one cannot go before them.
    expect(strip(moveTab(layout, 'b', 'p1', 4))).toBe('*c *b a d e')
    expect(strip(moveTab(layout, 'b', 'p1'))).toBe('*c *b a d e')
    expect(strip(moveTab(layout, 'c', 'p1', 0))).toBe('*c *b a d e')
    expect(strip(moveTab(layout, 'e', 'p1', 0))).toBe('*b *c e a d')
    expect(strip(moveTab(layout, 'a', 'p1', 1))).toBe('*b *c a d e')
    expect(strip(moveTab(layout, 'a', 'p1', 4))).toBe('*b *c d e a')
    expect(strip(moveTab(layout, 'a', 'p1', -3))).toBe('*b *c a d e')
    expectValid(moveTab(layout, 'e', 'p1', 0))
  })

  it('keeps the pin of a tab moved to another pane, among that pane’s pinned tabs', () => {
    let layout = splitPane(withTabs('a', 'b', 'c'), 'p1', 'row', 'after', ['x', 'y'])
    layout = pinTab(layout, 'b') // p1: *b a c
    layout = pinTab(layout, 'x') // p2: *x y
    const toTheEnd = moveTab(layout, 'b', 'p2')
    expect(strip(toTheEnd, 'p1')).toBe('a c')
    expect(strip(toTheEnd, 'p2')).toBe('*x *b y')
    const toTheStart = moveTab(layout, 'b', 'p2', 0)
    expect(strip(toTheStart, 'p2')).toBe('*b *x y')
    // An unpinned tab dropped before the pinned ones lands after them.
    const unpinned = moveTab(layout, 'a', 'p2', 0)
    expect(strip(unpinned, 'p2')).toBe('*x a y')
    expect(strip(unpinned, 'p1')).toBe('*b c')
    for (const next of [toTheEnd, toTheStart, unpinned]) expectValid(next)
  })

  it('closes the pane its last pinned tab leaves, and keeps nothing pinned there', () => {
    let layout = splitPane(withTabs('a'), 'p1', 'row', 'after', ['x'])
    layout = pinTab(layout, 'x')
    const moved = moveTab(layout, 'x', 'p1')
    expect(panesOf(moved)).toHaveLength(1)
    expect(strip(moved)).toBe('*x a')
    expectValid(moved)
  })

  it('keeps the pin of a tab dropped on a pane edge, in the pane that opens', () => {
    const layout = pinTab(withTabs('a', 'b', 'c'), 'b')
    const split = moveTabToEdge(layout, 'b', 'p1', 'right')
    expect(strip(split, 'p1')).toBe('a c')
    const opened = panesOf(split).find((pane) => pane.tabs.includes('b'))
    expect(opened).toMatchObject({ tabs: ['b'], pinned: 1 })
    expect(findPane(split, 'p1')?.pinned).toBeUndefined()
    // An unpinned tab opens a pane with no count.
    const plain = moveTabToEdge(layout, 'c', 'p1', 'bottom')
    expect(panesOf(plain).find((pane) => pane.tabs.includes('c'))?.pinned).toBeUndefined()
    expect(strip(plain, 'p1')).toBe('*b a')
    expectValid(split)
    expectValid(plain)
  })

  it('is saved and read back, and a layout from before pinning reads as none pinned', () => {
    const layout = pinTab(pinTab(withTabs('a', 'b', 'c'), 'c'), 'b')
    expect(deserialize(serialize(layout))).toEqual({ ok: true, layout })
    expect(serialize(withTabs('a'))).not.toContain('pinned')
    const old = deserialize(
      '{"root":{"kind":"pane","id":"p1","tabs":["a","b"],"activeTab":"a"},"activePane":"p1","nextId":2}',
    )
    expect(old.ok && pinnedCount(findPane(old.layout, 'p1') ?? panesOf(old.layout)[0]!)).toBe(0)
  })

  it('reads a damaged count as the nearest one the pane can hold, and keeps the layout', () => {
    const read = (pinned: string): number => {
      const result = deserialize(
        `{"root":{"kind":"pane","id":"p1","tabs":["a","b"],"activeTab":"a","pinned":${pinned}},"activePane":"p1","nextId":2}`,
      )
      if (!result.ok) throw new Error(result.error)
      return pinnedCount(panesOf(result.layout)[0]!)
    }
    expect(read('1')).toBe(1)
    expect(read('2')).toBe(2)
    expect(read('9')).toBe(2)
    expect(read('-3')).toBe(0)
    expect(read('1.7')).toBe(1)
    expect(read('"two"')).toBe(0)
    expect(read('null')).toBe(0)
  })

  it('is refused by the check when the count is more than the tabs, or not a whole number', () => {
    const base = withTabs('a', 'b')
    const pane = (pinned: number): Layout => ({
      ...base,
      root: { kind: 'pane', id: 'p1', tabs: ['a', 'b'], activeTab: 'a', pinned },
    })
    expect(validateLayout(pane(2))).toEqual([])
    expect(validateLayout(pane(3))).toHaveLength(1)
    expect(validateLayout(pane(-1))).toHaveLength(1)
    expect(validateLayout(pane(0.5))).toHaveLength(1)
  })
})

describe('maximizing a pane (ISC-1173)', () => {
  /** A floor of 10 percent for every split, so the sums in these tests are easy to read. */
  const ten = (): number => 10

  /** row([a] [b] [c]) with the tabs a, b and c in the panes p1, p2, p3, all equal. */
  function threeInARow(): Layout {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    return splitPane(layout, 'p2', 'row', 'after', ['c'])
  }

  /** row(column([a] [b]) column([c] [d])): two levels, each pane of one split in the other. */
  function grid(): Layout {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['c'])
    layout = splitPane(layout, 'p1', 'column', 'after', ['b'])
    const c = paneOfTab(layout, 'c')?.id ?? ''
    return splitPane(layout, c, 'column', 'after', ['d'])
  }

  it('gives the pane what the others leave, and each of them the floor', () => {
    const start = threeInARow()
    const layout = maximizePane(start, 'p2', ten)
    expectSizes(layout.root, [10, 80, 10])
    expect(layout.maximized?.paneId).toBe('p2')
    expect(isMaximized(layout, 'p2')).toBe(true)
    expect(isMaximized(layout, 'p1')).toBe(false)
    expectValid(layout)
  })

  it('measures the floors again for the same pane, and keeps what to restore', () => {
    const start = threeInARow()
    const layout = maximizePane(start, 'p2', ten)
    expectSizes(layout.root, [10, 80, 10])
    // The room changed: a floor of 150 px is now 25 percent, not 10.
    const again = refloorMaximized(layout, () => 25)
    expectSizes(again.root, [25, 50, 25])
    expect(again.maximized?.paneId).toBe('p2')
    expect(restoreMaximized(again)).toEqual(start)
    expectValid(again)
  })

  it('leaves a layout as it is when the floors did not move, or nothing is maximized', () => {
    const start = threeInARow()
    expect(refloorMaximized(start, ten)).toBe(start)
    const layout = maximizePane(start, 'p2', ten)
    expect(refloorMaximized(layout, ten)).toBe(layout)
    // A change below a hundredth of a percent is not a change.
    expect(refloorMaximized(layout, () => 10.001)).toBe(layout)
  })

  it('measures every split on the way to a pane again', () => {
    const start = grid()
    const target = idOf(start, 'd')
    const layout = maximizePane(start, target, ten)
    const again = refloorMaximized(layout, () => 20)
    const outer = branch(again.root)
    expectSizes(outer, [20, 80])
    expect(restoreMaximized(again)).toEqual(start)
  })

  it('puts every size back on restore, exactly as it was, also after a resize by hand', () => {
    const start = threeInARow()
    const hand = setSizes(start, branch(start.root).id, [20, 30, 50])
    const maximized = maximizePane(hand, idOf(hand, 'c'), ten)
    expectSizes(maximized.root, [10, 10, 80])
    const restored = restoreMaximized(maximized)
    expect(restored).toEqual(hand)
    expect('maximized' in restored).toBe(false)
  })

  it('maximizes along every split around the pane, and leaves other splits alone', () => {
    const start = grid()
    const sizes = (node: SplitNode): number[] => [...branch(node).sizes]
    const [left, right] = branch(start.root).children
    if (!left || !right) throw new Error('expected two columns')
    const layout = maximizePane(start, idOf(start, 'b'), (split) =>
      split.direction === 'row' ? 15 : 5,
    )
    expect(sizes(layout.root)).toEqual([85, 15])
    expect(sizes(branch(layout.root).children[0] ?? layout.root)).toEqual([5, 95])
    // The column of c and d sits in a shrunk sibling and keeps its own sizes.
    expect(sizes(branch(layout.root).children[1] ?? layout.root)).toEqual(sizes(right))
    expect(Object.keys(layout.maximized?.saved ?? {}).sort()).toEqual(
      [branch(start.root).id, branch(left).id].sort(),
    )
    expectValid(layout)
    expect(restoreMaximized(layout)).toEqual(start)
  })

  it('asks for the floor of each split on the way, so a row and a column differ', () => {
    const asked: string[] = []
    const layout = grid()
    maximizePane(layout, idOf(layout, 'd'), (split) => {
      asked.push(split.direction)
      return 10
    })
    expect(asked).toEqual(['row', 'column'])
  })

  it('never lets the panes beside the maximized one take more than half together', () => {
    let layout = withTabs('a')
    for (const tab of ['b', 'c', 'd', 'e', 'f']) {
      layout = splitPane(layout, layout.activePane, 'row', 'after', [tab])
    }
    const next = maximizePane(layout, 'p1', () => 20)
    // Five others at 20 would be 100; they get 50 together, 10 each.
    expectSizes(next.root, [50, 10, 10, 10, 10, 10])
    expectValid(next)
  })

  it('keeps a floor that is not a number, or is too small, above zero', () => {
    for (const floor of [Number.NaN, 0, -4, Number.POSITIVE_INFINITY]) {
      const next = maximizePane(threeInARow(), 'p1', () => floor)
      expectValid(next)
      expect(Math.min(...branch(next.root).sizes)).toBeGreaterThan(0)
    }
  })

  it('does nothing for a lone pane or a pane that is not there', () => {
    const lone = withTabs('a')
    expect(maximizePane(lone, 'p1', ten)).toBe(lone)
    const row = threeInARow()
    expect(maximizePane(row, 'nope', ten)).toBe(row)
    expect(restoreMaximized(row)).toBe(row)
  })

  it('toggles: the second time puts everything back', () => {
    const start = threeInARow()
    const on = toggleMaximizePane(start, 'p2', ten)
    expect(isMaximized(on, 'p2')).toBe(true)
    expect(toggleMaximizePane(on, 'p2', ten)).toEqual(start)
  })

  it('moves the maximize to another pane and still restores the sizes from before the first', () => {
    const start = threeInARow()
    const first = maximizePane(start, 'p1', ten)
    const third = idOf(start, 'c')
    const second = maximizePane(first, third, ten)
    expectSizes(second.root, [10, 10, 80])
    expect(second.maximized?.paneId).toBe(third)
    expect(restoreMaximized(second)).toEqual(start)
    // Also across splits: d sits in a column that the maximize of a never touched.
    const nested = grid()
    const a = maximizePane(nested, 'p1', ten)
    const b = maximizePane(a, idOf(nested, 'd'), ten)
    expect(restoreMaximized(b)).toEqual(nested)
    expectValid(b)
  })
})

describe('layout changes while a pane is maximized (ISC-1175)', () => {
  const ten = (): number => 10

  function threeInARow(): Layout {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    return splitPane(layout, 'p2', 'row', 'after', ['c'])
  }

  it('a resize by hand ends the maximize and keeps the sizes on screen, with the new ones', () => {
    const maximized = maximizePane(threeInARow(), 'p1', ten)
    const id = branch(maximized.root).id
    const next = setSizes(maximized, id, [60, 10, 30])
    expect(next.maximized).toBeUndefined()
    expectSizes(next.root, [60, 10, 30])
    expectValid(next)
  })

  it('a resize that changes nothing leaves the layout maximized', () => {
    const maximized = maximizePane(threeInARow(), 'p1', ten)
    const same = setSizes(maximized, branch(maximized.root).id, [...branch(maximized.root).sizes])
    expect(same).toBe(maximized)
  })

  it('a resize of an inner split leaves the sizes of the outer ones as they are on screen', () => {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    layout = splitPane(layout, 'p2', 'column', 'after', ['c'])
    const maximized = maximizePane(layout, idOf(layout, 'c'), (split) =>
      split.direction === 'row' ? 15 : 5,
    )
    const inner = branch(branch(maximized.root).children[1] ?? maximized.root)
    const next = setSizes(maximized, inner.id, [30, 70])
    expect(next.maximized).toBeUndefined()
    expectSizes(next.root, [15, 85])
    expectSizes(branch(next.root).children[1] ?? next.root, [30, 70])
  })

  it('a new split starts from the sizes before the maximize and shares them in proportion', () => {
    const start = threeInARow()
    const maximized = maximizePane(start, 'p2', ten)
    const split = splitPane(maximized, 'p2', 'row', 'after', ['d'])
    expect(split.maximized).toBeUndefined()
    expect(shape(split.root)).toBe('row([a] [b] [d] [c])')
    expectSizes(split.root, [25, 25, 25, 25])
    expectValid(split)
  })

  it('an edge drop does the same', () => {
    const maximized = maximizePane(threeInARow(), 'p1', ten)
    const dropped = moveTabToEdge(maximized, 'c', 'p2', 'right')
    expect(dropped.maximized).toBeUndefined()
    expect(shape(dropped.root)).toBe('row([a] [b] [c])')
    expectValid(dropped)
  })

  it('a split in another direction starts from the restored sizes too', () => {
    const start = threeInARow()
    const maximized = maximizePane(start, 'p1', ten)
    const split = splitPane(maximized, idOf(maximized, 'c'), 'column', 'after', ['d'])
    expect(split.maximized).toBeUndefined()
    expectSizes(split.root, [100 / 3, 100 / 3, 100 / 3])
  })

  it('closing a pane shares its space in proportion to the sizes before the maximize', () => {
    const start = threeInARow()
    const hand = setSizes(start, branch(start.root).id, [20, 30, 50])
    const maximized = maximizePane(hand, 'p1', ten)
    const closed = closeTab(maximized, 'b')
    expect(closed.maximized).toBeUndefined()
    expectSizes(closed.root, [(20 / 70) * 100, (50 / 70) * 100])
    expectValid(closed)
  })

  it('closing the maximized pane hands the focus to a neighbour and ends the maximize', () => {
    const start = threeInARow()
    const maximized = maximizePane(start, 'p2', ten)
    const closed = closePane(maximized, 'p2')
    expect(closed.maximized).toBeUndefined()
    expect(panesOf(closed).map((pane) => pane.id)).toEqual(['p1', idOf(start, 'c')])
    expectSizes(closed.root, [50, 50])
  })

  it('closing down to one pane leaves a lone pane, not maximized', () => {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    const closed = closeTab(maximizePane(layout, 'p1', ten), 'b')
    expect(closed.root.kind).toBe('pane')
    expect(closed.maximized).toBeUndefined()
    expectValid(closed)
  })

  it('tab and focus changes keep the layout maximized', () => {
    const maximized = maximizePane(threeInARow(), 'p1', ten)
    expect(activateTab(maximized, 'b').maximized).toEqual(maximized.maximized)
    expect(openTab(maximized, 'z', 'p2').maximized).toEqual(maximized.maximized)
    expect(closeTab(openTab(maximized, 'z', 'p2'), 'z').maximized).toEqual(maximized.maximized)
    expect(pinTab(maximized, 'a').maximized).toEqual(maximized.maximized)
  })
})

describe('a maximized layout in a saved session (ISC-1176)', () => {
  const ten = (): number => 10

  /** row([a] column([b] [c])) with c maximized: two splits, so two saved entries. */
  function maximizedRow(): Layout {
    let layout = withTabs('a')
    layout = splitPane(layout, 'p1', 'row', 'after', ['b'])
    layout = splitPane(layout, 'p2', 'column', 'after', ['c'])
    return maximizePane(layout, idOf(layout, 'c'), ten)
  }

  const reference = maximizedRow()
  const paneId = reference.maximized?.paneId ?? ''
  const [outerId = '', innerId = ''] = Object.keys(reference.maximized?.saved ?? {})

  type Data = Record<string, unknown>

  /** The layout as plain data to damage, then read back. */
  function damaged(change: (data: Data) => void): ReturnType<typeof deserialize> {
    const data = JSON.parse(serialize(reference)) as Data
    change(data)
    return deserialize(JSON.stringify(data))
  }

  it('comes back as it was, saved sizes included', () => {
    expect(reference.maximized).toBeDefined()
    expect(deserialize(serialize(reference))).toEqual({ ok: true, layout: reference })
  })

  it('leaves the field out of a layout that is not maximized', () => {
    expect(serialize(restoreMaximized(reference))).not.toContain('maximized')
  })

  it('reads a layout written before maximizing existed', () => {
    const result = damaged((data) => {
      delete data.maximized
    })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.layout.maximized).toBeUndefined()
  })

  const damages: [string, unknown][] = [
    ['a pane that is not there', { paneId: 'nope', saved: { [outerId]: [50, 50] } }],
    ['a pane id that is not text', { paneId: 7, saved: { [outerId]: [50, 50] } }],
    ['saved sizes for a split that is not there', { paneId, saved: { s99: [50, 50] } }],
    ['saved sizes of the wrong count', { paneId, saved: { [outerId]: [100] } }],
    ['saved sizes that do not add up', { paneId, saved: { [outerId]: [10, 10] } }],
    ['saved sizes that are not numbers', { paneId, saved: { [outerId]: ['a', 'b'] } }],
    ['saved sizes of zero or less', { paneId, saved: { [outerId]: [0, 100] } }],
    ['one good entry and one bad', { paneId, saved: { [outerId]: [50, 50], [innerId]: [1] } }],
    ['nothing saved', { paneId, saved: {} }],
    ['saved that is a list', { paneId, saved: [] }],
    ['a maximize that is text', 'yes'],
    ['a maximize that is null', null],
  ]

  it.each(damages)('drops %s and keeps the panes as they were left', (_name, maximized) => {
    const result = damaged((data) => {
      data.maximized = maximized
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.layout.maximized).toBeUndefined()
    expect(result.layout.root).toEqual(reference.root)
    expectValid(result.layout)
  })

  it('validateLayout names a maximize that points at nothing', () => {
    const noPane: Layout = { ...reference, maximized: { paneId: 'nope', saved: {} } }
    expect(validateLayout(noPane).join(' ')).toContain('maximized pane nope')
    const noSplit: Layout = { ...reference, maximized: { paneId, saved: { s99: [50, 50] } } }
    expect(validateLayout(noSplit).join(' ')).toContain('s99')
  })
})

describe('random sequences of operations', () => {
  it('always leave a valid layout that holds exactly the tabs that should be open, and round-trips', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = mulberry32(seed)
      const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
      let layout = createLayout()
      const expected = new Set<string>()
      let counter = 0
      const log: string[] = []
      /** The tabs that were pinned and not unpinned or closed since: a model kept beside the layout. */
      const pinned = new Set<string>()

      for (let step = 0; step < 60; step++) {
        const panes = panesOf(layout)
        const tabs = allTabs(layout)
        const op = Math.floor(random() * 13)
        const newTab = `t${++counter}`
        if (op === 0) {
          layout = openTab(layout, newTab, pick(panes).id)
          expected.add(newTab)
          log.push(`open ${newTab}`)
        } else if (op === 1 && tabs.length > 0) {
          const tab = pick(tabs)
          layout = closeTab(layout, tab)
          expected.delete(tab)
          pinned.delete(tab)
          log.push(`close ${tab}`)
        } else if (op === 2 && tabs.length > 0) {
          layout = moveTab(layout, pick(tabs), pick(panes).id, Math.floor(random() * 6) - 1)
          log.push('moveTab')
        } else if (op === 3 && tabs.length > 0) {
          layout = moveTabToEdge(
            layout,
            pick(tabs),
            pick(panes).id,
            pick(['left', 'right', 'top', 'bottom'] as const),
          )
          log.push('moveTabToEdge')
        } else if (op === 4) {
          const withTab = random() < 0.6
          layout = splitPane(
            layout,
            pick(panes).id,
            pick(['row', 'column'] as const),
            pick(['before', 'after'] as const),
            withTab ? [newTab] : [],
          )
          if (withTab) expected.add(newTab)
          log.push('splitPane')
        } else if (op === 5) {
          const pane = pick(panes)
          for (const tab of pane.tabs) {
            expected.delete(tab)
            pinned.delete(tab)
          }
          layout = closePane(layout, pane.id)
          log.push(`closePane ${pane.id}`)
        } else if (op === 6 && layout.root.kind === 'split') {
          const splits: SplitBranch[] = []
          const collect = (node: SplitNode): void => {
            if (node.kind === 'split') {
              splits.push(node)
              node.children.forEach(collect)
            }
          }
          collect(layout.root)
          const split = pick(splits)
          layout = setSizes(
            layout,
            split.id,
            split.children.map(() => 1 + random() * 9),
          )
          log.push('setSizes')
        } else if (op === 7 && tabs.length > 0) {
          layout = activateTab(layout, pick(tabs))
          log.push('activateTab')
        } else if (op === 9 && tabs.length > 0) {
          const tab = pick(tabs)
          layout = pinTab(layout, tab)
          pinned.add(tab)
          log.push(`pin ${tab}`)
        } else if (op === 10 && tabs.length > 0) {
          const tab = pick(tabs)
          layout = unpinTab(layout, tab)
          pinned.delete(tab)
          log.push(`unpin ${tab}`)
        } else if (op === 11 && panes.length > 1) {
          // Maximizing, also from a layout that is maximized already, never loses the sizes
          // from before: putting them back gives the same layout whichever way it was reached.
          const next = maximizePane(layout, pick(panes).id, () => 2 + random() * 20)
          expect(restoreMaximized(next), `seed ${seed}, step ${step}: maximize`).toEqual(
            restoreMaximized(layout),
          )
          layout = next
          log.push('maximize')
        } else if (op === 12) {
          layout = restoreMaximized(layout)
          expect(layout.maximized).toBeUndefined()
          log.push('restore')
        } else {
          layout = activatePane(layout, pick(panes).id)
          log.push('activatePane')
        }

        const context = `seed ${seed}, step ${step}: ${log.slice(-3).join(' > ')}`
        expect(validateLayout(layout), context).toEqual([])
        expect(new Set(allTabs(layout)), context).toEqual(expected)
        expect(allTabs(layout), context).toHaveLength(expected.size)
        // The pinned tabs are the ones the model says, and each pane has them first.
        for (const tab of allTabs(layout)) {
          expect(isTabPinned(layout, tab), `${context}: ${tab}`).toBe(pinned.has(tab))
        }
        for (const pane of panesOf(layout)) {
          expect(pane.tabs.slice(0, pinnedCount(pane)).every((tab) => pinned.has(tab))).toBe(true)
        }
      }

      expect(deserialize(serialize(layout)), `seed ${seed}`).toEqual({ ok: true, layout })
    }
  }, 30_000)

  it('share a split in proportion when a pane joins it or leaves it (ISC-1170, ISC-1171)', () => {
    const splitsOf = (
      node: SplitNode,
      into = new Map<string, SplitBranch>(),
    ): Map<string, SplitBranch> => {
      if (node.kind === 'split') {
        into.set(node.id, node)
        node.children.forEach((child) => splitsOf(child, into))
      }
      return into
    }
    const ids = (split: SplitBranch): string[] => split.children.map((child) => child.id)
    let joined = 0
    let left = 0

    for (let seed = 1; seed <= 300; seed++) {
      const random = mulberry32(seed)
      const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
      let layout = withTabs('t0')
      let counter = 0

      for (let step = 0; step < 40; step++) {
        const panes = panesOf(layout)
        const before = splitsOf(layout.root)
        const target = pick(panes)
        // A split that holds the target pane directly, if the target sits in one.
        const parent = [...before.values()].find((split) => ids(split).includes(target.id))

        if (random() < 0.65) {
          const direction = pick(['row', 'column'] as const)
          const placement = pick(['before', 'after'] as const)
          const tab = `t${++counter}`
          // Resizing by hand now and then, so the ratios are not always equal.
          if (random() < 0.4 && before.size > 0) {
            const split = pick([...before.values()])
            layout = setSizes(
              layout,
              split.id,
              split.children.map(() => 1 + random() * 9),
            )
          }
          const start = splitsOf(layout.root).get(parent?.id ?? '')
          layout = splitPane(layout, target.id, direction, placement, [tab])
          const context = `seed ${seed}, step ${step}: split ${direction} ${target.id}`
          if (start?.direction === direction) {
            joined++
            const after = splitsOf(layout.root).get(start.id)
            expect(after, context).toBeDefined()
            if (!after) continue
            const count = start.children.length
            const fresh = after.children.findIndex((child) => !ids(start).includes(child.id))
            expect(after.sizes[fresh], context).toBeCloseTo(100 / (count + 1), 9)
            const old = after.sizes.filter((_, at) => at !== fresh)
            old.forEach((size, at) => {
              expect(size / (old[0] ?? 1), context).toBeCloseTo(
                (start.sizes[at] ?? 0) / (start.sizes[0] ?? 1),
                9,
              )
            })
          }
        } else if (parent && parent.children.length >= 3) {
          const start = parent
          layout = closePane(layout, target.id)
          const context = `seed ${seed}, step ${step}: close ${target.id}`
          left++
          const after = splitsOf(layout.root).get(start.id)
          expect(after, context).toBeDefined()
          if (!after) continue
          expect(ids(after), context).toEqual(ids(start).filter((id) => id !== target.id))
          const gone = ids(start).indexOf(target.id)
          const kept = start.sizes.filter((_, at) => at !== gone)
          const total = kept.reduce((sum, size) => sum + size, 0)
          kept.forEach((size, at) => {
            expect(after.sizes[at], context).toBeCloseTo((size / total) * 100, 9)
          })
        } else if (panes.length > 1) {
          layout = closePane(layout, target.id)
        }
        expect(validateLayout(layout), `seed ${seed}, step ${step}`).toEqual([])
      }
    }
    // The property must have had something to say.
    expect(joined).toBeGreaterThan(200)
    expect(left).toBeGreaterThan(100)
  }, 30_000)
})
