/**
 * The line between two split panes shows against the page (P9.2-T48, ISC-1184): its contrast ratio
 * with `--background` is 1.5 to 1.7 in each built-in theme, a little more than the 1.15 to 1.29 it
 * had. The range has a ceiling too, because the line is meant to stay quiet. Whether it looks right
 * is the owner's claim (ISC-1185).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrast, parseColor } from '@/lib/color'

const root = resolve(import.meta.dirname, '../..')
const folder = resolve(root, 'src/styles/themes')

function declarations(css: string): Map<string, string> {
  const found = new Map<string, string>()
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const match of bare.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    found.set(match[1] ?? '', (match[2] ?? '').trim())
  }
  return found
}

const themes = readdirSync(folder)
  .filter((file) => file.endsWith('.css'))
  .sort()
  .map(
    (file) =>
      [
        file.replace(/\.css$/, ''),
        declarations(readFileSync(resolve(folder, file), 'utf8')),
      ] as const,
  )

function resolveToken(theme: Map<string, string>, name: string): string {
  let value = theme.get(name)
  for (let hops = 0; value !== undefined && hops < 5; hops++) {
    const next = /^var\((--[\w-]+)\)$/.exec(value)?.[1]
    if (!next) return value
    value = theme.get(next)
  }
  throw new Error(`Cannot resolve ${name}`)
}

describe('the pane handle against the page (ISC-1184)', () => {
  it('covers the four built-in themes', () => {
    expect(themes.map(([name]) => name)).toEqual(['dark', 'light', 'monochrome', 'sepia'])
  })

  for (const [name, theme] of themes) {
    it(`has a contrast ratio of 1.5 to 1.7 in ${name}`, () => {
      const ratio = contrast(
        parseColor(resolveToken(theme, '--handle')),
        parseColor(resolveToken(theme, '--background')),
      )
      expect(ratio).toBeGreaterThanOrEqual(1.5)
      expect(ratio).toBeLessThanOrEqual(1.7)
    })
  }
})
