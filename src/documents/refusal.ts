/** True for the host's refusal to load a file: not text, or above the size cap. */
export function isRefusal(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('kind' in error)) return false
  return error.kind === 'binary-file' || error.kind === 'too-large'
}
