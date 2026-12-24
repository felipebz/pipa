import { untrack } from 'svelte'
import type { Attachment } from 'svelte/attachments'

/**
 * Attachment: tells when a row's content no longer fits it, for its buttons to
 * show icons instead of labels; and when the room the labels needed is back.
 * The row checks again when it resizes or its content changes (a count,
 * another language); while tight, only a resize can bring the labels back,
 * so the switch does not flip back and forth on its own changes.
 */
export function fit(onChange: (tight: boolean) => void): Attachment<HTMLElement> {
  return (node) => {
    let tight = false
    /** the width the row needed with its labels */
    let need = 0
    const check = () => {
      if (!tight) {
        if (node.scrollWidth > node.clientWidth + 1) {
          need = node.scrollWidth
          tight = true
          onChange(true)
        }
      } else if (node.clientWidth >= need) {
        tight = false
        onChange(false)
      }
    }
    const resized = new ResizeObserver(check)
    resized.observe(node)
    const changed = new MutationObserver(() => !tight && check())
    changed.observe(node, { subtree: true, childList: true, characterData: true })
    untrack(check)
    return () => {
      resized.disconnect()
      changed.disconnect()
    }
  }
}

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
