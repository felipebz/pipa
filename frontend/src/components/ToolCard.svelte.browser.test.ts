import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))

import ToolCard from './ToolCard.svelte'
import { closedAround, fold, rangesIn, shown } from '../lib/search'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

// omp's trace for this script ends the first command at its first line; the card shows its heredoc body too.
test('a command of several lines shows its line breaks and indentation', async () => {
  const script = "python3 - <<'EOF'\nfor x in range(3):\n    print(x)\nEOF\necho done"
  const first = "python3 - <<'EOF'".length
  const total = script.length - '\necho done'.length
  const trace = {
    script,
    units: [
      { at: 0, bytes: total, nodes: [{ k: 'and_or', lo: 0, hi: first, state: 'ok' }, { k: 'pipeline', lo: 0, hi: first, state: 'ok' }] },
      { at: total + 1, bytes: 9, nodes: [{ k: 'and_or', lo: 0, hi: 9, state: 'ok' }, { k: 'pipeline', lo: 0, hi: 9, state: 'ok' }] },
    ],
  }
  const run = { id: 'c1', name: 'bash', args: { command: script }, status: 'done' as const, result: { content: [{ type: 'text', text: 'ok' }], details: { trace } } }
  app = mount(ToolCard, { target: document.body, props: { run } })
  await tick()
  flushSync()
  document.querySelector<HTMLElement>('button, [role=button], .head')!.click()
  await tick()
  flushSync()
  const tx = document.querySelectorAll<HTMLElement>('.step .tx')
  expect(tx[0].textContent).toBe("python3 - <<'EOF'\nfor x in range(3):\n    print(x)\nEOF")
  const lineHeight = parseFloat(getComputedStyle(tx[1]).lineHeight)
  // Four lines tall, not one: the breaks are kept.
  expect(tx[0].getBoundingClientRect().height).toBeGreaterThan(lineHeight * 3.5)
  expect(tx[1].getBoundingClientRect().height).toBeLessThan(lineHeight * 1.5)
})

// Search finds a word in a command's later lines; the card is closed, so it opens to show it, and closes again.
test('a match in a closed command is found, opens its card to be marked, and the card closes when search leaves', async () => {
  const command = "python3 - <<'EOF'\nprint('first')\nprint('needle')\nEOF\necho done"
  const run = { id: 'c2', name: 'bash', args: { command }, status: 'done' as const, result: { content: [{ type: 'text', text: 'needle in the output' }] } }
  app = mount(ToolCard, { target: document.body, props: { run } })
  await tick()
  flushSync()
  const card = document.querySelector<HTMLElement>('.tool')!
  const q = fold('needle')
  // The command counts once (not its output, nor the line the card shows), and has no place on the page yet.
  const closed = rangesIn(card, q)
  expect(closed).toHaveLength(1)
  expect(shown(closed[0])).toBe(false)
  expect(closedAround(closed[0])[0].opens).toBe(card)
  card.dispatchEvent(new CustomEvent('pipa-search', { detail: true }))
  await tick()
  flushSync()
  const open = rangesIn(card, q)
  expect(open).toHaveLength(1)
  expect(closedAround(open[0])).toEqual([])
  expect(shown(open[0])).toBe(true)
  card.dispatchEvent(new CustomEvent('pipa-search', { detail: false }))
  await tick()
  flushSync()
  expect(document.querySelector('.body')).toBeNull()
})

test('a match in a long path the card cuts off is not marked as if it showed', async () => {
  const path = `${'dir/'.repeat(60)}needle.ts`
  const run = { id: 'c3', name: 'read', args: { path }, status: 'done' as const, result: { content: [{ type: 'text', text: 'x' }] } }
  app = mount(ToolCard, { target: document.body, props: { run } })
  await tick()
  flushSync()
  const [r] = rangesIn(document.querySelector<HTMLElement>('.tool')!, fold('needle'))
  expect(shown(r)).toBe(false)
})

// omp's trace leaves out what it does not run as a command (a cd): the steps then do not hold the whole command.
test('a match in what the open card\'s steps leave out is shown by the whole command, in place of them', async () => {
  const script = 'cd /work/needle && echo done'
  const at = script.indexOf('echo')
  const trace = { script, units: [{ at, bytes: 9, nodes: [{ k: 'and_or', lo: 0, hi: 9, state: 'ok' }, { k: 'pipeline', lo: 0, hi: 9, state: 'ok' }] }] }
  const run = { id: 'c4', name: 'bash', args: { command: script }, status: 'done' as const, result: { content: [{ type: 'text', text: 'ok' }], details: { trace } } }
  app = mount(ToolCard, { target: document.body, props: { run } })
  await tick()
  flushSync()
  document.querySelector<HTMLElement>('.head')!.click()
  await tick()
  flushSync()
  const card = document.querySelector<HTMLElement>('.tool')!
  expect(card.querySelector('.steps')?.textContent).not.toContain('needle')
  const [r] = rangesIn(card, fold('needle'))
  expect(closedAround(r)[0].opens).toBe(card)
  card.dispatchEvent(new CustomEvent('pipa-search', { detail: true }))
  await tick()
  flushSync()
  expect(card.querySelector('.steps')).toBeNull()
  const [shownRange] = rangesIn(card, fold('needle'))
  expect(shown(shownRange)).toBe(true)
})
