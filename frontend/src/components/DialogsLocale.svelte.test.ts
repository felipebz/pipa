// @vitest-environment happy-dom
// The real translations: an approval's options show in the interface's
// language, and the answer still carries omp's own text.
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [], ReadText: async () => '# Plan' }, errorText: String }))

import Dialogs from './Dialogs.svelte'
import { setLocale } from '../lib/i18n.svelte'
import type { TabState, UiRequest } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setLocale('en')
})

/** omp's options as its approval builds them, with grants, and one it may add later. */
const OPTIONS = [
  'Approve Directory: src/',
  'Approve File',
  'Always Approve Directory: src/',
  'Always Approve File',
  'Approve Once',
  'Approve write for this session',
  'Deny',
  'Ask the admin',
]

function show(options = OPTIONS, approval = true) {
  const req = { id: 'r1', method: 'select', title: 'Allow tool: write', options, approval } as unknown as UiRequest
  const tab = $state({ ui: [req], title: 'My tab', cwd: '/work', approvalTargetOf: () => null, answer: vi.fn(), requestDrafts: new Map() })
  app = mount(Dialogs, { target: document.body, props: { tab: tab as typeof tab & TabState } })
  flushSync()
  return tab
}
const labels = () => [...document.querySelectorAll('.opt > span:not(.desc)')].map((s) => s.textContent)

test('in Portuguese, the known options show translated, an unknown one as it came; the answer sends omp\'s text', () => {
  setLocale('pt-BR')
  const tab = show()
  expect(document.querySelector('.title')?.textContent).toBe('Permissão necessária')
  expect(labels()).toEqual([
    'Aprovar a pasta: src/',
    'Aprovar o arquivo',
    'Sempre aprovar a pasta: src/',
    'Sempre aprovar o arquivo',
    'Aprovar uma vez',
    'Aprovar write nesta sessão',
    'Negar',
    'Ask the admin',
  ])
  ;[...document.querySelectorAll<HTMLButtonElement>('.opt')].find((b) => b.textContent?.includes('Aprovar write nesta sessão'))!.click()
  expect(tab.answer).toHaveBeenCalledWith('r1', { value: 'Approve write for this session' })
})

test('without grants omp offers Approve; a select that is not an approval keeps its options as they are', () => {
  setLocale('pt-BR')
  show(['Approve', 'Deny'])
  expect(labels()).toEqual(['Aprovar', 'Negar'])
  unmount(app!)
  app = null
  show(['Approve', 'Deny'], false)
  expect(labels()).toEqual(['Approve', 'Deny'])
})

test("a plan approval, in Portuguese: its title, its options, and omp's text in the answer", () => {
  setLocale('pt-BR')
  const req = { id: 'p1', method: 'select', title: 'Approve plan "demo" and start implementation?\n\n# Plan', options: ['Approve and execute', 'Refine plan'], approval: true, planFilePath: '/s/local/demo-plan.md' } as unknown as UiRequest
  const tab = $state({ ui: [req], title: 'My tab', cwd: '/work', approvalTargetOf: () => null, answer: vi.fn(), requestDrafts: new Map() })
  app = mount(Dialogs, { target: document.body, props: { tab: tab as typeof tab & TabState } })
  flushSync()
  expect(document.querySelector('.title')?.textContent).toBe('Aprovar o plano demo?')
  expect(labels()).toEqual(['Aprovar e executar', 'Refinar o plano'])
  expect(document.querySelector('.actions .btn')?.textContent).toBe('Abrir no editor')
  document.querySelectorAll<HTMLButtonElement>('.opt')[1].click()
  expect(tab.answer).toHaveBeenCalledWith('p1', { value: 'Refine plan' })
})
