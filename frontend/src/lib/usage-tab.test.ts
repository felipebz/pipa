import { beforeEach, expect, test, vi } from 'vitest'
import { call, svc } from './bridge'
import { TabState } from './tab.svelte'
import { contentText } from './format'
import { usageText as fixture } from './__fixtures__/usage'

vi.mock('./bridge', () => ({
  call: vi.fn(async () => ({})),
  svc: { UsageHere: vi.fn() },
  errorText: String,
}))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, i18n: { locale: 'en' } }))

beforeEach(() => vi.clearAllMocks())

const USAGE = { name: 'usage', subcommands: [{ name: 'show' }, { name: 'reset', usage: '[provider/credential-id|provider/active]' }] }
const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
const flush = () => new Promise((r) => setTimeout(r, 0))
const notes = (tab: TabState) => tab.transcript.messages.map((m) => contentText(m.content))

function tabWith(commands: unknown[]) {
  const tab = new TabState('tab-1', '/w', {})
  tab.handle({ type: 'available_commands_update', commands })
  return tab
}

test('/usage goes to the panel, never to the chat; with saved resets, /usage reset lists the accounts that can spend them', async () => {
  const tab = tabWith([USAGE])
  const load = tab.usage.load()
  await flush()
  expect(tab.usage.loading).toBe(true)
  tab.handle({ type: 'command_output', text: fixture('usage-multi.txt') })
  await flush()
  expect(sent()).toEqual(['/usage', '/usage reset'])
  tab.handle({ type: 'command_output', text: fixture('usage-resets.txt') })
  await load
  expect(tab.usage.loading).toBe(false)
  expect(tab.usage.data?.report.kind).toBe('providers')
  expect(tab.usage.data?.resets?.map((r) => [r.target, r.usable])).toEqual([
    ['anthropic/3', 1],
    ['openai-codex/12', 0],
    ['anthropic/7', 0],
  ])
  expect(notes(tab)).toEqual([])
})

test('a report without saved resets reads no listing, and an omp without /usage reset never gets one', async () => {
  const tab = tabWith([USAGE])
  const load = tab.usage.load()
  await flush()
  tab.handle({ type: 'command_output', text: fixture('usage-no-limits.txt') })
  await load
  expect(sent()).toEqual(['/usage'])
  expect(tab.usage.data?.resets).toBeNull()

  vi.clearAllMocks()
  const old = tabWith([{ name: 'usage' }])
  const again = old.usage.load()
  await flush()
  old.handle({ type: 'command_output', text: fixture('usage-multi.txt') })
  await again
  expect(sent()).toEqual(['/usage'])
  expect(old.usage.data?.resets).toBeNull()
  await old.usage.spendReset('anthropic/3')
  expect(sent()).toEqual(['/usage'])
})

test('an omp without /usage is never sent one: the model would get it as a prompt', async () => {
  const tab = tabWith([{ name: 'context' }])
  await tab.usage.load()
  expect(sent()).toEqual([])
  expect(tab.usage.available()).toBe(false)
})

test('each output goes to the command that asked for it, in the order sent; the rest goes to the chat', async () => {
  const tab = tabWith([USAGE])
  const load = tab.usage.load()
  await tab.context.load()
  await flush()
  expect(sent()).toEqual(['/usage', '/context'])
  tab.handle({ type: 'command_output', text: fixture('usage-local.txt') })
  tab.handle({ type: 'command_output', text: 'Context window: 200000 tokens (5% used)\n  Messages         [░░░░] 5%  10000 tokens' })
  tab.handle({ type: 'command_output', text: 'Reloaded.' })
  await load
  expect(tab.usage.data?.report).toEqual({ kind: 'local' })
  expect(tab.context.report).toMatchObject({ window: 200000, percent: 5 })
  expect(notes(tab)).toEqual(['Reloaded.'])
})

test('a command omp gave to the model, or that failed to send, leaves the next output to the chat', async () => {
  const tab = tabWith([USAGE])
  vi.mocked(call).mockResolvedValueOnce({ agentInvoked: true })
  await tab.usage.load()
  vi.mocked(call).mockRejectedValueOnce(new Error('closed'))
  await tab.context.load()
  tab.handle({ type: 'command_output', text: 'Reloaded.' })
  expect(notes(tab)).toEqual(['Reloaded.'])
  expect(tab.usage.data).toBeNull()
  expect(tab.usage.loading).toBe(false)
})

test('spending a reset sends its target, keeps what omp said, and reads /usage again', async () => {
  const tab = tabWith([USAGE])
  const spend = tab.usage.spendReset('anthropic/3')
  await flush()
  tab.handle({ type: 'command_output', text: 'Reset applied for first@example.test (Anthropic) — your rate-limit window has been refreshed.' })
  await flush()
  tab.handle({ type: 'command_output', text: fixture('usage-no-limits.txt') })
  await spend
  expect(sent()).toEqual(['/usage reset anthropic/3', '/usage'])
  expect(tab.usage.notice).toBe('Reset applied for first@example.test (Anthropic) — your rate-limit window has been refreshed.')
  expect(tab.usage.data?.report.kind).toBe('providers')
})

test('a reset is spent by its id, letter case kept, and what omp answers keeps its lines', async () => {
  const tab = tabWith([USAGE])
  const load = tab.usage.load()
  await flush()
  tab.handle({ type: 'command_output', text: fixture('usage-multi.txt') })
  await flush()
  tab.handle({ type: 'command_output', text: fixture('usage-resets-credits.txt') })
  await load
  vi.clearAllMocks()
  const account = tab.usage.data!.resets![0]
  const spend = tab.usage.spendReset(`${account.target}:${account.credits[0].id}`)
  await flush()
  const refusal = 'first@example.test [Anthropic]: name the one to spend. Nothing was spent.\n  - full-2612 “Full reset”\n    /usage reset anthropic/5:full-2612'
  tab.handle({ type: 'command_output', text: refusal })
  await flush()
  tab.handle({ type: 'command_output', text: fixture('usage-no-limits.txt') })
  await spend
  expect(sent()).toEqual(['/usage reset anthropic/5:Launch-2610-Fable', '/usage'])
  expect(tab.usage.notice).toBe(refusal)
  expect(notes(tab)).toEqual([])
})

test("get_state's usageLimit is read each turn", async () => {
  const tab = tabWith([USAGE])
  expect(tab.usage.limit).toBeNull()
  vi.mocked(call).mockImplementation(async (_id, command) => (command === 'get_state' ? { usageLimit: { stage: 'low_priority', resetsAtSec: 1_800_000_000, allowanceLeftPercent: 40 } } : {}))
  tab.handle({ type: 'turn_end' })
  await flush()
  expect(tab.usage.limit).toEqual({ stage: 'low_priority', resetsAtSec: 1_800_000_000, allowanceLeftPercent: 40 })
  vi.mocked(call).mockImplementation(async () => ({}))
})

test('with accounts lent to a host, their omp here is asked, never the one there', async () => {
  const tab = new TabState('tab-1', '/w', {}, '', 'box', 'here:work')
  tab.handle({ type: 'available_commands_update', commands: [USAGE] })
  vi.mocked(svc.UsageHere).mockImplementation((async (_profile: string, command: string) => fixture(command === '/usage' ? 'usage-multi.txt' : 'usage-resets.txt')) as never)
  await tab.usage.load()
  expect(vi.mocked(svc.UsageHere).mock.calls).toEqual([
    ['work', '/usage'],
    ['work', '/usage reset'],
  ])
  expect(sent()).toEqual([])
  expect(tab.usage.data?.report.kind).toBe('providers')
  expect(tab.usage.data?.resets).toHaveLength(3)
})
