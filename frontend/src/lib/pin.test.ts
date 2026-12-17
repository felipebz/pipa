import { describe, expect, test } from 'vitest'
import { Pin, PIN_GAP } from './pin.svelte'

describe('following the end of a conversation', () => {
  test('growth never unpins; the user scrolling up does, and coming back near the end pins again', () => {
    const p = new Pin()
    // The conversation grows by 500px: the scroll that follows comes from the view, not the user.
    p.scrolled(2500, 1500, 1000)
    expect(p.pinned).toBe(true)
    p.wheel(40) // down
    expect(p.pinned).toBe(true)
    p.wheel(-40)
    expect(p.pinned).toBe(false)
    // Growth while unpinned leaves the view where the user put it.
    p.scrolled(3000, 1200, 1000)
    expect(p.pinned).toBe(false)
    p.scrolled(3000, 3000 - 1000 - (PIN_GAP - 1), 1000)
    expect(p.pinned).toBe(true)
  })

  test('keys up and presses on the scrollbar unpin; other keys and presses in the content do not', () => {
    const p = new Pin()
    p.key('ArrowDown')
    p.key('a')
    p.press(300, 800)
    expect(p.pinned).toBe(true)
    for (const k of ['PageUp', 'ArrowUp', 'Home']) {
      p.pinned = true
      p.key(k)
      expect(p.pinned, k).toBe(false)
    }
    p.pinned = true
    p.press(805, 800)
    expect(p.pinned).toBe(false)
  })
})
