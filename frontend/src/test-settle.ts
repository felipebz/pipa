// What the layout tests wait for between one action and what it shows.
import { flushSync, tick } from 'svelte'
import { vi } from 'vitest'

/**
 * Waits until the page has nothing changing or scrolling for some frames in a
 * row, up to a second. What a timer brings later is waited for with `until`.
 */
export async function settle(quiet = 3) {
  let changed = false
  const change = () => (changed = true)
  const seen = new MutationObserver(change)
  seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  document.addEventListener('scroll', change, true)
  for (let still = 0, frames = 0; still < quiet && frames < 60; frames++) {
    changed = false
    await tick()
    await new Promise((r) => requestAnimationFrame(r))
    still = changed || seen.takeRecords().length ? 0 : still + 1
  }
  seen.disconnect()
  document.removeEventListener('scroll', change, true)
  flushSync()
}

/** Waits until `check` stops throwing, and for the page to settle then. */
export async function until(check: () => unknown) {
  await vi.waitFor(check, { interval: 16, timeout: 5000 })
  await settle()
}
