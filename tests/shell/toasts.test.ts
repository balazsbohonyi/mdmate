// @vitest-environment jsdom
/**
 * The toasts that tell the user a thing did not work: the real report functions and the real
 * Toaster, in the shell, against the browser stand-in for the host. (The other tests swap the
 * report functions for a recorder; see tests/helpers/setupToasts.ts.)
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { resetDocuments, openPath } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost } from '@/platform/mock'
import { activeTabId } from '@/workbench/tabMenu'
import AppShell from '@/shell/AppShell.vue'
import { resetWorkbench } from '@/workbench/store'

// The app's own reports must reach the real Toaster here too.
vi.unmock('@/shell/toasts')

type Toasts = typeof import('@/shell/toasts')
let toasts: Toasts

beforeAll(() => {
  // jsdom has no layout; CodeMirror's mouse handling asks ranges for their boxes.
  const empty = { length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
  Range.prototype.getClientRects = () => empty
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

let mounted: { app: App; root: HTMLElement } | undefined

async function flush(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()
  }
}

async function mountShell(): Promise<HTMLElement> {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(TooltipProvider, null, () => h(AppShell)) })
  app.mount(root)
  mounted = { app, root }
  await flush()
  return root
}

/** The toasts on screen, as [type, text], oldest first (the page lists the newest first). */
function shown(): [string | null, string][] {
  return [...document.querySelectorAll('[data-sonner-toast]')]
    .reverse()
    .map((toast) => [
      toast.getAttribute('data-type'),
      toast.querySelector('[data-title]')?.textContent?.trim() ?? '',
    ])
}

beforeEach(async () => {
  vi.useFakeTimers()
  toasts = await vi.importActual<Toasts>('@/shell/toasts')
  setHost(createMockHost({ files: { '/work/a.md': 'a\n', '/work/b.md': 'b\n' } }))
})

afterEach(async () => {
  toasts.dismissAllToasts()
  await vi.advanceTimersByTimeAsync(1000)
  mounted?.app.unmount()
  mounted?.root.remove()
  mounted = undefined
  resetDocuments()
  resetWorkbench()
  vi.useRealTimers()
})

describe('toasts for things that went wrong', () => {
  it('shows an error and a warning, each at its own level', async () => {
    await mountShell()
    toasts.reportError('Could not open x.md: gone')
    toasts.reportWarning('Link target not found: y.md')
    await flush()
    expect(shown()).toEqual([
      ['error', 'Could not open x.md: gone'],
      ['warning', 'Link target not found: y.md'],
    ])
  })

  it('stacks different messages, up to four at a time', async () => {
    await mountShell()
    for (const n of [1, 2, 3, 4, 5]) toasts.reportWarning(`message ${String(n)}`)
    await flush()
    // The fifth is kept but not shown until room is made.
    expect(document.querySelectorAll('[data-sonner-toast][data-visible="true"]')).toHaveLength(4)
  })

  it('shows the same message once, and starts its time again', async () => {
    await mountShell()
    toasts.reportWarning('same thing')
    await flush()
    await vi.advanceTimersByTimeAsync(9000)
    toasts.reportWarning('same thing')
    await flush()
    expect(shown()).toHaveLength(1)
    // Twelve seconds after the first showing it would be gone; the second showing keeps it.
    await vi.advanceTimersByTimeAsync(5000)
    await flush()
    expect(shown()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(8000)
    await flush()
    expect(shown()).toHaveLength(0)
  })

  it('closes a toast by itself after twelve seconds, each on its own time', async () => {
    await mountShell()
    toasts.reportError('first')
    await flush()
    await vi.advanceTimersByTimeAsync(6000)
    toasts.reportError('second')
    await flush()
    await vi.advanceTimersByTimeAsync(5500)
    await flush()
    expect(shown().map(([, text]) => text)).toEqual(['first', 'second'])
    await vi.advanceTimersByTimeAsync(1500)
    await flush()
    expect(shown().map(([, text]) => text)).toEqual(['second'])
    await vi.advanceTimersByTimeAsync(6000)
    await flush()
    expect(shown()).toEqual([])
  })

  it('waits while the pointer is on the stack', async () => {
    await mountShell()
    toasts.reportWarning('hold on')
    await flush()
    const list = document.querySelector('[data-sonner-toaster]')
    expect(list).not.toBeNull()
    list?.dispatchEvent(new MouseEvent('mouseenter'))
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(shown()).toHaveLength(1)
    list?.dispatchEvent(new MouseEvent('mouseleave'))
    await vi.advanceTimersByTimeAsync(13_000)
    await flush()
    expect(shown()).toHaveLength(0)
  })

  it('has a close button on each toast', async () => {
    await mountShell()
    toasts.reportError('close me')
    await flush()
    const button = document.querySelector<HTMLElement>('[data-sonner-toast] [data-close-button]')
    expect(button).not.toBeNull()
    expect(
      document.querySelector('[data-sonner-toaster]')?.getAttribute('data-x-position') ?? 'right',
    ).toBe('right')
    button?.click()
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(shown()).toHaveLength(0)
  })

  it('shows a message again after its close button was used', async () => {
    await mountShell()
    toasts.reportError('close me twice')
    await flush()
    document.querySelector<HTMLElement>('[data-sonner-toast] [data-close-button]')?.click()
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(shown()).toHaveLength(0)
    toasts.reportError('close me twice')
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(shown()).toEqual([['error', 'close me twice']])
  })

  it('closes every toast when the active tab changes', async () => {
    await mountShell()
    const a = await openPath('/work/a.md')
    await openPath('/work/b.md')
    toasts.reportWarning('about a')
    toasts.reportError('about b')
    await flush()
    expect(shown()).toHaveLength(2)
    const { selectTab } = await import('@/workbench/store')
    selectTab(a)
    await flush()
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(shown()).toEqual([])
  })

  it('closes every toast when the tab shown is closed', async () => {
    await mountShell()
    await openPath('/work/a.md')
    const b = await openPath('/work/b.md')
    toasts.reportError('about b')
    await flush()
    expect(shown()).toHaveLength(1)
    const { closeTabById } = await import('@/workbench/store')
    closeTabById(b)
    await flush()
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(shown()).toEqual([])
  })

  it('closes every toast when another pane takes the focus', async () => {
    await mountShell()
    await openPath('/work/a.md')
    const { splitActivePane, focusPane } = await import('@/workbench/store')
    const { workbenchLayout } = await import('@/workbench/store')
    const first = workbenchLayout.value.activePane
    splitActivePane('row')
    await flush()
    expect(workbenchLayout.value.activePane).not.toBe(first)
    toasts.reportWarning('about the new pane')
    await flush()
    expect(shown()).toHaveLength(1)
    focusPane(first)
    await flush()
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(shown()).toEqual([])
  })

  it.each([
    ['still up', 0],
    ['gone a while ago', 2000],
  ])(
    'shows a message again after the tabs change, the first toast %s (ISC-809)',
    async (_, wait) => {
      await mountShell()
      const a = await openPath('/work/a.md')
      const b = await openPath('/work/b.md')
      await flush()
      toasts.reportError('Could not open tool.exe')
      await flush()
      expect(shown()).toHaveLength(1)
      const { selectTab } = await import('@/workbench/store')
      if (wait > 0) {
        selectTab(a)
        await vi.advanceTimersByTimeAsync(wait)
        await flush()
        expect(shown()).toHaveLength(0)
      }
      selectTab(wait > 0 ? b : a)
      await nextTick()
      toasts.reportError('Could not open tool.exe')
      await vi.advanceTimersByTimeAsync(1000)
      await flush()
      expect(shown()).toEqual([['error', 'Could not open tool.exe']])
    },
  )

  it('names a refused file again after Open All opened the rest (ISC-809)', async () => {
    setHost(
      createMockHost({
        files: { '/work/a.md': 'a\n', '/work/b.md': 'b\n', '/work/pack.zip': 'z' },
        roots: ['/work'],
      }),
    )
    await mountShell()
    const tree = await import('@/features/tree/store')
    await tree.restoreWorkspace([])
    await flush()
    const refusal = 'Could not open /work/pack.zip: pack.zip is not a text file'
    // Selecting the file in the tree already tried it, so its message was shown before.
    toasts.reportError(`${refusal}, so mdmate cannot open it`)
    await flush()
    tree.setSelection(
      ['pack.zip', 'a.md', 'b.md'].map((name) => ({ root: '/work', path: `/work/${name}` })),
    )
    const done = tree.openAllSelected()
    await vi.advanceTimersByTimeAsync(1000)
    await done
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(shown()).toEqual([['error', `${refusal}, so mdmate cannot open it`]])
    tree.resetTree()
  })

  it('still says why when a file that is open and refused is opened again (ISC-813)', async () => {
    const host = createMockHost({ files: { '/work/a.md': 'a\n', '/work/b.md': 'b\n' } })
    setHost(host)
    await mountShell()
    const a = await openPath('/work/a.md')
    await openPath('/work/b.md')
    await flush()
    // The watcher said nothing, so opening the file is what finds the change.
    host.withoutEvents(() => host.files.write('/work/a.md', '\u0000'))
    const done = openPath('/work/a.md')
    await vi.advanceTimersByTimeAsync(1000)
    await done
    await flush()
    expect(activeTabId()).toBe(a)
    expect(shown()).toEqual([['warning', expect.stringContaining('cannot be loaded')]])
  })

  it('keeps a toast when the active tab stays the same', async () => {
    await mountShell()
    await openPath('/work/a.md')
    toasts.reportWarning('stays')
    await flush()
    await vi.advanceTimersByTimeAsync(3000)
    await flush()
    expect(shown()).toHaveLength(1)
  })
})
