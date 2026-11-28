/**
 * The size cutoff: a file above this many bytes opens as plain source, with no Markdown parser, no
 * highlighting and no live preview. The parser is what makes typing slow at size, and plain text
 * stays well under the 16 ms budget at this size. "10 MB" is 10 MiB, the unit the fixtures use. It
 * is fixed, with no setting (owner, 2026-11-28); the speed gates are measured on at most 3 MiB.
 */
export const LARGE_FILE_BYTES = 10 * 1024 * 1024

/** True when a file of this many bytes opens as plain source. A file of exactly the cutoff does not. */
export function isLargeFile(bytes: number): boolean {
  return bytes > LARGE_FILE_BYTES
}

/** What the pane says about a document that opened as plain source. */
export function largeFileNotice(): string {
  return 'Plain text: files above 10 MB open without live preview or highlighting, so typing stays fast.'
}
