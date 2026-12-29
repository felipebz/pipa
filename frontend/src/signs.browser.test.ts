// The signs the interface writes come from the app's own fonts, so that they
// look the same on every system.
import { expect, test } from 'vitest'
import './style.css'

/** How many of the app's fonts for signs draw this one. */
const fontOf = async (sign: string, weight = 400) => (await Promise.all(['Signs', 'Shapes'].map((f) => document.fonts.load(`${weight} 13px ${f}`, sign)))).flat().length

test.each([400, 500, 600])('at weight %i, each sign has a font of the app', async (weight) => {
  const missing: string[] = []
  for (const sign of '←→↪↳↺↻✕⌄■◆◇◎●') if (!(await fontOf(sign, weight))) missing.push(sign)
  expect(missing).toEqual([])
})

test('what the user or the agent writes in emoji keeps its color font, and letters keep theirs', async () => {
  for (const other of ['❌', '⚡', '⚠', '▶', '👩‍💻', 'ł', 'я', 'a', '⌘']) expect(await fontOf(other), other).toBe(0)
})

test('the interface writes with them, after its own letters and before the system', () => {
  const families = getComputedStyle(document.documentElement).getPropertyValue('--font').split(',').map((f) => f.trim().replace(/^'|'$/g, ''))
  expect(families.slice(families.indexOf('IBM Plex Sans'), families.indexOf('Segoe UI') + 1)).toEqual(['IBM Plex Sans', 'Signs', 'Shapes', 'Segoe UI'])
})
