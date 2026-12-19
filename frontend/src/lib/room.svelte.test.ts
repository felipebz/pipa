// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { flushSync } from 'svelte'
import { Room } from './room.svelte'
import type { SidePanel } from './tab.svelte'

let cleanup = () => {}
afterEach(() => cleanup())

/** A room in a window `width` wide, with a tab whose panel the room opens; its effects run as in the app. */
function room(width: number) {
  const tab = $state<{ side: SidePanel | null }>({ side: null })
  let r!: Room
  cleanup = $effect.root(() => {
    r = new Room({ side: () => tab.side, active: () => tab, screen: () => null })
  })
  flushSync()
  r.width = width
  flushSync()
  return { r, tab }
}

test('a panel that fits beside the sidebar opens inline; short of room the sidebar steps aside; shorter still, the panel goes over', () => {
  // 256 sidebar + 340 subagents + 520 for the conversation.
  const wide = room(1200)
  wide.r.openPanel('subagents')
  flushSync()
  expect([wide.tab.side, wide.r.panelInline, wide.r.sidebarInline, wide.r.panelOverlay]).toEqual(['subagents', true, true, false])
  cleanup()

  const mid = room(900)
  mid.r.openPanel('subagents')
  flushSync()
  expect([mid.r.panelInline, mid.r.sidebarYield, mid.r.sidebarShown, mid.r.panelOverlay]).toEqual([true, true, false, false])
  cleanup()

  // 700 − 340 leaves less than 520 even without the sidebar: the panel goes over the conversation.
  const narrow = room(700)
  narrow.r.openPanel('subagents')
  flushSync()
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

test('a panel that widens past the room makes room as one just opened', () => {
  const { r } = room(1100)
  r.openPanel('changes')
  r.panelW = 300
  flushSync()
  expect([r.panelInline, r.sidebarInline]).toEqual([true, true])
  // A diff opens: 256 + 400 + 520 no longer fit in 1100, so the sidebar steps aside.
  r.panelW = 400
  flushSync()
  expect([r.panelWidths.changes, r.sidebarYield, r.panelInline, r.sidebarShown]).toEqual([400, true, true, false])
})
