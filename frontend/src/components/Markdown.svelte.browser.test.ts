import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))

import Markdown from './Markdown.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

// A block taller than the screen: its header, with the copy button, stays in view while any of it shows.
test('the header of a code block stays at the top of the conversation while the block scrolls', async () => {
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')
  const scroller = document.createElement('div')
  scroller.style.cssText = 'height: 300px; overflow-y: auto'
  document.body.append(scroller)
  app = mount(Markdown, { target: scroller, props: { text: `Before.\n\n\`\`\`go\n${lines}\n\`\`\`\n\n${Array.from({ length: 60 }, (_, i) => `After ${i}.`).join('\n\n')}` } })
  await tick()
  flushSync()
  const head = scroller.querySelector<HTMLElement>('.code-head')!
  const copy = head.querySelector<HTMLElement>('.copy')!
  expect(head.getBoundingClientRect().top).toBeGreaterThan(scroller.getBoundingClientRect().top + 10)

  scroller.scrollTop = 1500
  await new Promise((r) => requestAnimationFrame(r))
  expect(Math.abs(head.getBoundingClientRect().top - scroller.getBoundingClientRect().top)).toBeLessThan(2)
  expect(copy.getBoundingClientRect().bottom).toBeLessThan(scroller.getBoundingClientRect().top + 40)

  // Past the end of the block the header goes with it.
  scroller.scrollTop = scroller.scrollHeight
  await new Promise((r) => requestAnimationFrame(r))
  expect(head.getBoundingClientRect().bottom).toBeLessThan(scroller.getBoundingClientRect().top + 5)
})
