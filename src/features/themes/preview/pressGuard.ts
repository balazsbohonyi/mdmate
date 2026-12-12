/**
 * Keeps every press away from what the preview draws. The preview's editor is a miniature: its three
 * ranges are the sample (ISC-521) and nothing in it may change (ISC-520). The editor's own guard sits on
 * its content element, but a table, a picture, the front matter, a formula and a diagram each listen
 * for the press on an element of their own below that, which runs first and moves the selection. A
 * listener on the container in the capture phase runs before all of them, so none is reached.
 *
 * Returns what takes the guard off again.
 */
export function keepPressesOut(container: HTMLElement): () => void {
  const stop = (event: Event): void => {
    event.preventDefault()
    event.stopPropagation()
  }
  container.addEventListener('mousedown', stop, true)
  return () => {
    container.removeEventListener('mousedown', stop, true)
  }
}
