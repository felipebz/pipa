// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => ({
  /** the run Go gave last: each start is a new one */
  run: 0,
  output: (_run: number, _text: string) => {},
  exit: (_run: number, _code: number) => {},
  svc: {
    StartLogin: vi.fn(async (_profile: string) => ++go.run),
    SendLoginInput: vi.fn(async (_text: string) => {}),
    StopLogin: vi.fn(async () => {}),
    OpenURL: vi.fn(async (_url: string) => {}),
  },
}))
vi.mock('../lib/bridge', () => ({
  svc: go.svc,
  errorText: String,
  onLoginOutput: (fn: (run: number, text: string) => void) => ((go.output = fn), () => {}),
  onLoginExit: (fn: (run: number, code: number) => void) => ((go.exit = fn), () => {}),
}))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import LoginDialog from './LoginDialog.svelte'
import { loginTerm } from '../lib/loginTerm.svelte'

let app: Record<string, unknown> | null = null
afterEach(async () => {
  if (app) unmount(app)
  app = null
  await loginTerm.close()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

async function settle() {
  for (let i = 0; i < 5; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

async function open() {
  loginTerm.start('work', () => {})
  app = mount(LoginDialog, { target: document.body })
  await settle()
}

test('what omp prints shows with its colors and links, and a line typed goes to it', async () => {
  await open()
  go.output(go.run, 'Select:\n  \x1b[32m1\x1b[0m) Fake AI https://example.test/login\nNumber: ')
  await settle()
  const screen = document.querySelector('.screen')!
  expect(screen.querySelectorAll('.ln')).toHaveLength(3)
  expect(screen.querySelector('.c-green')?.textContent).toBe('1')
  expect(screen.textContent).not.toContain('\x1b')
  const link = screen.querySelector('a')!
  expect(link.textContent).toBe('https://example.test/login')
  link.click()
  expect(go.svc.OpenURL).toHaveBeenCalledWith('https://example.test/login')

  const input = document.querySelector<HTMLInputElement>('.input input')!
  input.value = '1'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  document.querySelector<HTMLFormElement>('.input')!.requestSubmit()
  await settle()
  expect(go.svc.SendLoginInput).toHaveBeenCalledWith('1')
  expect(input.value).toBe('')
  expect(document.querySelector('.screen')!.textContent).toContain('Number: 1')
})

test('a failed login keeps its output and says how it ended; Try again runs it anew and Cancel closes the dialog', async () => {
  await open()
  go.output(go.run, 'no such provider\n')
  go.exit(go.run, 2)
  await settle()
  expect(document.querySelector('.screen')?.textContent).toContain('no such provider')
  expect(document.querySelector('[role=alert]')?.textContent).toBe('login.failed {"code":2}')
  expect(document.querySelector<HTMLInputElement>('.input input')!.disabled).toBe(true)

  const buttons = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!
  buttons('login.retry').click()
  await settle()
  expect(go.svc.StartLogin).toHaveBeenCalledTimes(2)
  expect(document.querySelector('.screen')?.textContent?.trim()).toBe('')

  buttons('login.cancel').click()
  await settle()
  expect(go.svc.StopLogin).toHaveBeenCalled()
  expect(loginTerm.open).toBe(false)
})
