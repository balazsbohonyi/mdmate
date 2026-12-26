/**
 * Pure relative path math for Markdown links (POSIX `/` output, Windows drive-letter aware).
 * Shared by link autocomplete (#76), Shift+drag file linking (#76), and cross-folder paste (#80).
 */

interface ParsedPath {
  /** Normalized root prefix (`c:` on Windows, `/` on POSIX, `''` if relative). */
  readonly root: string
  readonly parts: readonly string[]
  readonly ignoreCase: boolean
}

function parsePath(raw: string): ParsedPath {
  const norm = raw.replaceAll('\\', '/')
  const winDrive = /^([A-Za-z]:)(\/.*|$)/.exec(norm)
  if (winDrive !== null) {
    const root = (winDrive[1] ?? '').toLowerCase()
    const rest = (winDrive[2] ?? '').split('/').filter((s) => s !== '' && s !== '.')
    return { root, parts: collapse(rest), ignoreCase: true }
  }
  if (norm.startsWith('/')) {
    const rest = norm.split('/').filter((s) => s !== '' && s !== '.')
    return { root: '/', parts: collapse(rest), ignoreCase: false }
  }
  const rest = norm.split('/').filter((s) => s !== '' && s !== '.')
  return { root: '', parts: collapse(rest), ignoreCase: false }
}

function collapse(segments: readonly string[]): string[] {
  const out: string[] = []
  for (const seg of segments) {
    if (seg === '..') {
      if (out.length > 0 && out.at(-1) !== '..') out.pop()
      else out.push('..')
    } else if (seg !== '' && seg !== '.') {
      out.push(seg)
    }
  }
  return out
}

/** The directory portion of a file path, as parsed segments. */
function dirOf(parsed: ParsedPath): ParsedPath {
  return {
    root: parsed.root,
    parts: parsed.parts.slice(0, -1),
    ignoreCase: parsed.ignoreCase,
  }
}

/**
 * Computes the POSIX relative link path from the folder holding `fromFile` to `toFile`.
 * Returns `null` when the two paths live on different drives/roots and cannot be related.
 */
export function relativeLinkPath(fromFile: string, toFile: string): string | null {
  const fromDir = dirOf(parsePath(fromFile))
  const to = parsePath(toFile)
  if (fromDir.root !== to.root) return null

  const fold = (s: string): string => (fromDir.ignoreCase ? s.toLowerCase() : s)
  let shared = 0
  while (
    shared < fromDir.parts.length &&
    shared < to.parts.length &&
    fold(fromDir.parts[shared] ?? '') === fold(to.parts[shared] ?? '')
  ) {
    shared += 1
  }
  const ups = fromDir.parts.length - shared
  const tail = to.parts.slice(shared)
  const parts = [...Array<string>(ups).fill('..'), ...tail]
  return parts.length === 0 ? (to.parts.at(-1) ?? '') : parts.join('/')
}

/**
 * Resolves a relative link path (e.g. `../docs/api.md`) from the folder holding `fromFile`.
 * Returns `null` if `href` is empty, absolute, or escapes past the root.
 */
export function resolveRelativePath(fromFile: string, relHref: string): string | null {
  const clean = relHref.trim().replace(/^<(.*)>$/, '$1')
  if (
    clean === '' ||
    clean.startsWith('/') ||
    clean.startsWith('\\') ||
    /^[a-z][a-z0-9+.-]*:/i.test(clean)
  ) {
    return null
  }
  const fromDir = dirOf(parsePath(fromFile))
  const next = [...fromDir.parts]
  for (const part of clean.replaceAll('\\', '/').split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (next.length === 0) return null
      next.pop()
    } else {
      next.push(part)
    }
  }
  if (next.length === 0) return null
  if (fromDir.root === '/') return `/${next.join('/')}`
  if (fromDir.root !== '') {
    const originalDrive = /^[A-Za-z]:/.exec(fromFile)?.[0] ?? fromDir.root.toUpperCase()
    const sep = fromFile.includes('\\') ? '\\' : '/'
    return `${originalDrive}${sep}${next.join(sep)}`
  }
  return next.join('/')
}

/** True when two file paths live in the same folder. */
export function sameFolder(pathA: string, pathB: string): boolean {
  const a = dirOf(parsePath(pathA))
  const b = dirOf(parsePath(pathB))
  if (a.root !== b.root || a.parts.length !== b.parts.length) return false
  const fold = (s: string): string => (a.ignoreCase ? s.toLowerCase() : s)
  return a.parts.every((part, i) => fold(part) === fold(b.parts[i] ?? ''))
}
