// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
const bridge = vi.hoisted(() => ({
  ReadText: vi.fn(async (_tab: string, _path: string) => ''),
  OpenInEditor: vi.fn(async () => {}),
  OpenPath: vi.fn(async () => {}),
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [], ...bridge }, errorText: String }))

import Dialogs from './Dialogs.svelte'
import { frames } from '../lib/__fixtures__/recordings'
import type { TabState, UiRequest } from '../lib/tab.svelte'

/** omp's recorded plan approval: Approve and execute, Refine plan; its plan in planFilePath. */
const request = frames('plan-mode').find((f) => f.type === 'extension_ui_request' && f.method === 'select') as unknown as UiRequest
const PLAN = '# Split the parser\n\n## Approach\n1. Move the tokenizer to `lexer.go`.\n2. Keep the API.\n\n## Verification\nRun the tests.\n'

let app: Record<string, unknown> | null = null
beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function show() {
  const tab = $state({ id: 'tab-1', host: '', ui: [request], title: 'My tab', cwd: '/work', approvalTargetOf: () => null, answer: vi.fn(), requestDrafts: new Map(), toast: vi.fn() })
  app = mount(Dialogs, { target: document.body, props: { tab: tab as typeof tab & TabState } })
  flushSync()
  for (let i = 0; i < 5; i++) await tick()
  return tab
}

const options = () => [...document.querySelectorAll<HTMLButtonElement>('.opt')]

describe('plan approval', () => {
  test('shows the whole plan read from its file, under its name, with the options translated and approval first', async () => {
    bridge.ReadText.mockResolvedValueOnce(PLAN)
    await show()
    expect(bridge.ReadText).toHaveBeenCalledWith('tab-1', request.planFilePath)
    expect(document.querySelector('.title')?.textContent).toBe('plan.approve {"slug":"demo"}')
    const plan = document.querySelector('.scroll > .preview.plan')!
    // All of it, as markdown: the part past omp's preview too.
    expect([...plan.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Approach', 'Verification'])
    expect(plan.querySelectorAll('li')).toHaveLength(2)
    expect(plan.textContent).toContain('Run the tests.')
    expect(options().map((o) => o.querySelector('span')?.textContent)).toEqual(['dialog.opt.approvePlan', 'dialog.opt.refinePlan'])
    expect(options()[0].classList.contains('primary')).toBe(true)
  })

  test("a plan that can't be read shows omp's preview instead", async () => {
    bridge.ReadText.mockRejectedValueOnce(new Error('network'))
    await show()
    const plan = document.querySelector('.preview.plan')!
    expect(plan.textContent).toContain('plan.unread')
    expect(plan.querySelector('.text')?.textContent).toMatch(/^# Split the parser/)
  })

  test('1 approves; 2 refines and hands the focus to the composer', async () => {
    let tab = await show()
    document.querySelector<HTMLElement>('.dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }))
    expect(tab.answer).toHaveBeenCalledWith(request.id, { value: 'Approve and execute' })
    unmount(app!)
    tab = await show()
    const composer = document.createElement('textarea')
    composer.dataset.composer = ''
    document.body.append(composer)
    document.querySelector<HTMLElement>('.dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true, cancelable: true }))
    expect(tab.answer).toHaveBeenCalledWith(request.id, { value: 'Refine plan' })
    await tick()
    expect(document.activeElement).toBe(composer)
  })

  test('"Open in editor" opens the plan file as a clickable path does', async () => {
    await show()
    document.querySelector<HTMLButtonElement>('.actions .btn')!.click()
    expect(bridge.OpenInEditor).toHaveBeenCalledWith('tab-1', '', request.planFilePath, 0, 0)
  })
})
