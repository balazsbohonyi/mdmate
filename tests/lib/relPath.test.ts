import { describe, expect, it } from 'vitest'
import { relativeLinkPath, resolveRelativePath, sameFolder } from '@/lib/relPath'

describe('ISC-1751: relativeLinkPath and resolveRelativePath', () => {
  it('computes relative paths for sibling, nested, and parent folders on POSIX and Windows', () => {
    expect(relativeLinkPath('/ws/docs/guide.md', '/ws/docs/api.md')).toBe('api.md')
    expect(relativeLinkPath('/ws/docs/guide.md', '/ws/docs/sub/spec.md')).toBe('sub/spec.md')
    expect(relativeLinkPath('/ws/docs/sub/guide.md', '/ws/README.md')).toBe('../../README.md')
    expect(relativeLinkPath('C:\\Docs\\a\\guide.md', 'c:\\docs\\b\\notes.md')).toBe('../b/notes.md')
    expect(relativeLinkPath('C:\\Docs\\guide.md', 'D:\\Other\\notes.md')).toBeNull()
  })

  it('resolves relative Markdown hrefs back to full paths and rejects schemes/absolutes', () => {
    expect(resolveRelativePath('/ws/docs/guide.md', '../README.md')).toBe('/ws/README.md')
    expect(resolveRelativePath('C:\\ws\\docs\\guide.md', './sub/api.md')).toBe(
      'C:\\ws\\docs\\sub\\api.md',
    )
    expect(resolveRelativePath('/ws/docs/guide.md', 'https://example.com')).toBeNull()
    expect(resolveRelativePath('/ws/docs/guide.md', '/etc/passwd')).toBeNull()
  })

  it('detects whether two file paths live in the same folder', () => {
    expect(sameFolder('/ws/docs/a.md', '/ws/docs/b.md')).toBe(true)
    expect(sameFolder('/ws/docs/a.md', '/ws/other/b.md')).toBe(false)
    expect(sameFolder('C:\\Docs\\a.md', 'c:\\docs\\b.md')).toBe(true)
  })
})
