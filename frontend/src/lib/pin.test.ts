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

  test('a scroll up is not undone, however close to the end it leaves the view; one down to there follows again', () => {
    const p = new Pin()
    p.scrolled(2000, 1000, 1000)
    p.wheel(-4)
    for (const top of [996, 990, 970]) {
      p.scrolled(2000, top, 1000)
      expect(p.pinned, `${top}`).toBe(false)
    }
    // The reply grows, then a taller block above moves the view down with the text: neither is the user.
    p.scrolled(2010, 970, 1000)
    p.scrolled(2030, 990, 1000)
    expect(p.pinned).toBe(false)
    p.scrolled(2030, 1000, 1000)
    expect(p.pinned).toBe(true)
  })

  test('the scroll that followed the end, told after the wheel turned up, is not the user scrolling down', () => {
    const p = new Pin()
    p.scrolled(2000, 1000, 1000)
    // The view went to 1100 with the reply; its event comes after the wheel's.
    p.rests(2100, 1100, 1000)
    p.wheel(-10)
    p.scrolled(2100, 1100, 1000)
    expect(p.pinned).toBe(false)
  })

  test('keys up and presses on the scrollbar unpin; other keys and presses in the content do not', () => {
    const p = new Pin()
    p.key('ArrowDown')
    p.key('a')
    p.key(' ')
    p.press(300, 800)
    expect(p.pinned).toBe(true)
    for (const k of ['PageUp', 'ArrowUp', 'Home']) {
      p.pinned = true
      p.key(k)
      expect(p.pinned, k).toBe(false)
    }
    p.pinned = true
    p.key(' ', true)
    expect(p.pinned).toBe(false)
    p.pinned = true
    p.press(805, 800)
    expect(p.pinned).toBe(false)
  })
})
