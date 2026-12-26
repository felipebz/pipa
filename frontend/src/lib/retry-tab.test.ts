import { beforeEach, expect, test, vi } from 'vitest'
import { call, svc } from './bridge'
import { SessionTree, type Entry } from './branches'
import { TabState } from './tab.svelte'

vi.mock('./bridge', () => ({
  call: vi.fn(),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  svc: { Messages: vi.fn(), Entries: vi.fn(), ApprovalMode: vi.fn(async () => ({})), SessionTitle: vi.fn(async () => '') },
}))
vi.mock('./i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))

const LOST = 'Previous OMP process exited before this tool returned; its outcome is unknown.'
/** Entries as omp 19.8.14 leaves them after a resume, oldest first: role, why it is open, calls. */
const chain = (...of: [string, string?, number?][]): Entry[] =>
  of.map(([role, open, calls], i) => ({ id: `e${i}`, parentId: i ? `e${i - 1}` : undefined, type: 'message', time: `${i}`, role, msgTime: i, open, calls }))
const tree = (entries: Entry[]) => new SessionTree(entries, entries.at(-1)!.id)

test.each<[string, boolean, Entry[]]>([
  ['during the text', true, chain(['user'], ['assistant', 'cut'])],
  ['after tools that ended', true, chain(['user'], ['assistant', 'tool', 1], ['toolResult'], ['assistant', 'cut'])],
  ['during a command', true, chain(['user'], ['assistant', 'tool', 1], ['toolResult', 'lost'], ['assistant', 'cut'])],
  ['during a batch, one done', true, chain(['user'], ['assistant', 'tool', 2], ['toolResult'], ['toolResult', 'lost'], ['assistant', 'cut'])],
  // omp killed: nothing closed the turn, and /retry finds nothing.
  ['killed during the text', false, chain(['user'])],
  ['killed during a command', false, chain(['user'], ['assistant', 'tool', 1])],
  // Closed by a switch_session: /retry says it retries, and does nothing.
  ['a call without a result', false, chain(['user'], ['assistant', 'tool', 1], ['assistant', 'cut'])],
  ['a batch missing one', false, chain(['user'], ['assistant', 'tool', 2], ['toolResult'], ['assistant', 'cut'])],
  ['a turn that ended', false, chain(['user'], ['assistant'])],
  ['a conversation that went on', false, chain(['user'], ['assistant', 'cut'], ['user'], ['assistant'])],
])('omp can try again a turn cut %s: %s', (_, want, entries) => {
  expect(tree(entries).retryable()).toBe(want)
})

// As a user's stop: only who saw the reply running when omp ended can tell.
test('a turn omp recorded as stopped while it ended', () => {
  const stopped = tree(chain(['user'], ['assistant', 'tool', 1], ['toolResult'], ['assistant', 'aborted']))
  expect([stopped.retryable(), stopped.closedCut(), stopped.cut()]).toEqual([false, false, null])
  expect([stopped.retryable(true), stopped.closedCut(true), stopped.cut(true)]).toEqual([true, true, 'reply'])
})

const user = { role: 'user', content: [{ type: 'text', text: 'go' }], timestamp: 0 }
const batch = {
  role: 'assistant',
  timestamp: 1,
  stopReason: 'toolUse',
  content: [
    { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'make build' } },
    { type: 'toolCall', id: 'c2', name: 'bash', arguments: { command: 'make\n  deploy' } },
  ],
}
const result = (id: string, text: string, isError = false) => ({ role: 'toolResult', toolCallId: id, toolName: 'bash', content: [{ type: 'text', text }], isError, timestamp: 2 })
const CUT = chain(['user'], ['assistant', 'tool', 2], ['toolResult'], ['toolResult', 'lost'], ['assistant', 'cut'])

const session = { messages: [] as unknown[], entries: [] as Entry[] }
let answer: (tab: TabState) => unknown
let tab: TabState
beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(session, { messages: [user, batch, result('c1', 'built'), result('c2', LOST, true)], entries: CUT })
  vi.mocked(svc.Messages).mockImplementation((async () => session.messages) as never)
  vi.mocked(svc.Entries).mockImplementation((async () => ({ entries: session.entries, leafId: session.entries.at(-1)?.id ?? '' })) as never)
  answer = () => ({ agentInvoked: true })
  vi.mocked(call).mockImplementation((async (_id: string, command: string, params?: { message?: string }) => {
    if (command === 'prompt' && params?.message === '/retry') return answer(tab)
    if (command === 'get_state') return { isStreaming: false, isSettled: true }
    if (command === 'navigate_tree') return {}
    return command === 'prompt' ? { agentInvoked: true } : undefined
  }) as never)
  tab = new TabState('tab-1', '/w', {})
})
const restart = async () => {
  tab.handle({ type: 'agent_start' })
  tab.onRestarting(1, 3, 'omp exited: signal: terminated')
  await tab.onRestarted({}, false)
}
const retries = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => c[2])
const note = () => tab.transcript.messages.find((m) => m.key === tab.retryNote)

test('a restart that cut a reply offers to try again, names the tool left without an answer, and sends nothing', async () => {
  await restart()
  expect(note()).toBe(tab.transcript.messages.at(-1))
  expect(note()!.content).toBe('tab.restartedLost\n\ncut.tools 1\nbash: make deploy\ncut.again 1')
  expect(retries()).toEqual([])

  await tab.retryTurn()
  expect(retries()).toEqual([{ message: '/retry' }])
  expect(tab.busy).toBe(true)
  tab.handle({ type: 'agent_start' })
  expect(tab.retryNote).toBeNull()
  // The turn runs: a second click has nothing to do.
  await tab.retryTurn()
  expect(retries()).toHaveLength(1)
})

test('a restart that plan mode did not come back from says so last, and sends nothing', async () => {
  tab.handle({ type: 'agent_start' })
  tab.onRestarting(1, 3, 'omp exited: signal: terminated')
  await tab.onRestarted({}, false, 'Plan mode is disabled.')
  expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'error', content: 'plan.lost\n\nPlan mode is disabled.' })
  expect(retries()).toEqual([])
})

test('an omp that stopped the reply as it ended: the tool it stopped is named, one that ended before is not', async () => {
  Object.assign(session, { messages: [user, batch, result('c1', 'built'), result('c2', '[aborted]', true)], entries: chain(['user'], ['assistant', 'tool', 2], ['toolResult'], ['toolResult'], ['assistant', 'aborted']) })
  tab.handle({ type: 'agent_start' })
  tab.handle({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'make build' } })
  tab.handle({ type: 'tool_execution_start', toolCallId: 'c2', toolName: 'bash', args: { command: 'make deploy' } })
  tab.onRestarting(1, 3, 'omp exited')
  await tab.onRestarted({}, false)
  expect(note()!.content).toBe('tab.restartedLost\n\ncut.tools 1\nbash: make deploy\ncut.again 1')

  // Reopened, it may be the user who stopped it.
  tab = new TabState('tab-1', '/w', {})
  await tab.loadHistory()
  tab.noteReopened()
  expect(tab.retryNote).toBeNull()
})

test('without a turn omp can try again, the note offers nothing', async () => {
  Object.assign(session, { messages: [user], entries: chain(['user']) })
  await restart()
  expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'error', content: 'tab.restartedLost' })
  expect(tab.retryNote).toBeNull()
})

test('omp has nothing to retry: it says so in the language of the app, and the offer goes', async () => {
  await restart()
  answer = (tab) => {
    tab.handle({ type: 'command_output', text: 'Nothing to retry.' })
    return { agentInvoked: false }
  }
  await tab.retryTurn()
  expect(tab.retryNote).toBeNull()
  expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'info', content: 'cut.nothing' })
  await vi.waitFor(() => expect(tab.busy).toBe(false))
})

test('a retry that could not be sent can be asked for again', async () => {
  await restart()
  answer = () => {
    throw new Error('broken pipe')
  }
  await tab.retryTurn()
  expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'error', content: 'broken pipe' })
  expect(tab.retryNote).not.toBeNull()
})

test('the offer goes with a new message and with a move to another branch', async () => {
  await restart()
  await tab.send('something else')
  tab.handle({ type: 'agent_start' })
  expect(tab.retryNote).toBeNull()

  tab = new TabState('tab-1', '/w', {})
  await restart()
  await vi.waitFor(() => expect(tab.branchBlock).toBeNull())
  expect(tab.retryNote).not.toBeNull()
  session.entries = chain(['user'], ['assistant'])
  await tab.navigate('e1')
  expect(tab.retryNote).toBeNull()
})

test('a conversation reopened says it was cut short only once omp closed the turn: before, another omp may be on it', async () => {
  await tab.loadHistory()
  tab.noteReopened()
  expect(note()!.content).toBe('cut.reopened\n\ncut.tools 1\nbash: make deploy\ncut.again 1')

  tab = new TabState('tab-1', '/w', {})
  Object.assign(session, { messages: [user, batch], entries: chain(['user'], ['assistant', 'tool', 2]) })
  await tab.loadHistory()
  tab.noteReopened()
  expect(tab.transcript.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
})

test('a restart for something else, before the user tried again, keeps the offer', async () => {
  await restart()
  tab.onRestarting(1, 3, '')
  await tab.onRestarted({}, false)
  expect(tab.transcript.messages.slice(-2).map((m) => m.content.split('\n')[0])).toEqual(['tab.restarted', 'cut.reopened'])
  expect(note()).toBe(tab.transcript.messages.at(-1))
})

test('what a command had printed stays, though omp gives its result as unknown', async () => {
  tab.handle({ type: 'agent_start' })
  tab.handle({ type: 'message_start', message: user })
  tab.handle({ type: 'message_end', message: user })
  tab.handle({ type: 'message_start', message: batch })
  tab.handle({ type: 'message_end', message: batch })
  tab.handle({ type: 'tool_execution_start', toolCallId: 'c2', toolName: 'bash', args: { command: 'make deploy' } })
  tab.handle({ type: 'tool_execution_update', toolCallId: 'c2', partialResult: { content: [{ type: 'text', text: 'uploading' }] } })
  tab.onRestarting(1, 3, 'omp exited')
  await tab.onRestarted({}, false)
  expect(tab.transcript.tools.c2).toMatchObject({ status: 'error', partial: { content: [{ text: 'uploading' }] } })
  expect(note()!.content).toContain('bash: make deploy')
})
