// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest'

const go = vi.hoisted(() => ({
  runs: 0,
  output: (_run: number, _text: string) => {},
  exit: (_run: number, _code: number) => {},
  svc: {
    StartLogin: vi.fn(async (_profile: string) => ++go.runs),
    SendLoginInput: vi.fn(async (_text: string) => {}),
    StopLogin: vi.fn(async () => {}),
  },
}))
vi.mock('./bridge', () => ({
  svc: go.svc,
  errorText: String,
  onLoginOutput: (fn: (run: number, text: string) => void) => ((go.output = fn), () => {}),
  onLoginExit: (fn: (run: number, code: number) => void) => ((go.exit = fn), () => {}),
}))

import { loginTerm } from './loginTerm.svelte'

const tick = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  await loginTerm.close()
  vi.clearAllMocks()
})

test('a login shows what omp prints and passes on what is typed', async () => {
  loginTerm.start('work', () => {})
  await tick()
  expect(go.svc.StartLogin).toHaveBeenCalledWith('work')
  expect(loginTerm.open && loginTerm.running).toBe(true)
  go.output(go.runs, 'Number: ')
  await loginTerm.send('1')
  expect(go.svc.SendLoginInput).toHaveBeenCalledWith('1')
  expect(loginTerm.text).toBe('Number: 1\n')
})

test('a line that is not a provider number is not shown as typed, and closing clears the text', async () => {
  loginTerm.start('', () => {})
  await tick()
  go.output(go.runs, 'Paste your API key: ')
  await loginTerm.send('AIzaSyD-a-real-looking-key-0123456789')
  // What omp gets is the line; what the dialog keeps is dots, as many whatever its length.
  expect(go.svc.SendLoginInput).toHaveBeenCalledWith('AIzaSyD-a-real-looking-key-0123456789')
  await loginTerm.send('123456')
  await loginTerm.send('1234')
  await loginTerm.send('7')
  expect(loginTerm.text).toBe('Paste your API key: ••••••\n••••••\n••••••\n7\n')
  expect(loginTerm.text).not.toContain('AIza')
  await loginTerm.close()
  expect(loginTerm.text).toBe('')
})

test('ending well closes the dialog and runs what asked for it; ending badly leaves it, and a retry runs it again', async () => {
  const done = vi.fn()
  loginTerm.start('', done)
  await tick()
  const first = go.runs
  go.exit(first, 1)
  await tick()
  expect(loginTerm.open).toBe(true)
  expect(loginTerm.running).toBe(false)
  expect(loginTerm.code).toBe(1)
  expect(done).not.toHaveBeenCalled()

  await loginTerm.run()
  expect(loginTerm.code).toBeNull()
  expect(loginTerm.text).toBe('')
  // What the first run still says is not the second's.
  go.output(first, 'stale')
  go.exit(first, 0)
  await tick()
  expect(loginTerm.text).toBe('')
  expect(done).not.toHaveBeenCalled()

  go.exit(go.runs, 0)
  await tick()
  expect(loginTerm.open).toBe(false)
  expect(done).toHaveBeenCalledOnce()
  expect(go.svc.StopLogin).toHaveBeenCalled()
})

test('closing ends omp and forgets the login', async () => {
  const done = vi.fn()
  loginTerm.start('', done)
  await tick()
  const run = go.runs
  await loginTerm.close()
  expect(go.svc.StopLogin).toHaveBeenCalled()
  expect(loginTerm.open).toBe(false)
  go.exit(run, 0)
  await tick()
  expect(done).not.toHaveBeenCalled()
})

test('output that comes before StartLogin has answered is the new run\'s', async () => {
  let release!: (run: number) => void
  go.svc.StartLogin.mockImplementationOnce(() => new Promise<number>((r) => (release = r)))
  loginTerm.start('', () => {})
  const next = go.runs + 1
  go.output(next, 'first words')
  release(next)
  await tick()
  expect(loginTerm.text).toBe('first words')
})
