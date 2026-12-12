import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { isKatexStylesheet, katexWoff2Only, woff2Only } from '../../scripts/vite/katexFonts'

const css = readFileSync(createRequire(import.meta.url).resolve('katex/dist/katex.min.css'), 'utf8')

describe('the KaTeX font pruning (Phase 9.2, T10)', () => {
  it('leaves only the woff2 file of every font in the real stylesheet', () => {
    const before = css.match(/url\(fonts\/[^)]+\)/g) ?? []
    const after = woff2Only(css).match(/url\(fonts\/[^)]+\)/g) ?? []
    // Three files per font before, one after, and no other reference was touched.
    expect(before.length).toBeGreaterThan(40)
    expect(before.filter((url) => url.endsWith('.woff2)'))).toHaveLength(after.length)
    expect(after.every((url) => url.endsWith('.woff2)'))).toBe(true)
    expect(woff2Only(css)).not.toMatch(/\.woff\)|\.ttf\)|format\("woff"\)|format\("truetype"\)/)
    expect(woff2Only(css)).toContain('format("woff2")')
  })

  it('keeps the rest of every rule', () => {
    const rule =
      '@font-face{font-family:KaTeX_Main;src:url(fonts/A.woff2) format("woff2"),url(fonts/A.woff) format("woff"),url(fonts/A.ttf) format("truetype");font-weight:400}'
    expect(woff2Only(rule)).toBe(
      '@font-face{font-family:KaTeX_Main;src:url(fonts/A.woff2) format("woff2");font-weight:400}',
    )
  })

  it('acts on KaTeX\u2019s stylesheet only', () => {
    expect(isKatexStylesheet('D:/p/node_modules/katex/dist/katex.min.css')).toBe(true)
    expect(isKatexStylesheet('D:\\p\\node_modules\\katex\\dist\\katex.min.css?inline')).toBe(true)
    expect(isKatexStylesheet('D:/p/src/styles/fonts.css')).toBe(false)
    const plugin = katexWoff2Only()
    const transform = plugin.transform as (code: string, id: string) => unknown
    expect(transform.call({}, css, 'D:/p/src/other.css')).toBeNull()
  })
})
