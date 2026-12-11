/**
 * The sidebar edge (P9.2-T49, ISC-1186): a 1 px line at rest, a 4 px band while the pointer is on it,
 * it has the focus or it is pressed, and a grab box 4 px wide the whole time, like the pane handle.
 * jsdom does not run Tailwind, so the contract is read from the classes; the look in the real
 * window is the owner's claim (ISC-1187).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../..')
const frame = readFileSync(resolve(root, 'src/shell/SidebarFrame.vue'), 'utf8')
const classes = /data-sidebar-handle\s+class="([^"]*)"/.exec(frame)?.[1]?.split(/\s+/) ?? []

describe('the sidebar edge (ISC-1186)', () => {
  it('keeps a grab box 4 px wide that no state changes, and paints nothing in it', () => {
    expect(classes).toContain('w-1')
    expect(classes).toContain('-right-0.5')
    expect(classes.some((name) => /^(?:[\w-]+:)*bg-/.test(name) && !name.includes('before:'))).toBe(
      false,
    )
    expect(classes.filter((name) => /(?:^|:)w-/.test(name) && !name.includes('before:'))).toEqual([
      'w-1',
    ])
  })

  it('draws a 1 px line at rest, on the sidebar border, without catching the pointer', () => {
    expect(classes).toContain('before:absolute')
    expect(classes).toContain('before:pointer-events-none')
    expect(classes).toContain('before:left-0.5')
    expect(classes).toContain('before:w-px')
    expect(classes).toContain('before:bg-handle')
  })

  it.each(['hover', 'focus-visible', 'active'])(
    'draws the 4 px band in the active colour on %s',
    (state) => {
      expect(classes).toContain(`${state}:before:left-0`)
      expect(classes).toContain(`${state}:before:w-1`)
      expect(classes).toContain(`${state}:before:bg-handle-active`)
    },
  )
})
