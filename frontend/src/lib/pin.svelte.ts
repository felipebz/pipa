import type { Attachment } from 'svelte/attachments'
import { Place } from './place'

/** How close to the end the view must come to follow the conversation again. */
export const PIN_GAP = 48

/**
 * Whether a conversation view follows its end. Only the user stops it:
 * scrolling up with the wheel or the keys, or pressing the scrollbar; the
 * conversation growing never does. Coming back near the end follows again.
 */
export class Pin {
  pinned = $state(true)

  /** A scroll, by the user or by growth: back near the end pins again. */
  scrolled(scrollHeight: number, scrollTop: number, clientHeight: number) {
    if (scrollHeight - scrollTop - clientHeight < PIN_GAP) this.pinned = true
  }

  wheel(deltaY: number) {
    if (deltaY < 0) this.pinned = false
  }

  key(key: string) {
    if (key === 'PageUp' || key === 'ArrowUp' || key === 'Home') this.pinned = false
  }

  /** A press at offsetX of an element clientWidth wide: right of it is the scrollbar. */
  press(offsetX: number, clientWidth: number) {
    if (offsetX > clientWidth) this.pinned = false
  }
}

/**
 * Attachment: makes a scrolling element follow its end while pin is set: the user's
 * wheel, keys and scrollbar presses update pin, and any growth of the
 * element or of its content (its one child) scrolls back to the end. While
 * it is not, a change of width leaves the reader where they were (Place).
 */
export function follow(pin: Pin): Attachment<HTMLElement> {
  return (node) => {
    const place = new Place(node)
    // All of it in view, there is no end to go to.
    const fits = () => node.scrollHeight <= node.clientHeight
    const resized = () => {
      if (fits()) pin.pinned = true
      if (pin.pinned) node.scrollTop = node.scrollHeight
      place.resized(pin.pinned)
    }
    const ro = new ResizeObserver(resized)
    ro.observe(node)
    if (node.firstElementChild) ro.observe(node.firstElementChild)
    const scroll = () => {
      if (place.scrolled()) pin.scrolled(node.scrollHeight, node.scrollTop, node.clientHeight)
    }
    const wheel = (e: WheelEvent) => fits() || pin.wheel(e.deltaY)
    const key = (e: KeyboardEvent) => fits() || pin.key(e.key)
    const press = (e: PointerEvent) => pin.press(e.offsetX, node.clientWidth)
    node.addEventListener('scroll', scroll, { passive: true })
    node.addEventListener('wheel', wheel, { passive: true })
    node.addEventListener('keydown', key)
    node.addEventListener('pointerdown', press)
    return () => {
      ro.disconnect()
      node.removeEventListener('scroll', scroll)
      node.removeEventListener('wheel', wheel)
      node.removeEventListener('keydown', key)
      node.removeEventListener('pointerdown', press)
    }
  }
}
