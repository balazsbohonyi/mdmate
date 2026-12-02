/**
 * The small pictures the preview minimap paints. One is made once for each address and width and
 * kept, off the keystroke that first asked for it, as making one holds the page for a few ms.
 *
 * A picture from disk is loaded here when the minimap comes to it. A web picture is never asked
 * for: it is made from the one the editor has loaded, and until then there is none.
 */
import {
  freshImageSrc,
  loadedPicture,
  onPictureLoaded,
  rememberImageSize,
} from './livePreview/blocks/image'

export interface Thumbnail {
  readonly image: ImageBitmap
  /** The size of the picture it was made from. */
  readonly width: number
  readonly height: number
}

/** More than a long document shows, small enough to keep. */
const LIMIT = 200

/** The longest a thumbnail waits for the page to be idle, in ms. */
const IDLE_MS = 300

/** By width and address: the thumbnail, null while it is made, or 'failed'. */
const held = new Map<string, Thumbnail | 'failed' | null>()
const watchers = new Set<(learned: boolean) => void>()
/** The sizes of pictures loaded here that the editor has not been given yet, by address. */
const learned = new Map<string, { width: number; height: number }>()

/**
 * Gives the editor the sizes learned so far. For the moment its heights are told too: a picture
 * drawn knowing its size, in a place guessed without it, moves the text.
 */
export function handOverSizes(): void {
  for (const [src, { width, height }] of learned) rememberImageSize(src, width, height)
  learned.clear()
}

/**
 * Calls `run` whenever a thumbnail may now be had that could not before; `learned` says the size of
 * a picture the editor has not loaded came with it. Returns what stops it.
 */
export function onThumbnail(run: (learned: boolean) => void): () => void {
  watchers.add(run)
  const stop = onPictureLoaded(() => {
    run(false)
  })
  return () => {
    watchers.delete(run)
    stop()
  }
}

function keep(key: string, value: Thumbnail | 'failed' | null): void {
  held.set(key, value)
  if (held.size <= LIMIT) return
  const oldest = held.entries().next().value
  if (oldest === undefined) return
  held.delete(oldest[0])
  if (oldest[1] !== null && oldest[1] !== 'failed') oldest[1].image.close()
}

const whenIdle = (run: () => void): void => {
  const idle = (window as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback
  if (idle === undefined) setTimeout(run, 0)
  else idle.call(window, run, { timeout: IDLE_MS })
}

/** `unseen` is the address of a picture loaded here, whose size the editor is to have. */
async function make(
  key: string,
  source: HTMLImageElement,
  width: number,
  unseen: string | null,
): Promise<void> {
  await new Promise<void>(whenIdle)
  const { naturalWidth, naturalHeight } = source
  if (naturalWidth <= 0 || naturalHeight <= 0) throw new Error('a picture with no size')
  const image = await createImageBitmap(source, {
    resizeWidth: Math.max(1, Math.min(naturalWidth, width)),
    resizeQuality: 'medium',
  })
  keep(key, { image, width: naturalWidth, height: naturalHeight })
  // Under the address the editor's widgets have, without the number a file's address gets.
  if (unseen !== null) learned.set(unseen, { width: naturalWidth, height: naturalHeight })
  for (const run of [...watchers]) run(unseen !== null)
}

/**
 * The thumbnail of the picture the editor shows from `src`, `width` pixels wide at most, or null
 * while there is none. `local` says it is a file on disk, which may be loaded for this.
 */
export function thumbnailOf(src: string, local: boolean, width: number): Thumbnail | null {
  const address = freshImageSrc(src)
  const key = `${String(width)} ${address}`
  const found = held.get(key)
  if (found !== undefined) return found === 'failed' ? null : found
  const loaded = loadedPicture(address)
  if (loaded === undefined && !local) return null
  keep(key, null)
  const source = loaded ?? new Image()
  let ready: Promise<void> = Promise.resolve()
  if (loaded === undefined) {
    source.referrerPolicy = 'no-referrer'
    source.src = address
    ready = source.decode()
  }
  void ready
    .then(() => make(key, source, width, loaded === undefined ? src : null))
    .catch(() => {
      keep(key, 'failed')
    })
  return null
}

/** For tests. */
export function resetThumbnails(): void {
  held.clear()
  watchers.clear()
  learned.clear()
}
