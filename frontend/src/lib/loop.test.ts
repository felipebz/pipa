import { beforeEach, describe, expect, test, vi } from 'vitest'
import { call } from './bridge'
import { limitLike, loopCommand, loopFrom, loopLeft, loopText, timeLeft, type LoopState } from './loop'
import { TabState } from './tab.svelte'

vi.mock('./bridge', () => ({
  call: vi.fn(),
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('./i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number, params?: Record<string, unknown>) => `${key} ${n} ${JSON.stringify(params)}`,
  has: () => true,
  i18n: { locale: 'en' },
}))

const form = (over = {}) => ({ limit: '', command: '', until: true, ...over })

/** The first word of text as omp's readShellWord reads it, and what is left: single quotes hold everything, a bare \ escapes. */
function shellWord(text: string): [string, string] {
  let word = ''
  let i = 0
  for (let quoted = false; i < text.length; i++) {
    if (text[i] === "'") quoted = !quoted
    else if (quoted) word += text[i]
    else if (text[i] === '\\') word += text[++i]
    else if (/\s/.test(text[i])) break
    else word += text[i]
  }
  return [word, text.slice(i).trim()]
}

describe('the /loop command of a form', () => {
  test('nothing asked for: a bare /loop', () => {
    expect(loopCommand(form())).toBe('/loop')
    expect(loopCommand(form({ command: '  ' }))).toBe('/loop')
  })

  test('the limit goes first, as one word: what follows a space would be the prompt', () => {
    expect(loopCommand(form({ limit: ' 3 ' }))).toBe('/loop 3')
    expect(loopCommand(form({ limit: '10 minutes' }))).toBe('/loop 10minutes')
    expect(loopCommand(form({ limit: '1h 30m', command: 'true' }))).toBe("/loop 1h30m --until 'true'")
  })

  test('the condition, until or while it succeeds', () => {
    expect(loopCommand(form({ command: 'bun test' }))).toBe("/loop --until 'bun test'")
    expect(loopCommand(form({ limit: '20', command: ' bun test ', until: false }))).toBe("/loop 20 --while 'bun test'")
  })

  test.each(['test -z "$(git diff)"', `grep -q 'a b' "c d"`, `[ "$a" = 'b c' ]`, 'foo\\bar \\$x', "it's", `awk '{print "a b"}' f`])('omp reads back the whole condition, quotes and backslashes in it: %s', (command) => {
    const line = loopCommand(form({ command }))
    expect(shellWord(line.slice('/loop --until '.length))).toEqual([command, ''])
  })

  test('only what starts with a number can be a limit: anything else would be sent as the prompt', () => {
    // Right or wrong, omp takes these for a limit, and says what is wrong with it.
    for (const s of ['', '  ', '3', '30m', '1h 30m', '-1', '1.5h', '5foo']) expect(limitLike(s), s).toBe(true)
    for (const s of ['ten', '--until x', 'max 5']) expect(limitLike(s), s).toBe(false)
  })
})

describe('where the loop stands', () => {
  const iterations = (remaining: number): LoopState => ({ state: 'running', limit: { kind: 'iterations', initial: 5, remaining } })
  const duration = (ms: number): LoopState => ({ state: 'running', limit: { kind: 'duration', durationMs: 600_000, deadlineMs: 1_000 + ms } })

  test('what is left: repeats, the time to the deadline, nothing without a limit', () => {
    expect(loopLeft(iterations(3), 0)).toBe('loop.left {"left":3,"total":5}')
    expect(loopLeft(duration(600_000), 1_000)).toBe('10m')
    expect(loopLeft({ state: 'waiting' }, 0)).toBe('')
  })

  test('the time left is coarse, and never below zero', () => {
    expect([0, -5, 900, 59_000, 60_000, 61_000, 3_599_000, 3_600_000, 5_400_000].map(timeLeft)).toEqual(['0s', '0s', '1s', '59s', '1m', '2m', '1h', '1h', '1h30m'])
  })

  test('the line: the state, what is left, the condition', () => {
    expect(loopText({ ...iterations(3), condition: { command: 'bun test', until: true } }, 0)).toBe('loop.state.running · loop.repeatsLeft 3 {"total":5} · loop.until {"command":"bun test"}')
    expect(loopText({ state: 'paused', condition: { command: 'x', until: false } }, 0)).toBe('loop.state.paused · loop.while {"command":"x"}')
    expect(loopText(duration(90_000), 1_000)).toBe('loop.state.running · loop.endsIn {"left":"2m"}')
    // The budget is spent: this turn is the last.
    expect(loopText(iterations(0), 0)).toBe('loop.state.running · loop.last')
    expect(loopText(duration(-1), 1_000)).toBe('loop.state.running · loop.last')
  })

  test('anything omp does not send for a loop is none', () => {
    for (const v of [null, undefined, {}, { state: 'other' }, 'running']) expect(loopFrom(v)).toBeNull()
  })
})

describe('the loop of a tab', () => {
  const WAITING = { state: 'waiting', limit: { kind: 'iterations', initial: 3, remaining: 3 } }
  /** omp's side: the loop in its state, and what a /loop command does to it */
  let omp: { loop: unknown; run: (line: string, tab: TabState) => void }
  let tab: TabState
  const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
  beforeEach(() => {
    vi.clearAllMocks()
    omp = { loop: null, run: () => {} }
    vi.mocked(call).mockImplementation((async (_id: string, command: string, params?: { message: string }) => {
      if (command === 'get_state') return { isSettled: true, loop: omp.loop }
      if (command === 'prompt') omp.run(params!.message, tab)
      return command === 'prompt' ? { agentInvoked: false } : null
    }) as typeof call)
    tab = new TabState('t', '/w', {})
    tab.handle({ type: 'available_commands_update', commands: [{ name: 'loop' }] })
  })

  test('comes from get_state: as the tab opens and at each reading; null turns it off', async () => {
    expect(new TabState('t', '/w', { loop: WAITING }).loop).toEqual(WAITING)
    expect(new TabState('t', '/w', {}).loop).toBeNull()
    omp.loop = WAITING
    await tab.refresh()
    expect(tab.loop).toEqual(WAITING)
    omp.loop = null
    await tab.refresh()
    expect(tab.loop).toBeNull()
  })

  test('comes from loop_updated, null turning it off; a state read before the update does not undo it', async () => {
    const running = { state: 'running', limit: { kind: 'iterations', initial: 3, remaining: 2 } }
    omp.loop = WAITING
    const reading = tab.refresh()
    tab.handle({ type: 'loop_updated', loop: running })
    expect(tab.loop).toEqual(running)
    await reading
    expect(tab.loop).toEqual(running)
    tab.handle({ type: 'loop_updated', loop: null })
    expect(tab.loop).toBeNull()
  })

  test('is over with its omp', () => {
    tab.handle({ type: 'loop_updated', loop: WAITING })
    tab.onRestarting(1, 3, 'omp exited')
    expect(tab.loop).toBeNull()
  })

  test("is turned on with /loop and off with /loop off, omp's words for it out of the conversation", async () => {
    omp.run = (line, t) => {
      omp.loop = line === '/loop off' ? null : WAITING
      t.handle({ type: 'loop_updated', loop: omp.loop })
      t.handle({ type: 'command_output', text: omp.loop ? 'Loop mode enabled.' : 'Loop mode disabled.' })
    }
    expect(await tab.startLoop(form({ limit: '3' }))).toBe(true)
    expect(tab.loop).toEqual(WAITING)
    await tab.stopLoop()
    expect(tab.loop).toBeNull()
    expect(sent()).toEqual(['/loop 3', '/loop off'])
    expect(tab.transcript.messages).toEqual([])
    expect(tab.toasts).toEqual([])
  })

  test("omp's refusal is a toast in its words, though it comes behind the command's answer, and the loop stays off", async () => {
    omp.run = (_, t) => void setTimeout(() => t.handle({ type: 'command_output', text: 'Loop count must be a positive integer.' }), 20)
    expect(await tab.startLoop(form({ limit: '0' }))).toBe(false)
    expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['warning', 'Loop count must be a positive integer.']])
    expect(tab.transcript.messages).toEqual([])
  })

  test('an omp without the command is sent none: it would take it as a prompt', async () => {
    tab.handle({ type: 'available_commands_update', commands: [{ name: 'plan' }] })
    expect(tab.loopOffered).toBe(false)
    expect(await tab.startLoop(form())).toBe(false)
    expect(sent()).toEqual([])
  })

  test('its end, told in a notice, is a toast', () => {
    tab.handle({ type: 'notice', level: 'info', source: 'loop', message: 'Loop limit reached. Loop mode disabled.' })
    expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['info', 'Loop limit reached. Loop mode disabled.']])
    expect(tab.transcript.messages).toEqual([])
  })
})
