import type { SplitBranch, SplitId } from './splitTree'

/**
 * How much room a pane keeps while another is maximized: the least that still reads. Beside a pane
 * in a row that is a 150 px column; under or over a pane in a column it is the tab strip alone.
 */
export const ROW_FLOOR_PX = 150
/** The height of a tab strip when none is on screen to measure (`--spacing-tabstrip`, 2.5rem). */
const STRIP_FALLBACK_PX = 40

/** What a floor is when the split has no box to measure, as in a test page with no layout. */
const ROW_FLOOR_FALLBACK = 12
const COLUMN_FLOOR_FALLBACK = 6

const elements = new Map<SplitId, HTMLElement>()

/** A drawn split says where it is, so a maximize can turn pixels into percentages. Returns the undo. */
export function registerSplit(id: SplitId, element: HTMLElement): () => void {
  elements.set(id, element)
  return () => {
    if (elements.get(id) === element) elements.delete(id)
  }
}

/** The height of a tab strip as drawn, which a pane collapsed in a column shows and nothing else. */
function stripHeight(): number {
  const strip = document.querySelector<HTMLElement>('[data-tab-strip]')
  const height = strip?.getBoundingClientRect().height ?? 0
  return height > 0 ? height : STRIP_FALLBACK_PX
}

/**
 * The share, in percent of the split, that each pane next to a maximized one keeps: the floor in
 * pixels over the split's size along its direction. Without a measured box it is a fixed share.
 */
export function splitFloor(split: SplitBranch): number {
  const box = elements.get(split.id)?.getBoundingClientRect()
  const along = split.direction === 'row' ? box?.width : box?.height
  const fallback = split.direction === 'row' ? ROW_FLOOR_FALLBACK : COLUMN_FLOOR_FALLBACK
  if (along === undefined || !(along > 0)) return fallback
  const floor = split.direction === 'row' ? ROW_FLOOR_PX : stripHeight()
  return (floor / along) * 100
}
