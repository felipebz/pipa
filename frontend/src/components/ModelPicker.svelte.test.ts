// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))
const ROWS = [
  {
    provider: 'anthropic',
    id: 'claude-opus-4-1-20250805-with-a-long-id',
    name: 'Claude Opus',
    current: true,
    roles: ['slow', 'plan', 'default', 'review', 'commit'].map((role) => ({ role, label: role })),
  },
]
vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({ rows: ROWS, recent: 0 })), errorText: String }))

import ModelPicker from './ModelPicker.svelte'
import type { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

test('with many roles the model keeps its own line; two roles show and "+N roles" opens the rest', async () => {
  const tab = { id: 'tab-1', command: vi.fn() } as unknown as TabState
  app = mount(ModelPicker, { target: document.body, props: { tab, onClose: () => {} } })
  await tick()
  await new Promise((r) => setTimeout(r, 0))
  flushSync()
  const row = document.querySelector('.row')!
  // The model and its provider are a line of their own, whole.
  expect(row.querySelector('.line .prov')?.textContent).toBe('anthropic/claude-opus-4-1-20250805-with-a-long-id')
  expect(row.querySelector('.line .prov')?.closest('.line')?.querySelector('.role')).toBeNull()
  // The default role first, then one more; the rest behind "+3 roles".
  expect([...row.querySelectorAll('.role')].map((r) => r.textContent)).toEqual(['default', 'slow'])
  const more = row.querySelector<HTMLButtonElement>('.more')!
  expect(more.textContent).toBe('models.moreRoles 3')
  more.click()
  flushSync()
  expect(row.querySelectorAll('.role')).toHaveLength(5)
  expect(row.querySelector('.more')).toBeNull()
  // Opening the roles does not pick the model.
  expect(tab.command).not.toHaveBeenCalled()
})
