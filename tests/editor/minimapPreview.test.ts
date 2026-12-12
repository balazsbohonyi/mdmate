// @vitest-environment jsdom
// P9.1-T76: the preview minimap in the editor (ISC-929, ISC-946 to ISC-955). jsdom has no layout,
// no canvas and loads no picture, so the pane is given a size, the canvas keeps what is painted,
// the editor's own height estimates stand in for heights, and pictures are stood in for. What it
// looks like is the real window's to show.
import { SearchQuery, setSearchQuery } from '@codemirror/search'
import { Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowerState, createView } from '@/editor/create'
import { blocksOf, imagesMoved } from '@/editor/livePreview/blocks/field'
import {
  imageContext,
  imageSizeOf,
  rememberImageSize,
  resetImageSizes,
  resetLoadedPictures,
} from '@/editor/livePreview/blocks/image'
import { setSearchHits } from '@/editor/matchTicks'
import { minimap, refreshMinimap } from '@/editor/minimap'
import { resetThumbnails } from '@/editor/minimapPictures'
import { HTML5_PATH, MERMAID_PATH } from '@/editor/minimapGlyphs'
import { resetRememberedFrames } from '@/editor/minimapPreview'
import { previewEffect } from '@/editor/previewMode'
import { resetSettings } from '@/lib/settings'

interface Block {
  readonly color: string
  readonly alpha: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

let painted: Block[] = []
let pictures: { width: number; height: number; x: number; y: number; alpha: number }[] = []
/** The shapes filled: the color, the path text, where its square sits and how many pixels a side. */
let shapes: {
  color: string
  path: string
  x: number
  y: number
  size: number
  alpha: number
}[] = []
/** Every address the minimap asked to load. */
let asked: string[] = []
let loads = true
/** What a picture's loading waits for. */
let gate: Promise<void> = Promise.resolve()
const views: EditorView[] = []

const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 80))

class FakeImage {
  naturalWidth = 1200
  naturalHeight = 600
  referrerPolicy = ''
  #src = ''
  get src(): string {
    return this.#src
  }
  set src(value: string) {
    this.#src = value
    asked.push(value)
  }
  async decode(): Promise<void> {
    await gate
    if (!loads) throw new Error('no such file')
  }
}

beforeEach(() => {
  resetSettings()
  painted = []
  pictures = []
  shapes = []
  asked = []
  loads = true
  vi.stubGlobal(
    'Path2D',
    class {
      d: string
      constructor(d: string) {
        this.d = d
      }
    },
  )
  gate = Promise.resolve()
  const context = {
    fillStyle: '',
    globalAlpha: 1,
    tx: 0,
    ty: 0,
    unit: 1,
    // As a real canvas: `restore` brings back the strength `save` found.
    saved: [] as number[],
    save() {
      this.saved.push(this.globalAlpha)
    },
    restore() {
      this.globalAlpha = this.saved.pop() ?? 1
    },
    translate(x: number, y: number) {
      this.tx = x
      this.ty = y
    },
    scale(unit: number) {
      this.unit = unit
    },
    fill(path: { d: string }) {
      shapes.push({
        color: this.fillStyle,
        path: path.d,
        x: this.tx,
        y: this.ty,
        size: this.unit * 24,
        alpha: this.globalAlpha,
      })
    },
    clearRect: () => {
      painted = []
      pictures = []
      shapes = []
    },
    fillRect(x: number, y: number, width: number, height: number) {
      painted.push({ color: this.fillStyle, alpha: this.globalAlpha, x, y, width, height })
    },
    drawImage(_image: unknown, x: number, y: number, width: number, height: number) {
      pictures.push({ x, y, width, height, alpha: this.globalAlpha })
    },
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  )
  // The scroller is wider than the text column by the room it keeps for the minimap.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('cm-scroller') ? 1040 : 900
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 400)
  // Taller than its pane: a text that fits has no minimap (minimapFit.test.ts).
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => 4000)
  if (!('getClientRects' in Range.prototype)) {
    Object.assign(Range.prototype, { getClientRects: () => [] })
  }
  // jsdom resolves no custom property: a token's color is given back as its name.
  const computed = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const named = (element as HTMLElement).style.color
    const real = computed(element, pseudo)
    return element.parentElement?.hasAttribute('data-minimap') === true
      ? ({ color: named } as CSSStyleDeclaration)
      : real
  })
  vi.stubGlobal('Image', FakeImage)
  vi.stubGlobal('createImageBitmap', (_source: unknown, options: { resizeWidth: number }) =>
    Promise.resolve({
      width: options.resizeWidth,
      height: options.resizeWidth / 2,
      close: vi.fn(),
    }),
  )
})

afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetSettings()
  resetThumbnails()
  resetRememberedFrames()
  resetLoadedPictures()
  resetImageSizes()
})

const filler = Array.from({ length: 60 }, (_, at) => `filler ${String(at + 1)}`)

async function open(lines: readonly string[], parser = true): Promise<EditorView> {
  const parent = document.createElement('div')
  document.body.append(parent)
  const state = createFollowerState({
    doc: Text.of([...lines]),
    parser,
    extensions: [
      minimap(),
      imageContext.of({
        folder: () => '/docs',
        boundary: () => null,
        url: (path) => `asset://localhost${path}`,
      }),
    ],
  })
  const view = createView(parent, state)
  views.push(view)
  await wait()
  return view
}

const redraw = async (): Promise<void> => {
  refreshMinimap()
  await wait()
}

const box = (view: EditorView): HTMLElement => {
  const found = view.dom.querySelector<HTMLElement>('[data-minimap]')
  if (found === null) throw new Error('no minimap')
  return found
}
const color = (token: string): Block[] =>
  painted.filter((block) => block.color === `var(--${token})`)
/** The blocks of the text rows, from the top, one list for each height on the canvas. */
const rows = (): Block[][] => {
  const at = new Map<number, Block[]>()
  for (const block of painted) at.set(block.y, [...(at.get(block.y) ?? []), block])
  return [...at.entries()].sort((a, b) => a[0] - b[0]).map(([, blocks]) => blocks)
}
const widthOf = (blocks: readonly Block[]): number =>
  blocks.reduce((sum, block) => sum + block.width, 0)

describe('which minimap a tab has (ISC-924, ISC-946)', () => {
  it('is the preview’s in live preview and the text’s in raw and plain source', async () => {
    const view = await open(['# one', ...filler])
    expect(box(view).dataset.minimapKind).toBe('page')
    const raw = previewEffect(view.state, false)
    if (raw !== null) view.dispatch({ effects: raw })
    await wait()
    expect(box(view).dataset.minimapKind).toBe('text')
    const plain = await open(['# one', ...filler], false)
    expect(box(plain).dataset.minimapKind).toBe('text')
  })
})

describe('what the preview minimap paints (ISC-946 to ISC-949, ISC-953)', () => {
  it('is scaled to the column in view with word wrap off, however long a line is', async () => {
    const view = await open(['first', '', ...filler])
    expect(view.lineWrapping).toBe(false)
    // A long line makes the content as wide as itself.
    Object.defineProperty(view.contentDOM, 'clientWidth', { configurable: true, get: () => 2700 })
    await redraw()
    const shade = box(view).querySelector<HTMLElement>('[data-minimap-shade]')
    expect(Number.parseFloat(shade?.style.height ?? '')).toBeCloseTo((400 * 112) / 900, 0)
  })

  it('is scaled so from its first drawing on, before its room was there', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains('cm-content')) return 2700
      return this.classList.contains('cm-scroller') ? 1040 : 900
    })
    const view = await open(['first', '', ...filler])
    const shade = box(view).querySelector<HTMLElement>('[data-minimap-shade]')
    expect(Number.parseFloat(shade?.style.height ?? '')).toBeCloseTo((400 * 112) / 900, 0)
  })

  it('leaves out the syntax the page hides, and shows it when the caret is in it', async () => {
    const view = await open(['first', '', '**abcdefgh** end', '', ...filler])
    const hidden = widthOf(rows()[1] ?? [])
    expect(hidden).toBeGreaterThan(0)
    view.dispatch({ selection: { anchor: view.state.doc.line(3).from + 4 } })
    await wait()
    expect(widthOf(rows()[1] ?? [])).toBeGreaterThan(hidden)
  })

  it('paints a heading at body size, heavier and in the heading color', async () => {
    await open(['first', '', '## Title', '', 'body', ...filler])
    const heading = color('syntax-heading')
    expect(heading.length).toBeGreaterThan(0)
    const body = color('foreground')[0]
    expect(heading[0]?.height).toBe((body?.height ?? 0) + 1)
  })

  it('draws the rows of a text at one thickness in a wide column and in a narrow one, at 100% and 125% (ISC-1138)', async () => {
    const strokes: number[][] = []
    // At 125% a column is still one device pixel (`minimapSize`), so the strokes match those at 100%.
    for (const ratio of [1, 1.25]) {
      vi.stubGlobal('devicePixelRatio', ratio)
      for (const column of [900, 640]) {
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
          this: HTMLElement,
        ) {
          if (this.classList.contains('cm-content')) return column
          return this.classList.contains('cm-scroller') ? 1040 : 900
        })
        const view = await open(['first', '', '## Title', '', 'body', ...filler])
        // jsdom measures no line: 20 px is the line height of the default fonts.
        Object.defineProperty(view, 'defaultLineHeight', { configurable: true, get: () => 20 })
        await redraw()
        strokes.push([...new Set(color('foreground').map((block) => block.height))])
        strokes.push([...new Set(color('syntax-heading').map((block) => block.height))])
      }
    }
    expect(strokes[0]).toHaveLength(1)
    for (let at = 2; at < strokes.length; at += 2) expect(strokes[at]).toEqual(strokes[0])
    for (let at = 3; at < strokes.length; at += 2) expect(strokes[at]).toEqual(strokes[1])
    expect(strokes[1]?.[0]).toBe((strokes[0]?.[0] ?? 0) + 1)
  })

  it('paints the fill of a code block behind its rows', async () => {
    await open(['first', '', '```', 'code here', 'more code', '```', '', ...filler])
    const fills = color('syntax-code-background')
    expect(fills.length).toBeGreaterThanOrEqual(2)
    expect(fills.every((fill) => fill.x === 0 && fill.width === fills[0]?.width)).toBe(true)
    expect(fills[0]?.width).toBeGreaterThan(100)
  })

  it('paints a table as a grid with its cells’ text in columns', async () => {
    await open(['first', '', '| aaaa | bbbb |', '|---|---|', '| cc | dd |', '', ...filler])
    const lines = color('border')
    expect(new Set(lines.map((line) => line.x)).size).toBeGreaterThanOrEqual(3)
    expect(new Set(lines.map((line) => line.y)).size).toBeGreaterThanOrEqual(2)
    const top = Math.min(...lines.map((line) => line.y))
    const inside = color('foreground').filter(
      (block) => block.y > top && block.y < Math.max(...lines.map((line) => line.y + line.height)),
    )
    expect(new Set(inside.map((block) => block.x)).size).toBeGreaterThanOrEqual(2)
  })
})

describe('math and diagrams in the preview minimap (ISC-1011)', () => {
  /** The width of the page's text column here: the mock gives every other element 900 px. */
  const TEXT_WIDTH = 900
  /** The muted boxes, which are what stands for a drawn formula or diagram. */
  const boxes = (): Block[] => color('muted')
  const blockAt = (view: EditorView, text: string): { top: number; height: number } => {
    const block = view.lineBlockAt(view.state.doc.toString().indexOf(text))
    return { top: block.top, height: block.height }
  }

  it('paints a diagram as a box across its column, like a formula, at the height it takes on the page (ISC-1028)', async () => {
    const view = await open([
      'first',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      ...filler,
    ])
    const [found] = boxes()
    expect(boxes()).toHaveLength(1)
    const page = blockAt(view, '```mermaid')
    // The whole width of the minimap, as a formula's box (the diagram's own width and where the page
    // puts it do not matter); its height is the block's less the room above and below (8 px at most, a
    // quarter of the block).
    const across = found?.width ?? 0
    expect(found?.x).toBe(0)
    expect(across).toBeGreaterThan(0)
    const scale = across / TEXT_WIDTH
    const room = Math.min(8, page.height / 4)
    expect(found?.height).toBe(Math.round((page.height - 2 * room) * scale))
  })

  it('paints a display formula as a box across its column (ISC-1028)', async () => {
    const view = await open(['first', '', '$$', 'x^2 + y^2 = z^2', '$$', '', ...filler])
    const [found] = boxes()
    expect(boxes()).toHaveLength(1)
    const page = blockAt(view, '$$')
    // The whole width of the minimap.
    const across = found?.width ?? 0
    expect(found?.x).toBe(0)
    expect(across).toBeGreaterThan(0)
    const scale = across / TEXT_WIDTH
    const room = Math.min(8, page.height / 4)
    expect(found?.height).toBe(Math.round((page.height - 2 * room) * scale))
  })

  it('gives a formula of more lines a taller box', async () => {
    const one = await open(['first', '', '$$', 'a = b', '$$', '', ...filler])
    const short = boxes()[0]?.height ?? 0
    one.destroy()
    views.length = 0
    document.body.innerHTML = ''
    painted = []
    await open(['first', '', '$$', 'a = b', 'c = d', 'e = f', '$$', '', ...filler])
    expect(boxes()[0]?.height ?? 0).toBeGreaterThan(short)
  })

  it('paints the lines of a formula the caret is in as text, not a box', async () => {
    const view = await open(['first', '', '$$', 'x^2', '$$', '', ...filler])
    expect(boxes()).toHaveLength(1)
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('x^2') } })
    await redraw()
    expect(boxes()).toHaveLength(0)
  })

  it('paints the lines of a diagram the caret is in as text, not a box', async () => {
    const view = await open([
      'first',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      ...filler,
    ])
    expect(boxes()).toHaveLength(1)
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('flowchart') } })
    await redraw()
    expect(boxes()).toHaveLength(0)
  })

  /** What is painted in the mark colour inside `box`: the bounds of the mark, or null when there is none. */
  const markIn = (found: Block | undefined): Block | null => {
    if (found === undefined) return null
    const inside = color('syntax-marker').filter(
      (block) =>
        block.x >= found.x &&
        block.y >= found.y &&
        block.x + block.width <= found.x + found.width &&
        block.y + block.height <= found.y + found.height,
    )
    if (inside.length === 0) return null
    const left = Math.min(...inside.map((block) => block.x))
    const top = Math.min(...inside.map((block) => block.y))
    const right = Math.max(...inside.map((block) => block.x + block.width))
    const bottom = Math.max(...inside.map((block) => block.y + block.height))
    return { ...inside[0]!, x: left, y: top, width: right - left, height: bottom - top }
  }
  /** The logo of the one diagram box, and where its corner sits against the box's top right corner. */
  const logoOf = (): { logo: (typeof shapes)[number]; right: number; top: number } => {
    const [found] = boxes()
    const logo = shapes[0]
    if (found === undefined || logo === undefined || shapes.length !== 1) throw new Error('no logo')
    return {
      logo,
      right: found.x + found.width - (logo.x + logo.size),
      top: logo.y - found.y,
    }
  }

  it('draws the marks in the dim punctuation color, not the text color (ISC-1027)', async () => {
    await open(['first', '', '```mermaid', 'flowchart LR', '  A --> B', '```', '', ...filler])
    expect(shapes).toHaveLength(1)
    expect(shapes[0]?.color).toBe('var(--syntax-marker)')
    const [found] = boxes()
    const inBox = color('foreground').filter(
      (block) =>
        found !== undefined &&
        block.x >= found.x &&
        block.x + block.width <= found.x + found.width &&
        block.y >= found.y &&
        block.y + block.height <= found.y + found.height,
    )
    expect(inBox).toHaveLength(0)
  })

  it('draws the Mermaid logo, 13 px, in the top right corner of a diagram’s box (ISC-1034, ISC-1035)', async () => {
    await open(['first', '', '```mermaid', 'flowchart LR', '  A --> B', '```', '', ...filler])
    const { logo, right, top } = logoOf()
    expect(logo.path).toBe(MERMAID_PATH)
    expect(logo.size).toBe(13)
    expect(right).toBe(2)
    expect(top).toBe(2)
  })

  it('draws a sigma, 13 px, in the top right corner of the box of a formula tall enough for it (ISC-1034, ISC-1035)', async () => {
    const lines = Array.from({ length: 30 }, (_, at) => `x_${String(at)} = y_${String(at)}`)
    await open(['first', '', '$$', ...lines, '$$', '', ...filler])
    const [found] = boxes()
    const mark = markIn(found)
    if (found === undefined || mark === null) throw new Error('no mark')
    expect(shapes).toHaveLength(0)
    expect(mark.width).toBe(13)
    expect(mark.height).toBe(13)
    expect(found.x + found.width - (mark.x + mark.width)).toBe(2)
    expect(mark.y - found.y).toBe(2)
  })

  it('leaves a box with no room for the mark bare (ISC-1024)', async () => {
    await open(['first', '', '$$', 'x^2', '$$', '', ...filler])
    expect(boxes()).toHaveLength(1)
    expect(markIn(boxes()[0])).toBeNull()
    expect(shapes).toHaveLength(0)
  })
})

const disk = 'asset://localhost/docs/pic.png'

describe('pictures in the preview minimap (ISC-950 to ISC-952)', () => {
  it('loads a picture from disk and paints it within the column', async () => {
    await open(['first', '', '![a](pic.png)', '', ...filler])
    await wait()
    expect(asked).toContain(disk)
    expect(pictures).toHaveLength(1)
    expect(pictures[0]?.width).toBeGreaterThan(0)
    expect(pictures[0]?.width).toBeLessThanOrEqual(112)
  })

  it('paints a picture inside a line of text', async () => {
    await open(['first', '', 'text ![a](pic.png) more', '', ...filler])
    await wait()
    expect(pictures).toHaveLength(1)
    expect(pictures[0]?.x).toBeGreaterThan(0)
  })

  it('keeps a picture inside text within its line’s height while the line is unmeasured', async () => {
    // The size is known, but the editor still has the line at a text line’s height.
    rememberImageSize(disk, 1200, 600)
    await open(['first', '', 'text ![a](pic.png) more', '', ...filler])
    await wait()
    expect(pictures).toHaveLength(1)
    // A line of the page is 14 px, under 2 px of the minimap.
    expect(pictures[0]?.height).toBeLessThanOrEqual(3)
  })

  it('shows a box for a picture that cannot be read, and asks for it once', async () => {
    loads = false
    await open(['first', '', '![a](pic.png)', '', ...filler])
    await redraw()
    await redraw()
    expect(pictures).toEqual([])
    expect(color('muted').length).toBeGreaterThan(0)
    expect(asked).toEqual([disk])
  })

  it('asks the network for nothing, and paints a web picture once the editor has it', async () => {
    const view = await open(['first', '', '![a](https://example.com/p.png)', '', ...filler])
    await redraw()
    expect(asked).toEqual([])
    expect(pictures).toEqual([])
    expect(color('muted').length).toBeGreaterThan(0)
    const img = view.contentDOM.querySelector('img')
    if (img === null) throw new Error('the editor drew no picture')
    Object.defineProperties(img, {
      naturalWidth: { value: 800 },
      naturalHeight: { value: 400 },
    })
    img.dispatchEvent(new Event('load'))
    await wait()
    await wait()
    expect(pictures).toHaveLength(1)
    expect(asked).toEqual([])
  })
})

describe('the sizes the minimap hands the editor (ISC-957, ISC-958)', () => {
  /** Far below what the editor draws, and within what the minimap shows. */
  const above = Array.from({ length: 150 }, (_, at) => `line ${String(at + 1)}`)
  const heightOf = (view: EditorView, line: number): number =>
    view.lineBlockAt(view.state.doc.line(line).from).height

  it('gives a picture the editor has not drawn the height it will be drawn at', async () => {
    const view = await open([...above, '', '![a](pic.png)', '', ...filler])
    await wait()
    await wait()
    expect(view.contentDOM.querySelector('img')).toBeNull()
    // 1200 x 600 in a column of 900 px is 450 px tall, with 14 px above and below.
    expect(heightOf(view, 152)).toBeCloseTo(478, 0)
  })

  it('leaves a picture the editor has drawn as it is when sizes are told', async () => {
    let load = (): void => undefined
    gate = new Promise((resolve) => {
      load = resolve
    })
    // One picture on the page, one far below what the editor draws.
    const far = ['', '![b](far.png)', '', ...filler]
    const view = await open(['first', '', '![a](pic.png)', '', ...above, ...far])
    expect(view.contentDOM.querySelectorAll('.cm-md-image')).toHaveLength(1)
    const drawn = blocksOf(view.state)[0]?.widget
    load()
    await wait()
    await wait()
    expect(heightOf(view, 156)).toBeCloseTo(478, 0)
    expect(blocksOf(view.state)[0]?.widget).toBe(drawn)
  })

  it('hands sizes over only once the scroll has stopped', async () => {
    let load = (): void => undefined
    gate = new Promise((resolve) => {
      load = resolve
    })
    const view = await open([...above, '', '![a](pic.png)', '', ...filler])
    await wait()
    load()
    for (let step = 0; step < 12; step++) {
      view.scrollDOM.dispatchEvent(new Event('scroll'))
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    // Neither the height nor the size a picture drawn now would reserve has changed.
    expect(heightOf(view, 152)).toBeCloseTo(188, 0)
    expect(imageSizeOf(disk)).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(heightOf(view, 152)).toBeCloseTo(478, 0)
  })

  it('tells the editor nothing when that would change nothing', async () => {
    for (const lines of [filler, ['first', '', '![a](pic.png)', '', ...filler]]) {
      const view = await open(lines)
      await wait()
      const told = vi.spyOn(view, 'dispatch')
      // As a tab switched back to: the same state, shown by new plugins.
      view.setState(view.state)
      await wait()
      expect(told).not.toHaveBeenCalled()
    }
  })

  it('draws no picture anew that the editor has on the page', async () => {
    const view = await open(['first', '', '![a](pic.png)', '', ...filler])
    const drawn = view.contentDOM.querySelector('.cm-md-image')
    expect(drawn).not.toBeNull()
    rememberImageSize(disk, 1200, 600)
    // Every block is scanned again, which makes a widget with the size known now.
    view.dispatch({ effects: imagesMoved.of(null) })
    expect(view.contentDOM.querySelector('.cm-md-image')).toBe(drawn)
    expect(view.contentDOM.querySelectorAll('.cm-md-image')).toHaveLength(1)
  })
})

describe('marks in the preview minimap (ISC-954)', () => {
  const find = async (view: EditorView, search: string): Promise<void> => {
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search, literal: true })) })
    await wait()
  }
  const found = (solid: boolean): Block[] =>
    color('find-match-active').filter((block) => (block.alpha === 1) === solid)

  it('marks a match on the painted word, whatever is hidden before it', async () => {
    const view = await open(['first', '', '**ab** foo', '', ...filler])
    await find(view, 'foo')
    expect(box(view).dataset.minimapKind).toBe('page')
    const mark = found(true)[0]!
    // A word’s block is centred in the row its mark fills.
    const word = color('foreground').filter(
      (block) => block.y >= mark.y && block.y < mark.y + mark.height,
    )
    expect(found(true)).toHaveLength(1)
    // The mark starts where the last painted word of its line does.
    expect(found(true)[0]?.x).toBe(Math.max(...word.map((block) => block.x)))
    expect(found(false)).toHaveLength(1)
  })

  it('marks the block that holds a match in a table', async () => {
    const view = await open(['first', '', '| a | b |', '|---|---|', '| c | zzz |', '', ...filler])
    await find(view, 'zzz')
    expect(found(false)).toHaveLength(1)
    expect(found(false)[0]?.height).toBeGreaterThan(3)
  })

  it('marks the folder search hits on their words, and takes them off with the search', async () => {
    const view = await open(['first', '', '**ab** foo', '', ...filler])
    const from = view.state.doc.line(3).from + 7
    view.dispatch({ effects: setSearchHits.of([{ from, to: from + 3 }]) })
    await wait()
    expect(box(view).dataset.minimapKind).toBe('page')
    const mark = found(true)[0]!
    const word = color('foreground').filter(
      (block) => block.y >= mark.y && block.y < mark.y + mark.height,
    )
    expect(found(true)).toHaveLength(1)
    expect(mark.x).toBe(Math.max(...word.map((block) => block.x)))
    view.dispatch({ effects: setSearchHits.of([]) })
    await wait()
    expect(color('find-match-active')).toEqual([])
  })

  it('marks a selection under the text', async () => {
    const view = await open(['first', '', 'one two', '', ...filler])
    const from = view.state.doc.line(3).from
    view.dispatch({ selection: { anchor: from, head: from + 3 } })
    await wait()
    expect(box(view).dataset.minimapKind).toBe('page')
    const marks = color('selection')
    expect(marks.length).toBeGreaterThan(0)
    expect(painted.indexOf(marks[0]!)).toBeLessThan(
      painted.findIndex(
        (block) => block.color === 'var(--foreground)' && block.y >= (marks[0]?.y ?? 0),
      ),
    )
  })
})

describe('the shade and the pointer over a preview (ISC-926, ISC-955)', () => {
  const long = Array.from({ length: 2000 }, (_, at) => `line ${String(at + 1)}`)

  async function scrollable(): Promise<EditorView> {
    const view = await open(long)
    let top = 0
    Object.defineProperty(view.scrollDOM, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    return view
  }
  const shade = (view: EditorView): { top: number; height: number } => {
    const found = box(view).querySelector<HTMLElement>('[data-minimap-shade]')
    return {
      top: Number.parseFloat(found?.style.top ?? ''),
      height: Number.parseFloat(found?.style.height ?? ''),
    }
  }
  const pointer = (view: EditorView, type: string, y: number): void => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientY: y,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
    })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    box(view).dispatchEvent(event)
  }

  it('keeps the part on screen under the shade from the start of a long file to its end', async () => {
    const view = await scrollable()
    expect(shade(view).top).toBeCloseTo(0, 0)
    expect(shade(view).height).toBeCloseTo((400 * 112) / 900, 0)
    view.scrollDOM.scrollTop = view.contentHeight - 400
    view.scrollDOM.dispatchEvent(new Event('scroll'))
    await wait()
    expect(shade(view).top + shade(view).height).toBeGreaterThan(380)
    // No further than the room the page has below its last line.
    expect(shade(view).top + shade(view).height).toBeLessThanOrEqual(405)
  })

  it('brings a pressed place to the middle of the screen', async () => {
    const view = await scrollable()
    pointer(view, 'pointerdown', 200)
    const wanted = (200 * 900) / 112 - 200
    expect(Math.abs(view.scrollDOM.scrollTop - wanted)).toBeLessThan(30)
    expect(box(view).hasAttribute('data-dragging')).toBe(false)
  })

  it('keeps the pressed line in the middle as the heights above it are corrected', async () => {
    const view = await scrollable()
    pointer(view, 'pointerdown', 200)
    const first = view.scrollDOM.scrollTop
    // Coming to new lines, the editor finds the ones before the pressed one 100 px taller.
    const middle = view.state.doc.lineAt(view.lineBlockAtHeight(first + 200).from).number
    const real = view.lineBlockAt.bind(view)
    vi.spyOn(view, 'lineBlockAt').mockImplementation((position) => {
      const block = real(position)
      const grown = view.state.doc.lineAt(block.from).number > middle - 5 ? 100 : 0
      return {
        from: block.from,
        to: block.to,
        top: block.top + grown,
        height: block.height,
        bottom: block.bottom + grown,
      } as ReturnType<typeof real>
    })
    await wait()
    expect(Math.abs(view.scrollDOM.scrollTop - first - 100)).toBeLessThan(10)
  })

  it('drags the text with the shade, to the end at the bottom', async () => {
    const view = await scrollable()
    expect(box(view).dataset.minimapKind).toBe('page')
    pointer(view, 'pointerdown', 1)
    expect(box(view).hasAttribute('data-dragging')).toBe(true)
    pointer(view, 'pointermove', 399)
    expect(view.scrollDOM.scrollTop).toBe(4000)
    pointer(view, 'pointerup', 399)
  })
})

describe('what painting the preview reads (ISC-929)', () => {
  it('asks the editor about no more lines than the stretch it shows', async () => {
    const view = await open(Array.from({ length: 20_000 }, (_, at) => `line ${String(at + 1)}`))
    const spy = vi.spyOn(view, 'lineBlockAt')
    await redraw()
    // 400 px of minimap show about 3,200 px of page: some 230 lines.
    expect(spy.mock.calls.length).toBeGreaterThan(50)
    expect(spy.mock.calls.length).toBeLessThan(400)
  })

  it('reads only the stretch it shows of a line of two million letters', async () => {
    const view = await open(['word '.repeat(400_000)])
    const spy = vi.spyOn(Object.getPrototypeOf(view.state.doc) as Text, 'sliceString')
    await redraw()
    const longest = Math.max(0, ...spy.mock.calls.map(([from, to]) => (to ?? 2_000_000) - from))
    expect(box(view).dataset.minimapKind).toBe('page')
    expect(longest).toBeLessThan(100_000)
    expect(painted.length).toBeGreaterThan(0)
  })
})

describe('pictures that cannot be drawn and HTML blocks in the preview minimap (polish after the owner review)', () => {
  /** What is painted in the mark color inside the muted box `found`. */
  const marksIn = (found: Block | undefined): Block[] =>
    found === undefined
      ? []
      : color('syntax-marker').filter(
          (block) =>
            block.x >= found.x &&
            block.y >= found.y &&
            block.x + block.width <= found.x + found.width &&
            block.y + block.height <= found.y + found.height,
        )

  it('puts the picture mark in the box of a picture that cannot be read', async () => {
    loads = false
    await open(['first', '', '![a](pic.png)', '', ...filler])
    await redraw()
    await redraw()
    const [found] = color('muted')
    expect(found).toBeDefined()
    const mark = marksIn(found)
    expect(mark.length).toBeGreaterThan(0)
    // 13 px square, in the top right corner, as the marks of a formula and a diagram.
    const right = Math.max(...mark.map((block) => block.x + block.width))
    const top = Math.min(...mark.map((block) => block.y))
    expect((found?.x ?? 0) + (found?.width ?? 0) - right).toBe(2)
    expect(top - (found?.y ?? 0)).toBe(2)
    expect(Math.max(...mark.map((block) => block.y + block.height)) - top).toBe(13)
  })

  it('leaves a picture that is drawn without the mark', async () => {
    await open(['first', '', '![a](pic.png)', '', ...filler])
    await wait()
    expect(pictures).toHaveLength(1)
    expect(color('syntax-marker')).toHaveLength(0)
  })

  const block = [
    '<div align="center">',
    '  <h1>Title</h1>',
    '  <p>one</p>',
    '  <p>two</p>',
    '  <p>three</p>',
    '  <p>four</p>',
    '  <p>five</p>',
    '</div>',
  ]

  it('paints an HTML block as a box across its column with the HTML5 logo, 13 px, in its top right corner', async () => {
    await open(['first', '', ...block, '', ...filler])
    const boxes = color('muted')
    expect(boxes).toHaveLength(1)
    expect(boxes[0]?.x).toBe(0)
    expect(shapes).toHaveLength(1)
    const [logo] = shapes
    expect(logo?.path).toBe(HTML5_PATH)
    expect(logo?.color).toBe('var(--syntax-marker)')
    expect(logo?.size).toBe(13)
    const [found] = boxes
    expect((found?.x ?? 0) + (found?.width ?? 0) - ((logo?.x ?? 0) + (logo?.size ?? 0))).toBe(2)
    expect((logo?.y ?? 0) - (found?.y ?? 0)).toBe(2)
  })

  it('paints the lines of an HTML block the caret is in as text, not a box', async () => {
    const view = await open(['first', '', ...block, '', ...filler])
    expect(color('muted')).toHaveLength(1)
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('<h1>') } })
    await redraw()
    expect(color('muted')).toHaveLength(0)
  })
})

describe('the pictures of an HTML block in the preview minimap (polish after the owner review)', () => {
  const doc = [
    'first',
    '',
    '<div align="center">',
    '  <img src="pic.png" alt="p" width="300" height="150">',
    '  <p>one</p>',
    '  <p>two</p>',
    '  <p>three</p>',
    '  <p>four</p>',
    '</div>',
    '',
    ...filler,
  ]

  /** jsdom lays nothing out: the page's picture frame is told to be 300 by 150 px, 100 px into its block. */
  let laidOut = true
  const layout = (): void => {
    laidOut = true
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const frame = laidOut && this.classList.contains('cm-md-image-frame')
      return {
        left: frame ? 100 : 0,
        top: frame ? 40 : 0,
        width: frame ? 300 : 0,
        height: frame ? 150 : 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }
    })
  }

  it('paints the thumbnail of a picture the block holds where the page has it', async () => {
    layout()
    await open(doc)
    await wait()
    expect(pictures).toHaveLength(1)
    expect(asked).toContain(disk)
    // 100 px of 900 into the column, at the scale of the minimap.
    expect(pictures[0]?.x).toBe(Math.round(100 * (112 / 900)))
    expect(pictures[0]?.width).toBeGreaterThan(0)
  })

  it('keeps the thumbnail of a block that has left the page, so its box does not change', async () => {
    layout()
    const view = await open(doc)
    await wait()
    expect(pictures).toHaveLength(1)
    const first = pictures[0]
    // The block is no longer drawn on the page (scrolled far away): its frames cannot be read now.
    laidOut = false
    pictures = []
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    await redraw()
    await redraw()
    expect(pictures).toHaveLength(1)
    expect(pictures[0]?.x).toBe(first?.x)
    expect(pictures[0]?.width).toBe(first?.width)
    expect(pictures[0]?.height).toBe(first?.height)
  })

  it('paints a box with the picture mark for a picture that cannot be read', async () => {
    layout()
    loads = false
    await open(doc)
    await redraw()
    await redraw()
    expect(pictures).toEqual([])
    const frameBox = color('border').find((block) => block.x === Math.round(100 * (112 / 900)))
    expect(frameBox).toBeDefined()
    const inside = color('syntax-marker').filter(
      (block) =>
        frameBox !== undefined &&
        block.x >= frameBox.x &&
        block.x + block.width <= frameBox.x + frameBox.width &&
        block.y >= frameBox.y &&
        block.y + block.height <= frameBox.y + frameBox.height,
    )
    expect(inside.length).toBeGreaterThan(0)
  })

  it('paints only the box of a block whose pictures are not on the page', async () => {
    await open(doc)
    await wait()
    expect(pictures).toEqual([])
    expect(color('muted')).toHaveLength(1)
  })
})

describe('the minimap is quiet (P9.2-T38, ISC-1149)', () => {
  it('paints the text, headings, code, rules and tables below full strength, all alike', async () => {
    await open([
      'first',
      '',
      '## Title',
      '',
      'body',
      '',
      '```',
      'code',
      '```',
      '',
      '---',
      '',
      '| a | b |',
      '|---|---|',
      '| c | d |',
      '',
      ...filler,
    ])
    const seen = new Set<number>()
    for (const token of ['foreground', 'syntax-heading', 'syntax-code-background', 'border']) {
      const alphas = new Set(color(token).map((block) => block.alpha))
      expect(alphas.size, token).toBe(1)
      const [alpha] = [...alphas]
      expect(alpha, token).toBeLessThan(1)
      expect(alpha, token).toBeGreaterThan(0.3)
      seen.add(alpha ?? 1)
    }
    // One strength for all of it, so the page reads as one soft shape.
    expect(seen.size).toBe(1)
  })

  it('mutes a picture, and the logo of a diagram, as well', async () => {
    await open(['first', '', '![a](a.png)', '', ...filler])
    expect(pictures).toHaveLength(1)
    expect(pictures[0]?.alpha).toBeLessThan(1)
    await open(['first', '', '```mermaid', 'flowchart LR', '  A --> B', '```', '', ...filler])
    expect(shapes).toHaveLength(1)
    expect(shapes[0]?.alpha).toBeLessThan(1)
  })

  it('keeps a find match and the selection at full strength, and their faint band at its own', async () => {
    const view = await open(['first', '', 'foo bar foo', '', ...filler])
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'foo', literal: true })) })
    await wait()
    const solid = color('find-match-active').filter((block) => block.alpha === 1)
    expect(solid.length).toBeGreaterThan(0)
    const band = color('find-match-active').filter((block) => block.alpha < 1)
    expect(band.length).toBeGreaterThan(0)
    // The band is the faint one of the two: the muting does not touch it.
    expect(band[0]?.alpha).toBeLessThan(0.5)
    view.dispatch({ selection: { anchor: 0, head: 5 } })
    await wait()
    expect(color('selection').some((block) => block.alpha === 1)).toBe(true)
  })
})
