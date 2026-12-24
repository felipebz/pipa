<script lang="ts">
  import { onDestroy } from 'svelte'
  import { pushLayer } from '../lib/layers'
  import type { Border, Room } from '../lib/room.svelte'

  /**
   * The strip over a border that drags it: the pointer, the arrows, Home and
   * End set the width; a double click or Enter puts the usual one back; Esc
   * takes a drag back. It starts on the border and goes right, away from the
   * scrollbar on its left, which stays free. grows: the way that widens.
   */
  let { room, border, grows, label, left }: { room: Room; border: Border; grows: 'left' | 'right'; label: string; left: string } = $props()

  /** a press moves nothing until the pointer goes this far: a click, or a double one, is no drag */
  const SLOP = 3
  /** what an arrow moves */
  const STEP = 16

  const size = $derived(room.limits(border))
  const dragging = $derived(room.dragging === border)
  const way = $derived(grows === 'right' ? 1 : -1)
  let strip: HTMLElement
  /** the press in progress: where it began, the width then, and whether it drags */
  let press: { x: number; width: number; drags: boolean } | null = null
  let x = 0
  let frame = 0

  function down(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return
    strip.setPointerCapture(e.pointerId)
    press = { x: e.clientX, width: size.now, drags: false }
  }

  function follow() {
    frame = 0
    if (press?.drags && dragging) room.drag(press.width + way * (x - press.x))
  }

  function move(e: PointerEvent) {
    if (!press) return
    // Released where the page was not told.
    if (!(e.buttons & 1)) return release()
    x = e.clientX
    if (!press.drags) {
      if (Math.abs(x - press.x) < SLOP) return
      press.drags = true
      room.grab(border)
    }
    // Once per frame, however often the pointer reports.
    frame ||= requestAnimationFrame(follow)
  }

  function release() {
    if (frame) {
      cancelAnimationFrame(frame)
      follow()
    }
    if (press?.drags && dragging) room.drop()
    press = null
  }

  function abort() {
    cancelAnimationFrame(frame)
    frame = 0
    if (press?.drags && dragging) room.cancel()
    press = null
  }

  function key(e: KeyboardEvent) {
    if (press || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'ArrowLeft') room.move(border, size.now - way * STEP)
    else if (e.key === 'ArrowRight') room.move(border, size.now + way * STEP)
    else if (e.key === 'Home') room.move(border, size.min)
    else if (e.key === 'End') room.move(border, size.max)
    else if (e.key === 'Enter') room.reset(border)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // Esc is the drag's while it lasts: not the panel's under it, nor the composer's.
  $effect(() => {
    if (dragging) return pushLayer(strip, () => room.cancel()).remove
  })
  onDestroy(abort)
</script>

<!-- The press takes no focus and starts no selection. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class={['strip', { dragging }]}
  bind:this={strip}
  style:left
  role="separator"
  aria-orientation="vertical"
  aria-label={label}
  aria-valuenow={Math.round(size.now)}
  aria-valuemin={Math.round(size.min)}
  aria-valuemax={Math.round(size.max)}
  tabindex="0"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={release}
  onpointercancel={abort}
  onlostpointercapture={release}
  onmousedown={(e) => e.preventDefault()}
  ondblclick={() => room.reset(border)}
  onkeydown={key}
></div>

<style>
  .strip {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 6px;
    z-index: 10;
    cursor: col-resize;
    touch-action: none;
  }
  .strip::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 2px;
  }
  .strip:hover::before {
    background: var(--field-border);
  }
  .strip.dragging::before {
    background: var(--text-dim);
  }
  /* The line is its ring: one around a strip as tall as the window would say less. */
  .strip:focus-visible {
    outline: none;
  }
  .strip:focus-visible::before {
    background: var(--focus-ring);
  }
  /* The pointer keeps its shape past the limits, and nothing under it lights up. */
  .strip.dragging::after {
    content: '';
    position: fixed;
    inset: 0;
  }
</style>
