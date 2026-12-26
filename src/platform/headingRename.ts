/**
 * Types and runtime parsers for Rust heading rename refactoring (`plan_heading_rename` and
 * `apply_heading_rename`, issue #78).
 */
import type { ReferenceProblem } from './references'

export interface HeadingRenamePlan {
  readonly oldSlug: string
  readonly sameFileLinks: number
  readonly otherFileLinks: number
  readonly otherFiles: number
}

export interface Utf16Edit {
  readonly from: number
  readonly to: number
  readonly insert: string
}

export interface OpenHeadingEdit {
  readonly id: number
  readonly edits: readonly Utf16Edit[]
}

export interface HeadingRenameReport {
  readonly openEdits: readonly OpenHeadingEdit[]
  readonly filesWritten: number
  readonly linksUpdated: number
  readonly failed: readonly ReferenceProblem[]
}

function record(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null) throw new Error('expected object')
  return raw as Record<string, unknown>
}

function num(obj: Record<string, unknown>, field: string): number {
  const val = obj[field]
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 0)
    throw new Error(`${field} is not a count`)
  return val
}

function str(obj: Record<string, unknown>, field: string): string {
  const val = obj[field]
  if (typeof val !== 'string') throw new Error(`${field} is not a string`)
  return val
}

export function parseHeadingRenamePlan(raw: unknown): HeadingRenamePlan {
  const obj = record(raw)
  return {
    oldSlug: str(obj, 'oldSlug'),
    sameFileLinks: num(obj, 'sameFileLinks'),
    otherFileLinks: num(obj, 'otherFileLinks'),
    otherFiles: num(obj, 'otherFiles'),
  }
}

function parseUtf16Edit(raw: unknown): Utf16Edit {
  const obj = record(raw)
  return {
    from: num(obj, 'from'),
    to: num(obj, 'to'),
    insert: str(obj, 'insert'),
  }
}

function parseOpenHeadingEdit(raw: unknown): OpenHeadingEdit {
  const obj = record(raw)
  if (!Array.isArray(obj.edits)) throw new Error('edits is not an array')
  return {
    id: num(obj, 'id'),
    edits: obj.edits.map(parseUtf16Edit),
  }
}

export function parseHeadingRenameReport(raw: unknown): HeadingRenameReport {
  const obj = record(raw)
  if (!Array.isArray(obj.openEdits)) throw new Error('openEdits is not an array')
  if (!Array.isArray(obj.failed)) throw new Error('failed is not an array')
  return {
    openEdits: obj.openEdits.map(parseOpenHeadingEdit),
    filesWritten: num(obj, 'filesWritten'),
    linksUpdated: num(obj, 'linksUpdated'),
    failed: obj.failed.map((item) => {
      const p = record(item)
      return { path: str(p, 'path'), reason: str(p, 'reason') }
    }),
  }
}
