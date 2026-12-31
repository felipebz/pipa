import { expect, test } from 'vitest'
import css from './style.css?raw'

// The colour tokens of style.css's :root, with var() references resolved.
const root = css.match(/:root\s*\{([\s\S]*?)\n\}/)![1]
const raw = Object.fromEntries([...root.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
function color(name: string): string {
  const v = raw[name]
  if (v === undefined) throw new Error(`${name} is not a token`)
  const ref = v.match(/^var\((--[\w-]+)\)$/)
  return ref ? color(ref[1]) : v
}

function luminance(hex: string): number {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
  if (!m) throw new Error(`${hex} is not an opaque #rrggbb colour`)
  const [r, g, b] = m.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(color(a)), luminance(color(b))].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const SURFACES = ['--bg-side', '--bg', '--bg-elev', '--bg-elev2', '--hover-bg', '--sel-bg']
const TEXT = 4.5
const INDICATOR = 3

// [what is drawn, what it is drawn on, the least contrast it needs]
const PAIRS: [string, string, number][] = [
  // Text, in every weight, on every surface it shows on.
  ...['--text', '--text-dim', '--text-faint'].flatMap((fg) => SURFACES.map((bg): [string, string, number] => [fg, bg, TEXT])),
  // Status words (errors, warnings, done, running) on the panels.
  ...['--err', '--warn', '--ok', '--running', '--needs-you'].flatMap((fg) => ['--bg-side', '--bg', '--bg-elev', '--bg-elev2'].map((bg): [string, string, number] => [fg, bg, TEXT])),
  // The state pairs.
  ['--hover-fg', '--hover-bg', TEXT],
  ['--sel-fg', '--sel-bg', TEXT],
  ['--field-fg', '--field-bg', TEXT],
  ['--primary-fg', '--primary-bg', TEXT],
  // Disabled text is exempt from 4.5:1, but stays readable.
  ['--disabled-fg', '--disabled-bg', INDICATOR],
  // What tells a control apart: its focus ring, the selected mark, a field's edge, a state's mark.
  ...SURFACES.map((bg): [string, string, number] => ['--focus-ring', bg, INDICATOR]),
  ...SURFACES.map((bg): [string, string, number] => ['--sel-mark', bg, INDICATOR]),
  ...['--bg-side', '--bg', '--bg-elev', '--bg-elev2', '--field-bg'].map((bg): [string, string, number] => ['--field-border', bg, INDICATOR]),
  ...['--running', '--needs-you', '--err', '--ok'].flatMap((fg) => SURFACES.map((bg): [string, string, number] => [fg, bg, INDICATOR])),
]

test.each(PAIRS)('%s on %s reaches %s:1', (fg, bg, min) => {
  expect(contrast(fg, bg)).toBeGreaterThanOrEqual(min)
})
