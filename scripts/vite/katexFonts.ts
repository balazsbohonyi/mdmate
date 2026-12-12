import type { Plugin } from 'vite'

/** The two older formats KaTeX's stylesheet lists after woff2 for every font. */
const OLDER_FORMATS = /,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g

/** Whether `id` is KaTeX's stylesheet (with or without a query such as `?inline`). */
export function isKatexStylesheet(id: string): boolean {
  return /[\\/]katex[\\/]dist[\\/]katex\.min\.css$/.test(id.split('?')[0] ?? id)
}

/** The stylesheet with only the woff2 file of each font left in its `src`. */
export function woff2Only(css: string): string {
  return css.replace(OLDER_FORMATS, '')
}

/**
 * KaTeX's stylesheet names three formats per font (woff2, woff and ttf), and Vite emits a file for
 * every `url()` it finds: about 1,050 KB of fonts, of which the web view fetches only the woff2 files
 * (254 KB). WebView2 reads woff2, and this app ships for nothing older, so the other two are cut from
 * the stylesheet before Vite sees them and about 800 KB leaves the installer (Phase 9.2, T4 and T10).
 */
export function katexWoff2Only(): Plugin {
  return {
    name: 'mdmate-katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!isKatexStylesheet(id)) return null
      return { code: woff2Only(code), map: null }
    },
  }
}
