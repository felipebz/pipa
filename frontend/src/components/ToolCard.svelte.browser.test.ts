import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))

import ToolCard from './ToolCard.svelte'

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
