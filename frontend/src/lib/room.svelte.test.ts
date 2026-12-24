// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { flushSync } from 'svelte'
import { Room, type Border } from './room.svelte'
import { SIZES } from './widths'
import type { SidePanel } from './tab.svelte'

let cleanup = () => {}
beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

/** A room in a window `width` wide, with a tab whose panel the room opens; its effects run as in the app. */
function room(width: number) {
  cleanup()
  const tab = $state<{ side: SidePanel | null; diff: boolean }>({ side: null, diff: false })
  let r!: Room
  cleanup = $effect.root(() => {
    r = new Room({ side: () => tab.side, diff: () => tab.side === 'changes' && tab.diff, active: () => tab, screen: () => null })
  })
  flushSync()
  const at = (w: number) => {
    r.width = w
    flushSync()
  }
  at(width)
  return {
    r,
    tab,
    at,
    open(p: SidePanel, diff = false) {
      tab.diff = diff
      r.openPanel(p)
      flushSync()
    },
    diff(open: boolean) {
      tab.diff = open
      flushSync()
    },
    drag(b: Border, to: number) {
      r.grab(b)
      flushSync()
      r.drag(to)
      flushSync()
      r.drop()
      flushSync()
    },
    /** what is left for the conversation beside what is not over it */
    center: () => r.width - (r.sidebarInline ? r.sidebarW : 0) - (r.panelInline ? r.panelW : 0),
  }
}

describe('with nothing dragged', () => {
  test('a panel that fits beside the sidebar opens inline; short of room the sidebar steps aside; shorter still, the panel goes over', () => {
    // 256 sidebar + 280 subagents + 520 for the conversation.
    const wide = room(1200)
    wide.open('subagents')
    expect([wide.tab.side, wide.r.panelInline, wide.r.sidebarInline, wide.r.panelOverlay]).toEqual(['subagents', true, true, false])

    const mid = room(900)
    mid.open('subagents')
    expect([mid.r.panelInline, mid.r.sidebarYield, mid.r.sidebarShown, mid.r.panelOverlay]).toEqual([true, true, false, false])

    // 700 − 280 leaves less than 520 even without the sidebar: the panel goes over the conversation.
    const narrow = room(700)
    narrow.open('subagents')
    expect([narrow.r.panelInline, narrow.r.panelOverlay, narrow.r.panelShown, narrow.r.sidebarYield]).toEqual([false, true, true, false])
  })

  test('in a narrow window the sidebar toggles over the conversation, then away', () => {
    const { r } = room(600)
    // 600 − 256 leaves less than 520: the open sidebar is not inline.
    expect(r.sidebarShown).toBe(false)
    r.toggleSidebar()
    flushSync()
    expect([r.sidebarShown, r.sidebarOverlay, r.sidebarInline]).toEqual([true, true, false])
    r.toggleSidebar()
    flushSync()
    expect([r.sidebarShown, r.sidebarOpen]).toEqual([false, false])
  })

  test('a diff that opens past the room makes room as a panel just opened: the sidebar steps aside, whatever its width, and nothing shrinks', () => {
    for (const sidebar of [256, 330]) {
      const c = room(1400)
      c.drag('sidebar', sidebar)
      c.open('changes')
      expect([c.r.panelInline, c.r.sidebarInline]).toEqual([true, true])
      c.diff(true)
      expect([c.r.panelInline, c.r.sidebarYield, c.r.sidebarShown]).toEqual([true, true, false])
      expect([c.r.listW, c.r.diffW]).toEqual([0.18 * 1400, expect.closeTo(0.34 * 1400)])
      c.diff(false)
      expect([c.r.sidebarInline, c.r.sidebarW]).toEqual([true, sidebar])
    }
  })
})

describe('a border dragged', () => {
  test.each([
    ['sidebar', null, 1400, 1400 - 520],
    ['panel', 'subagents', 1300, 1300 - 520 - 256],
    ['panel', 'btw', 1300, 1300 - 520 - 256],
    ['panel', 'usage', 1300, 1300 - 520 - 256],
    ['panel', 'changes', 1250, 1250 - 520 - 256 - 1],
  ] as const)('%s of %s: stops at its least and where the conversation has 520 px, and hides nothing', (border, side, width, room520) => {
    const c = room(width)
    if (side) c.open(side)
    const part = side ?? 'sidebar'
    const shown = [c.r.sidebarInline, c.r.panelInline]
    c.drag(border, 5000)
    const most = Math.min(SIZES[part].max, room520)
    expect(c.r.limits(border)).toEqual({ now: most, min: SIZES[part].min, max: most })
    expect(c.center()).toBeGreaterThanOrEqual(520)
    expect([c.r.sidebarInline, c.r.panelInline]).toEqual(shown)
    c.drag(border, 0)
    expect(c.r.limits(border).now).toBe(SIZES[part].min)
    expect([c.r.sidebarInline, c.r.panelInline]).toEqual(shown)
  })

  test('the outer border of the changes panel sets the diff while one is open, else the list', () => {
    const c = room(1900)
    c.open('changes')
    c.drag('panel', 350)
    expect(c.r.listW).toBe(350)
    c.diff(true)
    const list = c.r.listW
    c.drag('panel', 500)
    expect([c.r.listW, c.r.diffW]).toEqual([list, 500])
  })

  test('the border between the list and the diff trades one for the other, within the limits of both', () => {
    const c = room(1900)
    c.open('changes', true)
    const panel = c.r.panelW
    c.drag('list', 260)
    expect([c.r.listW, c.r.panelW]).toEqual([260, expect.closeTo(panel)])
    c.drag('list', 5000)
    expect([c.r.listW, c.r.panelW]).toEqual([SIZES.changes.max, expect.closeTo(panel)])
    c.drag('panel', 0)
    expect(c.r.diffW).toBe(SIZES.diff.min)
    // The diff is at its least: the list cannot grow.
    expect(c.r.limits('list').max).toBeCloseTo(c.r.listW)
  })

  test('over the conversation it goes up to the window, and stays over it once dropped', () => {
    const c = room(720)
    c.open('btw')
    expect(c.r.panelOverlay).toBe(true)
    c.drag('panel', 5000)
    expect([c.r.panelW, c.r.panelInline, c.r.panelShown]).toEqual([720, false, true])
    c.drag('panel', 400)
    expect([c.r.panelW, c.r.panelInline, c.r.panelShown]).toEqual([400, false, true])
    // Its width in a window with room for it: beside the conversation again.
    c.at(1300)
    expect([c.r.panelW, c.r.panelInline]).toEqual([400, true])
  })

  test('the sidebar over the conversation, dragged and then dismissed, does not squeeze in beside it', () => {
    const c = room(740)
    c.r.toggleSidebar()
    flushSync()
    c.drag('sidebar', 340)
    expect([c.r.sidebarW, c.r.sidebarInline, c.r.sidebarShown]).toEqual([340, false, true])
    c.r.closeSidebar()
    flushSync()
    expect(c.r.sidebarShown).toBe(false)
    c.at(340 + 520)
    expect([c.r.sidebarInline, c.r.sidebarW]).toEqual([true, 340])
  })

  test('a panel hidden for want of room does not come back to squeeze the sidebar just widened', () => {
    const c = room(1400)
    c.open('subagents')
    c.drag('panel', 300)
    c.at(1000)
    expect([c.r.sidebarInline, c.r.panelShown]).toEqual([true, false])
    c.drag('sidebar', 460)
    expect([c.r.sidebarW, c.r.panelShown]).toEqual([460, false])
    c.at(1280)
    expect([c.r.sidebarW, c.r.panelInline]).toEqual([460, true])
  })

  test('a sidebar that stepped aside comes back only once the border is released', () => {
    const c = room(1400)
    c.open('changes', true)
    expect(c.r.sidebarShown).toBe(false)
    c.r.grab('panel')
    c.r.drag(330)
    flushSync()
    expect(c.r.sidebarShown).toBe(false)
    c.r.drop()
    flushSync()
    expect([c.r.sidebarInline, c.r.diffW]).toEqual([true, 330])
  })

  test('cancelled, or its panel closed or changed meanwhile, the width before is back and nothing is kept', () => {
    const c = room(1400)
    c.open('btw')
    c.drag('panel', 400)
    for (const end of [() => c.r.cancel(), () => (c.tab.side = null), () => (c.tab.side = 'usage')]) {
      c.open('btw')
      c.r.grab('panel')
      c.r.drag(500)
      flushSync()
      expect(c.r.panelW).toBe(500)
      end()
      flushSync()
      expect(c.r.dragging).toBeNull()
      c.r.drag(600)
      c.r.drop()
      c.open('btw')
      expect(c.r.panelW).toBe(400)
      expect(localStorage.getItem('pipa.width.btw')).toBe('400')
    }
  })
})

describe('the window', () => {
  test('short of room the panel shrinks to its least and hides, then the sidebar; growing, each is back as chosen', () => {
    const c = room(1800)
    c.open('btw')
    c.drag('sidebar', 400)
    c.drag('panel', 600)
    const saw = (w: number) => {
      c.at(w)
      expect(c.center()).toBeGreaterThanOrEqual(520)
      return [c.r.sidebarInline && c.r.sidebarW, c.r.panelInline && c.r.panelW]
    }
    const { min } = SIZES.btw
    const steps = [
      [1520, [400, 600]],
      [1300, [400, 380]],
      [520 + 400 + min, [400, min]],
      [520 + 399 + min, [400, false]],
      [900, [380, false]],
      [720, [200, false]],
      [719, [false, false]],
    ] as const
    for (const [w, want] of [...steps, ...[...steps].reverse()]) expect(saw(w), `at ${w}`).toEqual(want)
    expect([localStorage.getItem('pipa.width.sidebar'), localStorage.getItem('pipa.width.btw')]).toEqual(['400', '600'])
  })

  test('the diff shrinks before the list', () => {
    const c = room(1900)
    c.open('changes', true)
    c.drag('panel', 700)
    c.drag('list', 310)
    const { changes, diff } = SIZES
    const both = c.r.listW + c.r.diffW
    c.at(256 + 520 + 1 + 310 + 400)
    expect([c.r.listW, c.r.diffW]).toEqual([310, 400])
    c.at(256 + 520 + 1 + 250 + diff.min)
    expect([c.r.listW, c.r.diffW]).toEqual([250, diff.min])
    c.at(256 + 520 + 1 + changes.min + diff.min)
    expect([c.r.listW, c.r.diffW]).toEqual([changes.min, diff.min])
    c.at(1900)
    expect([c.r.listW, c.r.listW + c.r.diffW]).toEqual([310, both])
  })

  test('a width cut short is kept as chosen: grabbed and pushed against its limit, or put down where it was', () => {
    const c = room(1800)
    c.open('btw')
    c.drag('panel', 700)
    c.at(1300)
    expect(c.r.panelW).toBe(1300 - 520 - 256)
    c.drag('panel', 900)
    c.r.move('panel', 5000)
    c.at(1800)
    expect(c.r.panelW).toBe(700)
    // Moved for real, the new one is what was chosen.
    c.at(1300)
    c.drag('panel', 400)
    c.at(1800)
    expect(c.r.panelW).toBe(400)
  })
})

describe('the width kept', () => {
  test('each has its own, for every tab and the next run; back to the usual one, it is forgotten', () => {
    const c = room(1900)
    c.drag('sidebar', 300)
    for (const [p, w] of [['subagents', 410], ['btw', 420], ['usage', 430], ['changes', 440]] as const) {
      c.open(p)
      c.drag('panel', w)
    }
    const next = room(1900)
    expect(next.r.sidebarW).toBe(300)
    for (const [p, w] of [['subagents', 410], ['btw', 420], ['usage', 430], ['changes', 441]] as const) {
      next.open(p)
      expect(next.r.panelW, p).toBe(w)
    }
    next.open('btw')
    next.r.reset('panel')
    next.r.reset('sidebar')
    expect([next.r.panelW, next.r.sidebarW]).toEqual([420, 256])
    expect([localStorage.getItem('pipa.width.btw'), localStorage.getItem('pipa.width.sidebar'), localStorage.getItem('pipa.width.usage')]).toEqual([null, null, '430'])
  })

  test('it is written when the border is released, not while it moves', () => {
    const c = room(1400)
    c.r.grab('sidebar')
    c.r.drag(300)
    flushSync()
    expect([c.r.sidebarW, localStorage.getItem('pipa.width.sidebar')]).toEqual([300, null])
    c.r.drop()
    expect(localStorage.getItem('pipa.width.sidebar')).toBe('300')
  })

  test.each([
    ['', 256],
    ['wide', 256],
    ['NaN', 256],
    ['Infinity', 256],
    ['-40', SIZES.sidebar.min],
    ['3', SIZES.sidebar.min],
    ['99999', SIZES.sidebar.max],
    ['312.5', 312.5],
  ])('kept as "%s", it reads as %i', (kept, width) => {
    localStorage.setItem('pipa.width.sidebar', kept)
    expect(room(1900).r.sidebarW).toBe(width)
  })
})

describe('back to the usual width', () => {
  test('the list gives back to the diff what it took: the panel stays as wide', () => {
    const c = room(1900)
    c.open('changes', true)
    const [list, diff, panel] = [c.r.listW, c.r.diffW, c.r.panelW]
    c.drag('list', 420)
    c.r.reset('list')
    expect([c.r.listW, c.r.diffW, c.r.panelW]).toEqual([list, expect.closeTo(diff), expect.closeTo(panel)])
  })

  test('it behaves as if never dragged: it hides rather than shrink', () => {
    const c = room(1400)
    c.drag('sidebar', 330)
    c.open('changes', true)
    c.drag('panel', 400)
    c.r.reset('panel')
    c.tab.side = null
    flushSync()
    c.r.reset('sidebar')
    c.at(740)
    expect([c.r.sidebarShown, c.r.sidebarW]).toEqual([false, 256])
  })

  test('with no room for it, as far as it goes: nothing hides', () => {
    const c = room(1020)
    c.drag('sidebar', 200)
    c.open('btw')
    c.drag('panel', 290)
    expect([c.r.sidebarInline, c.r.panelInline]).toEqual([true, true])
    c.r.reset('sidebar')
    flushSync()
    expect([c.r.sidebarInline, c.r.panelInline, c.r.sidebarW]).toEqual([true, true, 1020 - 520 - SIZES.btw.min])
    c.r.reset('panel')
    flushSync()
    expect([c.r.sidebarInline, c.r.panelInline]).toEqual([true, true])
    expect(c.center()).toBeGreaterThanOrEqual(520)
    c.at(1600)
    c.r.reset('sidebar')
    expect([c.r.sidebarW, c.r.panelW]).toEqual([256, 420])
  })
})
