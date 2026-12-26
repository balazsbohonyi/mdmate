// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EditorView } from '@codemirror/view'
import { followerOfTab, openInActivePane, resetDocuments } from '@/documents/store'
import { openDraggedFiles } from '@/features/tree/dragOpen'
import { resetTree, restoreWorkspace } from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { findPane } from '@/workbench/splitTree'
import { resetWorkbench, workbenchLayout } from '@/workbench/store'

let host: MockHost

beforeEach(async () => {
  resetWorkbench()
  resetDocuments()
  resetTree()
  host = createMockHost({
    roots: ['/ws'],
    files: {
      '/ws/docs/guide.md': '# Guide\n\nSee ',
      '/ws/docs/sub/api ref.md': '# API Ref\n',
      '/ws/schema.json': '{}',
    },
  })
  setHost(host)
  await restoreWorkspace([])
})

afterEach(() => {
  resetWorkbench()
  resetDocuments()
  resetTree()
  setHost(undefined)
})

describe('ISC-1752: Shift+drag workspace file linking vs plain drag open', () => {
  it('inserts relative Markdown links on Shift+drag onto editable Markdown text and opens on plain drag', async () => {
    const tab = await openInActivePane('/ws/docs/guide.md')
    const pane = findPane(workbenchLayout.value, workbenchLayout.value.activePane)!
    const follower = followerOfTab(tab)!
    const hostEl = document.createElement('div')
    document.body.append(hostEl)
    const view = new EditorView({ state: follower.state, parent: hostEl })
    try {
      const target = {
        kind: 'text' as const,
        paneId: pane.id,
        view,
        at: view.state.doc.length,
        preview: { left: 0, right: 2, top: 0, bottom: 16 },
      }

      // Shift+drag inserts relative Markdown links in one undoable step, keeping guide.md active.
      await openDraggedFiles(
        ['/ws/docs/sub/api ref.md', '/ws/schema.json'],
        '/ws/docs/sub/api ref.md',
        target,
        { linkNonImages: true },
      )
      expect(view.state.doc.toString()).toBe(
        '# Guide\n\nSee [api ref](<sub/api ref.md>) [schema.json](../schema.json)',
      )
      expect(findPane(workbenchLayout.value, pane.id)?.tabs).toHaveLength(1)

      // Plain drag (linkNonImages omitted/false) keeps P9.2-T41 behavior: opens the file as a tab.
      await openDraggedFiles(['/ws/docs/sub/api ref.md'], '/ws/docs/sub/api ref.md', target)
      expect(findPane(workbenchLayout.value, pane.id)?.tabs).toHaveLength(2)
    } finally {
      view.destroy()
      hostEl.remove()
    }
  })
})
