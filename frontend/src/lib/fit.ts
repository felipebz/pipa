import { untrack } from 'svelte'
import type { Attachment } from 'svelte/attachments'

/**
 * Attachment: gives a row room one thing at a time: while its content does not fit,
 * set(n) asks it to take one more thing out, up to max(); once the row has
 * the width it needed with one thing fewer out, that thing returns. A thing
 * that comes back into a row it no longer fits goes out again, with the
 * width it needed this time, so the row settles instead of flipping.
 */
export function shed(opts: { max: () => number; set: (n: number) => void; excess?: () => number }): Attachment<HTMLElement> {
  return (node) => {
    let n = 0
    /** needs[i]: the width the row needed with i things out */
    const needs: number[] = []
    /** how much wider the row would have to be for all it shows to fit */
    const excess = () => opts.excess?.() ?? node.scrollWidth - node.clientWidth
    const check = () => {
      if (n > opts.max()) {
        n = opts.max()
        opts.set(n)
      }
      const more = excess()
      if (more > 1) {
        if (n < opts.max()) {
          needs[n] = node.clientWidth + more
          opts.set(++n)
        }
        return
      }
      if (n > 0 && node.clientWidth >= needs[n - 1]) opts.set(--n)
    }
    const resized = new ResizeObserver(check)
    resized.observe(node)
    const changed = new MutationObserver(check)
    changed.observe(node, { subtree: true, childList: true, characterData: true })
    // What max() reads must not start it over: the things out would be forgotten.
    untrack(check)
    return () => {
      resized.disconnect()
      changed.disconnect()
    }
  }
}
