// @vitest-environment jsdom
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { documentOfTab, followerOfTab, openPath, resetDocuments } from '@/documents/store'
import {
  cancelRenameHeading,
  confirmRenameHeading,
  openRenameHeading,
  renameHeadingPrompt,
  resetHeadingRename,
} from '@/features/headingRename/store'
import { resetSettings, settings } from '@/lib/settings'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { runCommand } from '@/workbench/commands'
import { COMMAND_IDS, registerDefaultCommands } from '@/workbench/defaultCommands'
import { resetWorkbench } from '@/workbench/store'

describe('ISC-1765 & ISC-1766: heading rename refactoring and context-aware F2', () => {
  let host: MockHost
  let removeCommands: (() => void) | undefined

  const GUIDE = 'C:/ws/guide.md'
  const API = 'C:/ws/api.md'

  beforeEach(() => {
    resetSettings()
    resetWorkbench()
    resetDocuments()
    resetHeadingRename()
    host = createMockHost({
      roots: ['C:/ws'],
      files: {
        [GUIDE]: '# Guide\n\n## Setup\n\nJump to [Setup](#setup) now.\n',
        [API]: '# API\n\nSee [Guide Setup](guide.md#setup).\n',
      },
    })
    setHost(host)
    removeCommands = registerDefaultCommands()
  })

  afterEach(() => {
    removeCommands?.()
    removeCommands = undefined
    setHost(undefined)
    document.body.replaceChildren()
  })

  it('previews link counts, rewrites same-file and workspace links regardless of links.onRename, and undoes in one step', async () => {
    // Even with links.onRename = 'never', heading rename updates links when checked.
    settings.links.onRename = 'never'
    const tab = await openPath(GUIDE)
    const follower = followerOfTab(tab)
    if (follower === undefined) throw new Error('no follower')
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ state: follower.state, parent })
    follower.show(view)
    try {
      const headingPos = view.state.doc.toString().indexOf('Setup')
      view.dispatch({ selection: { anchor: headingPos } })
      view.focus()

      // F2 (COMMAND_IDS.rename) on a focused heading line opens Rename Heading instead of file rename.
      await runCommand(COMMAND_IDS.rename)
      expect(renameHeadingPrompt.value?.heading.rawText).toBe('Setup')
      expect(renameHeadingPrompt.value?.plan).toEqual({
        oldSlug: 'setup',
        sameFileLinks: 1,
        otherFileLinks: 1,
        otherFiles: 1,
      })

      await confirmRenameHeading('Getting Started', true)
      expect(renameHeadingPrompt.value).toBeNull()
      expect(view.state.doc.toString()).toBe(
        '# Guide\n\n## Getting Started\n\nJump to [Setup](#getting-started) now.\n',
      )
      expect(host.files.read(API)).toBe('# API\n\nSee [Guide Setup](guide.md#getting-started).\n')

      // Single undo on the document reverts both heading text and same-file link in one step.
      documentOfTab(tab)?.undo(follower)
      expect(view.state.doc.toString()).toBe(
        '# Guide\n\n## Setup\n\nJump to [Setup](#setup) now.\n',
      )
    } finally {
      follower.park()
      view.destroy()
    }
  })

  it('supports text-only rename when updateLinks is unchecked and cancel leaves text unchanged', async () => {
    const tab = await openPath(GUIDE)
    const follower = followerOfTab(tab)
    if (follower === undefined) throw new Error('no follower')
    const headingPos = follower.state.doc.toString().indexOf('Setup')
    follower.dispatch({ selection: { anchor: headingPos } })

    expect(await openRenameHeading()).toBe(true)
    cancelRenameHeading()
    expect(renameHeadingPrompt.value).toBeNull()

    expect(await openRenameHeading()).toBe(true)
    await confirmRenameHeading('Quick Start', false)
    expect(documentOfTab(tab)?.master.doc.toString()).toBe(
      '# Guide\n\n## Quick Start\n\nJump to [Setup](#setup) now.\n',
    )
    expect(host.files.read(API)).toBe('# API\n\nSee [Guide Setup](guide.md#setup).\n')
  })
})
