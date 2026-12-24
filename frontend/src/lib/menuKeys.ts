import { untrack } from 'svelte'

const ITEMS = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'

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
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
    const all = items()
    if (!all.length) return
    const at = all.indexOf(document.activeElement as HTMLElement)
    let to: number
    if (e.key === 'ArrowDown') to = at < 0 ? 0 : (at + 1) % all.length
    else if (e.key === 'ArrowUp') to = at < 0 ? all.length - 1 : (at - 1 + all.length) % all.length
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = all.length - 1
    else return
    e.preventDefault()
    all[to].focus()
  }
  menu.addEventListener('keydown', keydown)
  return () => {
    watch.disconnect()
    menu.removeEventListener('keydown', keydown)
  }
}
