// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string, n: number) => `${key}(${n})`,
  has: () => false,
  i18n: { locale: 'en' },
}))

import ToolCard from './ToolCard.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function card(command: string) {
  const run = { id: 'c1', name: 'bash', args: { command }, status: 'done' as const, result: { content: [{ type: 'text', text: 'ok' }] } }
  app = mount(ToolCard, { target: document.body, props: { run } })
  await tick()
  flushSync()
}

test('the header says a command that spans lines in its first, with a mark that there is more', async () => {
  await card("python3 - <<'EOF'\nprint('hi')\nEOF\necho done")
  expect(document.querySelector('.sum')?.textContent).toBe("python3 - <<'EOF' … tool.moreCommands(1)")
})

test('a single command of several lines gets the same, and one of a line is as it was', async () => {
  await card("cat <<EOF\nbody\nEOF")
  expect(document.querySelector('.sum')?.textContent).toBe('cat <<EOF …')
  document.body.innerHTML = ''
  await card('ls -la')
  expect(document.querySelector('.sum')?.textContent).toBe('ls -la')
})
