import { untrack } from 'svelte'

const ITEMS = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'

/**
 * Where an arrow, Home or End takes the focus among all, or null for another
 * key: from the one that has it, or that from is. Past the ends it goes round,
 * or stays when round is false.
 */
export function arrowTarget(e: KeyboardEvent, all: HTMLElement[], round = true, from = document.activeElement): HTMLElement | null {
  const to = arrowPlace(e, all.length, all.indexOf(from as HTMLElement), round)
  return to === null ? null : all[to]
}

/** arrowTarget by places, 0 to count - 1, from at: for a list that is not all on the page. */
export function arrowPlace(e: KeyboardEvent, count: number, at: number, round = true): number | null {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !count) return null
  const last = count - 1
  if (e.key === 'ArrowDown') return at < last ? at + 1 : round ? 0 : last
  if (e.key === 'ArrowUp') return at > 0 ? at - 1 : round || at < 0 ? last : 0
  if (e.key === 'Home') return 0
  if (e.key === 'End') return last
  return null
}

/**
 * Attachment: the keys of a role="menu": the arrows move the focus between its items, round
 * the ends, Home and End go to the first and last. The items take the focus
 * one at a time (tabindex -1: they are reached by the arrows), and the menu
 * itself takes it as it opens, for the first arrow to start from. Esc and
 * the click outside are the layer's.
 */
export function menuKeys(menu: HTMLElement) {
  const items = () => [...menu.querySelectorAll<HTMLElement>(ITEMS)].filter((el) => !el.hasAttribute('disabled') && !el.closest('[inert], [hidden]'))
  // Items come and go while it is open (a hidden action, a row asking to confirm).
  const rove = () => menu.querySelectorAll<HTMLElement>(ITEMS).forEach((el) => (el.tabIndex = -1))
  rove()
  const watch = new MutationObserver(rove)
  watch.observe(menu, { childList: true, subtree: true })
  untrack(() => menu.focus())

  function keydown(e: KeyboardEvent) {
    const to = arrowTarget(e, items())
    if (!to) return
    e.preventDefault()
    to.focus()
  }
  menu.addEventListener('keydown', keydown)
  return () => {
    watch.disconnect()
    menu.removeEventListener('keydown', keydown)
  }
}
