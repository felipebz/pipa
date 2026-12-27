import type { Attachment } from 'svelte/attachments'
import { Place } from './place'

/** How close to the end the view must come to follow the conversation again. */
export const PIN_GAP = 48

/**
 * Whether a conversation view follows its end. Only the user stops it:
 * scrolling up with the wheel or the keys, or pressing the scrollbar; the
 * conversation growing never does. Scrolling down to near the end follows again.
 */
export class Pin {
  pinned = $state(true)
  /** all of the conversation is in view: there is no end to go to */
  fits = $state(false)

  /** where the view was: how far down, and how far from the end */
  private top = 0
  private left = 0

  /** The view is here, by nobody's scrolling. */
  rests(scrollHeight: number, scrollTop: number, clientHeight: number) {
    this.top = scrollTop
    this.left = scrollHeight - scrollTop - clientHeight
  }

  /**
   * A scroll, by the user or by growth: down to near the end pins again. One
   * up, however close to the end, does not; nor does what grows above the
   * view, which moves it down and leaves it as far from the end.
   */
  scrolled(scrollHeight: number, scrollTop: number, clientHeight: number) {
    const { top, left } = this
    this.rests(scrollHeight, scrollTop, clientHeight)
    if (scrollTop > top && this.left < PIN_GAP && (this.left < left || this.left < 1)) this.pinned = true
  }

  wheel(deltaY: number) {
    if (deltaY < 0) this.pinned = false
  }

  key(key: string, shift = false) {
    if (key === 'PageUp' || key === 'ArrowUp' || key === 'Home' || (key === ' ' && shift)) this.pinned = false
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
    const fits = () => node.scrollHeight <= node.clientHeight
    const resized = () => {
      pin.fits = fits()
      if (pin.fits) pin.pinned = true
      if (pin.pinned) node.scrollTop = node.scrollHeight
      place.resized(pin.pinned)
    }
    const ro = new ResizeObserver(resized)
    ro.observe(node)
    if (node.firstElementChild) ro.observe(node.firstElementChild)
    const scroll = () => {
      if (place.scrolled()) pin.scrolled(node.scrollHeight, node.scrollTop, node.clientHeight)
      else rests()
    }
    const rests = () => pin.rests(node.scrollHeight, node.scrollTop, node.clientHeight)
    // Let go of the end, the view is where it is: the event of a scroll that followed the end may still be to come, and is not the user's.
    const gesture = (tell: () => void) => {
      const was = pin.pinned
      tell()
      if (was && !pin.pinned) rests()
    }
    const wheel = (e: WheelEvent) => fits() || gesture(() => pin.wheel(e.deltaY))
    const key = (e: KeyboardEvent) => fits() || gesture(() => pin.key(e.key, e.shiftKey))
    const press = (e: PointerEvent) => gesture(() => pin.press(e.offsetX, node.clientWidth))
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
