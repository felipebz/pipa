import { beforeEach, describe, expect, test, vi } from 'vitest'
import { recording } from './__fixtures__/recordings'
import { call } from './bridge'
import { contentText } from './format'
import { guidedGoalCommand } from './guidedGoal'
import { searchText } from './search'
import { TabState } from './tab.svelte'
import { fromHistory } from './transcript'
import { typedPrompt } from './typedPrompt'

vi.mock('./bridge', () => ({ call: vi.fn(async () => null), svc: {}, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))
vi.mock('./i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

beforeEach(() => vi.clearAllMocks())

/** The prompt omp made of `/guided-goal <IDEA>`, as it recorded it. */
const IDEA = 'Accept trailing commas in the parser:\n\n- in `lists`\n- in maps'
const messages = recording('reopen-guided-goal').find((l) => l.pipa === 'response' && l.command === 'get_messages')!.data as { role: string; content: unknown }[]
const KICKOFF = contentText(messages.find((m) => m.role === 'user')!.content)
const withIdea = (idea: string) => KICKOFF.replace(IDEA, () => idea)
/** Without an idea omp says so in place of it. */
const BARE = KICKOFF.replace(/Rough idea[\s\S]*<\/rough-goal>/, 'No objective stated — ask what user wants to achieve.')

describe('the command and the prompt omp makes of it', () => {
  test('the recording has the instructions, so what follows means something', () => {
    expect(KICKOFF).toContain('interview in normal conversation')
    expect(BARE).not.toContain('rough-goal')
  })

  test('the command with the idea, all its lines, and without one', () => {
    expect(guidedGoalCommand('  ship it\n\n- a\n- b \n')).toBe('/guided-goal ship it\n\n- a\n- b')
    expect(guidedGoalCommand('')).toBe('/guided-goal')
    expect(guidedGoalCommand(' \n ')).toBe('/guided-goal')
  })

  test('the prompt reads back as the command, whatever the idea holds', () => {
    expect(typedPrompt(KICKOFF)).toBe(`/guided-goal ${IDEA}`)
    expect(typedPrompt(BARE)).toBe('/guided-goal')
    const tricky = 'keep $& and <rough-goal>\nthis\n</rough-goal>\nand `op: "create"`'
    expect(typedPrompt(withIdea(tricky))).toBe(`/guided-goal ${tricky}`)
  })

  test("any other prompt stays as it is, one that quotes the command's name too", () => {
    for (const text of ['Ship it', '/guided-goal ship it', '`/guided-goal`: what does it do?', `Explain this:\n${KICKOFF}`]) expect(typedPrompt(text)).toBe(text)
  })
})

describe('in the conversation', () => {
  test("started in omp's terminal, which hides the prompt, it shows as the command too", () => {
    const t = fromHistory([{ role: 'developer', content: [{ type: 'text', text: KICKOFF }], attribution: 'agent', synthetic: true, timestamp: 1 }, { role: 'developer', content: 'Something else', timestamp: 2 }])
    expect(t.messages[0]).toMatchObject({ role: 'command', command: `/guided-goal ${IDEA}`, content: '' })
    expect(searchText(t.messages[0])).toBe(`/guided-goal ${IDEA}`)
    expect(t.messages[1]).toMatchObject({ role: 'developer', content: 'Something else' })
  })

  test('images sent with it stay', () => {
    const t = fromHistory([{ role: 'user', content: [{ type: 'text', text: KICKOFF }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], timestamp: 1 }])
    expect(t.messages[0].content).toEqual([{ type: 'text', text: `/guided-goal ${IDEA}` }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }])
  })
})

describe('starting it from the Mode menu', () => {
  const OFFERED = [{ name: 'guided-goal' }]
  function tabWith(commands: unknown[] = OFFERED, state: Record<string, unknown> = {}) {
    const tab = new TabState('tab-1', '/w', state)
    tab.handle({ type: 'available_commands_update', commands })
    return tab
  }
  const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => c[2])
  /** omp answers the command: undefined for a prompt on its way to the agent */
  const answers = (data: unknown) => vi.mocked(call).mockImplementation(async (_id, command) => (command === 'prompt' ? data : null))
  const GOAL = { id: 'g1', objective: 'Ship it', tokensUsed: 10, timeUsedSeconds: 1 }

  test('sends the command, with the idea or alone, as a prompt; the reply is on its way', async () => {
    answers(null)
    const tab = tabWith()
    expect(await tab.guideGoal(' Fix it:\n- a\n- b ')).toBe(true)
    expect([tab.busy, tab.goalBusy, tab.toasts.length]).toEqual([true, false, 0])
    tab.busy = false
    expect(await tab.guideGoal('')).toBe(true)
    expect(sent()).toEqual([{ message: '/guided-goal Fix it:\n- a\n- b' }, { message: '/guided-goal' }])
    // Its answer is the conversation's: a command's output that comes later is not taken for it.
    tab.handle({ type: 'command_output', text: 'later' })
    expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'command', content: 'later' })
  })

  test('during a reply it waits behind it, not in the middle of it', async () => {
    answers(null)
    const tab = tabWith()
    tab.handle({ type: 'agent_start' })
    expect(await tab.guideGoal('Fix it')).toBe(true)
    expect(sent()).toEqual([{ message: '/guided-goal Fix it', streamingBehavior: 'followUp' }])
  })

  test("a refusal is a toast with omp's words, and leaves nothing in the conversation", async () => {
    const tab = tabWith()
    vi.mocked(call).mockImplementation(async (_id, command) => {
      if (command !== 'prompt') return null
      tab.handle({ type: 'command_output', text: 'The previous goal is still finishing. Try again when the current turn ends.' })
      return { agentInvoked: false }
    })
    expect(await tab.guideGoal('Fix it')).toBe(false)
    expect(tab.toasts.map((x) => x.text)).toEqual(['goal.failed(The previous goal is still finishing. Try again when the current turn ends.)'])
    expect(tab.transcript.messages).toEqual([])
    expect(tab.goalBusy).toBe(false)
  })

  test('not offered, or with a goal, in plan mode or without omp: nothing is sent', async () => {
    const goal = (status: string, enabled: boolean) => ({ goal: { enabled, mode: 'active', goal: { ...GOAL, status } } })
    const closed = tabWith()
    closed.closed = 'gone'
    const blocked = [tabWith([{ name: 'goal' }]), tabWith(OFFERED, goal('active', true)), tabWith(OFFERED, goal('paused', false)), tabWith(OFFERED, { planModeEnabled: true }), closed]
    vi.clearAllMocks()
    for (const tab of blocked) expect(await tab.guideGoal('Fix it')).toBe(false)
    expect(sent()).toEqual([])
    expect(blocked.map((t) => t.goalBlock)).toEqual([null, 'goal.exists', 'goal.exists', 'goal.plan', 'goal.closed'])
  })

  test('taken back from the queue, it comes to the composer as it was typed', async () => {
    const tab = tabWith()
    vi.mocked(call).mockImplementation(async (_id, command) => (command === 'abort_and_restore_queue' ? { steering: [], followUp: [{ text: KICKOFF }] } : null))
    const restore = vi.spyOn(tab.draft, 'restore')
    await tab.abort()
    expect(restore.mock.calls[0][0]).toEqual([`/guided-goal ${IDEA}`])
  })

  test('edited from the conversation, too', async () => {
    const tab = tabWith()
    vi.mocked(call).mockImplementation(async (_id, command) => (command === 'navigate_tree' ? { editorText: KICKOFF } : null))
    expect((await tab.navigate('e1'))?.editorText).toBe(`/guided-goal ${IDEA}`)
  })
})
