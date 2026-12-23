/**
 * Keeps the window on pipa. A link whose click no part of the app handled
 * (one in an `ask` form, which is the model's HTML) would load its page in
 * pipa's own window, in place of the app: an http or https one opens in the
 * browser instead, any other does nothing. A link to a place in the page
 * stays as it is. The middle button opens as the main one does; a click of
 * any other button (the right one, for the menu) opens nothing.
 */
export function guardNavigation(win: Window, open: (url: string) => void) {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || (e.type === 'auxclick' && e.button !== 1)) return
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null
    if (!a) return
    let url: URL
    try {
      url = new URL(a.getAttribute('href')!, win.location.href)
    } catch {
      e.preventDefault()
      return
    }
    const here = new URL(win.location.href)
    if (url.origin === here.origin && url.pathname === here.pathname && url.search === here.search && url.hash) return
    e.preventDefault()
    if (url.protocol === 'http:' || url.protocol === 'https:') open(url.href)
  }
  win.addEventListener('click', onClick)
  win.addEventListener('auxclick', onClick)
}
