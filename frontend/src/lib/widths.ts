// The widths of the sidebar and of the side panels: what each has until the user
// drags its border, the limits it can be dragged to, and the one chosen, kept in
// the webview's storage. Room (room.svelte.ts) fits them in the window.
import type { SidePanel } from './tab.svelte'

/** What has a width of its own. The changes panel has two: `changes` is its list, `diff` the file open beside it. */
export type Part = 'sidebar' | SidePanel | 'diff'
export type Widths = Partial<Record<Part, number>>

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

interface Size {
  min: number
  max: number
  /** the width until one is chosen, in a window this wide */
  usual: (window: number) => number
}

export const SIZES: Record<Part, Size> = {
  sidebar: { min: 200, max: 480, usual: () => 256 },
  subagents: { min: 240, max: 800, usual: (w) => clamp(0.23 * w, 280, 340) },
  changes: { min: 220, max: 480, usual: (w) => clamp(0.18 * w, 220, 300) },
  diff: { min: 320, max: 1600, usual: (w) => clamp(0.34 * w, 320, 760) },
  btw: { min: 260, max: 800, usual: (w) => clamp(0.27 * w, 300, 420) },
  pins: { min: 280, max: 1200, usual: (w) => clamp(0.32 * w, 320, 560) },
  usage: { min: 260, max: 800, usual: (w) => clamp(0.27 * w, 300, 420) },
}

/** A width brought within its part's limits. */
export const within = (p: Part, width: number) => clamp(width, SIZES[p].min, SIZES[p].max)

const key = (p: Part) => `pipa.width.${p}`

/** The widths chosen in earlier runs: one out of its limits is brought within them, one that is no width is dropped. */
export function savedWidths(): Widths {
  const out: Widths = {}
  for (const p of Object.keys(SIZES) as Part[]) {
    const width = Number.parseFloat(localStorage.getItem(key(p)) ?? '')
    if (Number.isFinite(width)) out[p] = within(p, width)
  }
  return out
}

/** Keeps a part's width; none forgets it. */
export function saveWidth(p: Part, width: number | undefined) {
  if (width === undefined) localStorage.removeItem(key(p))
  else localStorage.setItem(key(p), String(width))
}
