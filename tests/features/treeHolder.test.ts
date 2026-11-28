// @vitest-environment jsdom
/**
 * A folder that is, or holds, a workspace folder. A rename, a move, a delete or a replacing copy of
 * it would take the workspace folder along, so the host refuses (ISC-831).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { resetDocuments } from '@/documents/store'
import { resetTree, restoreWorkspace, toggleFolder } from '@/features/tree/store'
import { setHost } from '@/platform'
import { createMockHost, type MockHost } from '@/platform/mock'
import { resetWorkbench } from '@/workbench/store'

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
async function flush(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    await settle()
    await nextTick()
  }
}

const FILES: Record<string, string> = {
  '/work/a.md': 'a',
  '/work/b.md': 'b',
  '/work/dest/x.md': 'x',
  '/work/holder/note.md': 'note',
  '/work/holder/inner/in.md': 'in',
  '/outside/holder/new.md': 'new',
  '/outside/inner/new.md': 'new',
}
const KEPT = '/work/holder/inner/in.md'

let host: MockHost

beforeEach(async () => {
  resetTree()
  resetDocuments()
  resetWorkbench()
  host = createMockHost({ files: FILES, roots: ['/work', '/work/holder/inner'] })
  setHost(host)
  await restoreWorkspace([])
  await toggleFolder('/work/holder', '/work')
  await flush()
})

afterEach(() => {
  document.body.innerHTML = ''
  setHost(undefined)
  resetTree()
})

describe('the host refuses (ISC-831)', () => {
  it('a rename and a move of a folder that holds a workspace folder', async () => {
    const refused = { kind: 'invalid' }
    await expect(host.renameEntry('/work/holder', 'kept')).rejects.toMatchObject(refused)
    await expect(host.moveEntry('/work/holder', '/work/dest')).rejects.toMatchObject(refused)
    expect(host.files.has(KEPT)).toBe(true)
  })

  it.each([
    ['a folder that holds one', '/outside/holder', '/work'],
    ['a workspace folder itself', '/outside/inner', '/work/holder'],
  ])('a copy that would replace %s', async (_what, source, into) => {
    host.simulateDrop([source])
    const name = source.slice(source.lastIndexOf('/') + 1)
    const report = await host.copyDropped(into, [source], [{ name, answer: 'replace' }])
    expect(report.copied).toEqual([])
    expect(report.failed.map((failure) => failure.name)).toEqual([name])
    expect(report.failed[0]?.message).toContain('workspace folder')
    expect(host.files.has(KEPT)).toBe(true)
    expect(host.recycled).toEqual([])
  })
})
