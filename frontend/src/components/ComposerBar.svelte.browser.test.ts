// The composer's bar in a real browser, as narrow as the smallest window leaves it: whatever
// modes name its chip, Stop and Send stay inside the box, and what is left of a loop is readable.
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ call: async () => null, svc: {}, errorText: String }))

import ComposerBar from './ComposerBar.svelte'
import { setLocale, type Locale } from '../lib/i18n.svelte'
import { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setLocale('en')
})

const limit = { kind: 'iterations', initial: 10, remaining: 10 }
const STATES = {
  'a paused loop': { loop: { state: 'paused', limit } },
  'a loop, replying': { loop: { state: 'running', limit }, isStreaming: true },
  'plan mode and a paused loop': { planModeEnabled: true, loop: { state: 'paused', limit } },
  'plan mode and a loop, replying': { planModeEnabled: true, loop: { state: 'running', limit }, isStreaming: true },
  'the same, with the pause at hand': { planModeEnabled: true, loop: { state: 'running', limit }, isStreaming: true, paused: false },
  'the same, paused': { planModeEnabled: true, loop: { state: 'running', limit }, isStreaming: true, paused: true },
}

// 406px is the bar in the smallest window (720px) with the sidebar open.
for (const locale of ['en', 'pt-BR'] as Locale[])
  for (const width of [406, 446, 520, 720])
    test.each(Object.entries(STATES))(`${locale}, ${width}px: %s fits`, async (_name, state) => {
      setLocale(locale)
      await document.fonts.ready
      const box = document.createElement('div')
      box.style.width = `${width}px`
      document.body.append(box)
      const tab = new TabState('t', '/w', { model: { name: 'Claude Opus 4.5 (latest)' }, contextUsage: { tokens: 90_000, contextWindow: 200_000, percent: 45 }, ...state })
      tab.stats = { cost: 12.34 }
      tab.busy = 'isStreaming' in state
      app = mount(ComposerBar, { target: box, props: { tab, onPick: () => {}, onSubmit: () => {}, canSend: true } })
      flushSync()
      // The width is observed, then the bar measured, twice at most.
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r)).then(tick)
      const bar = box.querySelector<HTMLElement>('.bar')!
      expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth)
      const end = box.querySelector('.send, .stop')!.getBoundingClientRect()
      expect(end.right).toBeLessThanOrEqual(box.getBoundingClientRect().right)
      const left = box.querySelector<HTMLElement>('.part.left')!
      expect(left.scrollWidth, left.textContent!).toBeLessThanOrEqual(left.clientWidth + 1)
    })

// Where the bar runs out of room depends on how each system measures the text: around that
// width, one pixel too many already makes it give up a label.
test('no width leaves the bar a pixel too wide', async () => {
  await document.fonts.ready
  const box = document.createElement('div')
  document.body.append(box)
  const tab = new TabState('t', '/w', { model: { name: 'Claude Opus 4.5 (latest)' }, contextUsage: { tokens: 90_000, contextWindow: 200_000, percent: 45 }, ...STATES['a loop, replying'] })
  tab.stats = { cost: 12.34 }
  app = mount(ComposerBar, { target: box, props: { tab, onPick: () => {}, onSubmit: () => {}, canSend: true } })
  const bar = box.querySelector<HTMLElement>('.bar')!
  const wide: number[] = []
  for (let width = 505; width <= 540; width++) {
    box.style.width = `${width}px`
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r)).then(tick)
    if (bar.scrollWidth > bar.clientWidth) wide.push(width)
  }
  expect(wide).toEqual([])
})
