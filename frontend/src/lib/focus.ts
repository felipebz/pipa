// Where the keyboard focus goes: to the composer once a choice is made, and never
// left on the page itself when what had it goes away.
import { tick, untrack } from 'svelte'
import type { Attachment } from 'svelte/attachments'
import { openModal } from './layers'

const COMPOSER = 'textarea[data-composer]'
/** What keeps the focus while it is open: a menu, a popover, a request, a side panel. */
const HOLDER = '[role="menu"], [role="dialog"], [role="listbox"], aside'

export function focusComposer() {
  document.querySelector<HTMLTextAreaElement>(`${COMPOSER}:not(:disabled)`)?.focus()
}

/**
 * Attachment: the element takes the focus as it comes onto the page. Once: moving the focus
 * runs its handlers there and then, and what they read must not have it taken again.
 */
export const focusOnMount: Attachment<HTMLElement> = (el) => untrack(() => el.focus())

/** Attachment: a field takes the focus as it comes onto the page, its text selected. */
export const selectOnMount: Attachment<HTMLInputElement> = (el) =>
  untrack(() => {
    el.focus()
    el.select()
  })

/** The side question's field takes the focus, once its panel is on the page. */
export function focusSideQuestion() {
  void tick().then(() => document.querySelector<HTMLTextAreaElement>('textarea[data-btw]')?.focus())
}

/**
 * When what has the focus leaves the page, or is disabled, and nothing else takes
 * it, the focus goes to the menu, dialog or side panel it was in, while that is
 * open, else to the open modal, else to the composer. A composer disabled for a
 * while (omp restarting) takes it back. A click on what takes no focus leaves it there.
 */
export function guardFocus(win: Window) {
  const doc = win.document
  /** what has the focus, until the user moves it on */
  let held: Element | null = null
  /** the menu, dialog or side panel it is in */
  let holder: HTMLElement | null = null
  /** the composer was disabled with the focus on it */
  let shut = false

  doc.addEventListener(
    'focusin',
    (e) => {
      held = e.target as Element
      holder = held.parentElement?.closest<HTMLElement>(HOLDER) ?? null
      shut = false
    },
    true,
  )
  // Left while still there and enabled, the focus was moved, not lost. Read after the
  // event: an element being removed is still on the page while it says so.
  doc.addEventListener(
    'focusout',
    (e) => {
      const left = e.target as Element
      queueMicrotask(() => {
        if (left === held && left.isConnected && !left.matches(':disabled') && doc.activeElement !== left) held = null
      })
    },
    true,
  )
  // A click while the composer is shut: the user is elsewhere by the time it opens.
  doc.addEventListener(
    'pointerdown',
    () => {
      if (shut) held = null
    },
    true,
  )

  // Removal says nothing in every engine: the page is watched instead.
  new MutationObserver(() => {
    if (!held) return
    const disabled = held.isConnected && held.matches(':disabled')
    if (held.isConnected && !disabled && !shut) return
    const now = doc.activeElement
    if ((now && now !== doc.body && now !== held) || !doc.hasFocus()) {
      held = null
      return
    }
    if (disabled && held.matches(COMPOSER)) {
      shut = true
      return
    }
    held = null
    shut = false
    const modal = openModal() as HTMLElement | null
    const home = holder?.isConnected && (!modal || modal.contains(holder)) ? holder : modal
    if (home) home.focus()
    else focusComposer()
  }).observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] })
}
