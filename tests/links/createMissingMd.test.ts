// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { followLinkFrom, pendingLink, resolvePendingLink } from '@/documents/links'
import { documentOfTab, openPath, resetDocuments } from '@/documents/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { findPane } from '@/workbench/splitTree'
import { resetWorkbench, workbenchLayout } from '@/workbench/store'
import { toasts } from '../helpers/toasts'

describe('ISC-1757..1759: Ctrl+Click to create missing relative .md files inside workspace root', () => {
  let host: MockHost

  beforeEach(() => {
    host = createMockHost({
      roots: ['C:/ws'],
      files: {
        'C:/ws/guide.md':
          '# Guide\n\nSee [Arch](./sub/arch.md), [Out](../outside.md), [Txt](note.txt).\n',
      },
    })
    setHost(host)
    resetWorkbench()
    resetDocuments()
    pendingLink.value = null
  })

  afterEach(() => {
    setHost(undefined)
  })

  const activePath = () => {
    const tab = findPane(workbenchLayout.value, workbenchLayout.value.activePane)?.activeTab
    return tab == null ? null : (documentOfTab(tab)?.path ?? null)
  }

  it('shows create confirmation banner for missing .md inside root, cancels cleanly, and creates on confirm', async () => {
    const tab = await openPath('C:/ws/guide.md')
    await followLinkFrom(tab, './sub/arch.md')

    expect(pendingLink.value).toEqual({
      kind: 'create',
      tabId: tab,
      docId: documentOfTab(tab)?.id,
      href: './sub/arch.md',
      path: 'C:/ws/sub/arch.md',
    })

    // Cancelling leaves the filesystem untouched and stays on guide.md.
    await resolvePendingLink('cancel')
    expect(pendingLink.value).toBeNull()
    expect(activePath()).toBe('C:/ws/guide.md')

    // Re-following and confirming creates the file and opens it in a tab.
    await followLinkFrom(tab, './sub/arch.md')
    expect(pendingLink.value?.kind).toBe('create')
    await resolvePendingLink('create')
    expect(pendingLink.value).toBeNull()
    expect(activePath()).toBe('C:/ws/sub/arch.md')
  })

  it('refuses outside-root, non-Markdown, and unsafe links without offering creation', async () => {
    const tab = await openPath('C:/ws/guide.md')

    await followLinkFrom(tab, '../outside.md')
    expect(pendingLink.value).toBeNull()
    expect(toasts.last).toContain('not found')

    await followLinkFrom(tab, 'note.txt')
    expect(pendingLink.value).toBeNull()
    expect(toasts.last).toContain('not found')

    await followLinkFrom(tab, 'https://example.com/nope')
    expect(pendingLink.value).toBeNull()
  })
})
