// The layers open over the page, the top one last: modal dialogs (settings, the
// profile picker, the tree, the image viewer…) and popovers (the model picker,
// the reasoning menu, the context menu…). Esc closes the top one only, and goes
// no further: not to a layer below, an agent's request, or the composer (where
// it would stop the reply). A closed layer gives the focus back to what opened it.

type Layer = { close: () => void; modal: boolean; el: Element; opener: Element | null }

const stack: Layer[] = []
/** The last focus outside every layer: what opened a layer that focused its own content first. */
let lastOutside: Element | null = null

/** Whether any layer is open: a request under it takes no keys. */
export function layerOpen() {
  return stack.length > 0
}

/** The open modal, if any: the app's shortcuts wait while one is open. */
export function openModal(): Element | null {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].modal) return stack[i].el
  return null
}

/** Registers el as the top layer until the returned remove() takes it off. */
export function pushLayer(el: Element, close: () => void, modal = false) {
  const at = document.activeElement
  const entry: Layer = { close, modal, el, opener: at && at !== document.body && !el.contains(at) ? at : lastOutside }
  stack.push(entry)
  return {
    entry,
    remove() {
      const i = stack.indexOf(entry)
      if (i < 0) return
      stack.splice(i, 1)
      const now = document.activeElement
      const lost = !now || now === document.body || el.contains(now)
      if (lost && entry.opener instanceof HTMLElement && entry.opener.isConnected) entry.opener.focus()
    },
  }
}

/** Svelte action: node is a layer while it is on the page; Esc calls close. */
export function layer(node: HTMLElement, opts: { close: () => void; modal?: boolean }) {
  const l = pushLayer(node, opts.close, opts.modal)
  return {
    update(o: { close: () => void }) {
      l.entry.close = o.close
    },
    destroy: l.remove,
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.isComposing || !stack.length) return
      e.preventDefault()
      e.stopPropagation()
      stack[stack.length - 1].close()
    },
    true,
  )
  window.addEventListener(
    'focusin',
    (e) => {
      const t = e.target as Element
      if (t !== document.body && !stack.some((l) => l.el.contains(t))) lastOutside = t
    },
    true,
  )
  // Past its last control the page has nowhere to send Tab: the focus would leave it, and in
  // WebKitGTK the keyboard with it until a click. It goes round the window instead.
  window.addEventListener('keydown', (e) => {
    if (!e.defaultPrevented && !e.isComposing) cycleFocus(e, document.body)
  })
}

/** What Tab stops at inside root, in the order of the page. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter(
    (el) => !el.matches(':disabled') && el.tabIndex >= 0 && !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true }),
  )
}

/**
 * Tab and Shift+Tab go round inside root: for a modal layer, so that nothing
 * behind it can take the focus, and for the window. Only the ends are taken
 * from the browser: Tab with no control further on goes to the first one,
 * Shift+Tab with none before goes to the last, and so does either from
 * outside root.
 */
export function cycleFocus(e: KeyboardEvent, root: HTMLElement) {
  // WebKitGTK names Shift+Tab by its key's place only: X11's ISO_Left_Tab is no key it knows.
  const tab = e.key === 'Tab' || (e.key === 'Unidentified' && e.code === 'Tab')
  if (!tab || e.ctrlKey || e.altKey || e.metaKey) return
  const all = tabStops(root)
  if (!all.length) return e.preventDefault()
  const at = document.activeElement
  const onward = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING
  if (at && root.contains(at) && all.some((el) => el !== at && at.compareDocumentPosition(el) & onward)) return
  e.preventDefault()
  all[e.shiftKey ? all.length - 1 : 0].focus()
}
