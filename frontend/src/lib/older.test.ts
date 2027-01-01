// The messages of before a compaction, loaded above the conversation from the session.
import { beforeEach, expect, test, vi } from 'vitest'
import { FakeSession } from './__fixtures__/fakeSession'
import { call, svc } from './bridge'
import { TabState } from './tab.svelte'
import { addNote, addShell, fromHistory, MARKER, prependEntries, settleShell, type FullEntry, type Msg } from './transcript'

let omp: FakeSession
/** how many entries omp gives in a page */
let size = 256
vi.mock('./bridge', () => ({
  call: vi.fn(),
  svc: { Messages: vi.fn(), Entries: vi.fn(), OlderEntries: vi.fn(), EntryPage: vi.fn(), SessionTitle: vi.fn(async () => ''), Changes: vi.fn(async () => null), ApprovalMode: vi.fn(async () => ({})), SavedSubagents: vi.fn(async () => []) },
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => false, i18n: { locale: 'en' } }))

beforeEach(() => {
  vi.clearAllMocks()
  omp = new FakeSession()
  size = 256
  vi.mocked(call).mockImplementation((async (_: string, command: string, params: any) =>
    command === 'get_state' ? { sessionFile: '/s/a.jsonl', sessionId: 's', isSettled: true } : command === 'new_session' ? { cancelled: false } : omp.call(command, params)) as never)
  vi.mocked(svc.Messages).mockImplementation((async () => structuredClone(omp.messages())) as never)
  vi.mocked(svc.Entries).mockImplementation((async (_: string, since: string) => ({ ...omp.since(since), paged: true })) as never)
  vi.mocked(svc.EntryPage).mockImplementation((async (_: string, before: string, want: string[]) => structuredClone(omp.page(before, want, size))) as never)
})

async function open(host = '') {
  const tab = new TabState('tab-1', '/w', { sessionFile: '/s/a.jsonl', sessionId: 's' }, '', host)
  await tab.loadHistory()
  return tab
}
function talk(name: string, n = 1) {
  for (let i = 1; i <= n; i++) {
    omp.say('user', `${name}${i}?`)
    omp.say('assistant', `${name}${i}.`)
  }
}
const said = (m: Msg) => (m.mark ? `-${m.mark.kind}-` : typeof m.content === 'string' ? m.content : m.content.map((b: any) => b.text ?? b.name).join())
const shown = (tab: TabState) => tab.transcript.messages.filter((m) => m.role !== 'toolResult').map(said)
const pages = () => vi.mocked(svc.EntryPage).mock.calls.length

test('two compactions: each page goes above with its dividers, and what omp kept is not repeated', async () => {
  talk('a')
  omp.compact()
  talk('b', 2)
  omp.compact(2)
  talk('c')
  size = 3
  const tab = await open()
  expect(shown(tab)).toEqual(['-compact-', 'b2?', 'b2.', 'c1?', 'c1.'])
  expect(tab.hasOlder).toBe(true)
  await tab.loadOlder()
  expect(shown(tab)).toEqual(['-compact-', 'b1?', 'b1.', '-compact-', 'b2?', 'b2.', 'c1?', 'c1.'])
  await tab.loadOlder()
  expect(shown(tab).slice(0, 3)).toEqual(['a1?', 'a1.', '-compact-'])
  expect([tab.hasOlder, tab.loadingOlder]).toEqual([false, false])
  tab.transcript.messages.forEach((m, i) => expect(tab.transcript.index[m.key]).toBe(i))
  // The tree finds them in the conversation.
  expect(tab.messageKeys().size).toBe(10)
})

test('a page with nothing of this branch is passed over', async () => {
  talk('a')
  const fork = omp.leaf
  talk('other', 5)
  omp.leaf = fork
  omp.compact()
  talk('b')
  size = 4
  const tab = await open()
  // The entry after the last of this branch is known: what the page before it has is of it.
  await tab.loadOlder()
  expect([shown(tab), pages()]).toEqual([['a1?', 'a1.', '-compact-', 'b1?', 'b1.'], 1])
  // When omp does not have it there, it goes on.
  const again = await open()
  vi.mocked(svc.EntryPage).mockImplementationOnce((async () => ({ entries: [], first: omp.entries[3].id, more: true, cut: false })) as never)
  await again.loadOlder()
  expect(shown(again).slice(0, 2)).toEqual(['a1?', 'a1.'])
  expect([pages(), again.hasOlder]).toEqual([3, false])
})

test('a page of tool results only goes on to the call; a call and its result in two pages are one card, done', async () => {
  omp.say('user', 'run it')
  omp.record({ role: 'assistant', content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } }], stopReason: 'toolUse' })
  omp.record({ role: 'toolResult', toolCallId: 'c1', toolName: 'bash', content: [{ type: 'text', text: 'a.txt' }] })
  omp.compact()
  talk('b')
  size = 1
  const tab = await open()
  await tab.loadOlder()
  expect(shown(tab).slice(0, 2)).toEqual(['bash', '-compact-'])
  expect(tab.transcript.tools.c1).toMatchObject({ name: 'bash', args: { command: 'ls' }, status: 'done', result: { content: [{ text: 'a.txt' }] } })
  // Kept by omp without the call, the result waits for it too.
  omp = new FakeSession()
  omp.record({ role: 'assistant', content: [{ type: 'toolCall', id: 'c2', name: 'read', arguments: { path: 'x' } }], stopReason: 'toolUse' })
  omp.record({ role: 'toolResult', toolCallId: 'c2', toolName: 'read', content: [{ type: 'text', text: 'no' }], isError: true })
  omp.compact(1)
  const kept = await open()
  await kept.loadOlder()
  expect(kept.transcript.tools.c2).toMatchObject({ args: { path: 'x' }, status: 'error' })
})

test('the subagents of a call of before come with it, with how omp told later that they ended', async () => {
  omp.record({ role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'task', arguments: {} }], stopReason: 'toolUse' })
  omp.record({ role: 'toolResult', toolCallId: 't1', toolName: 'task', content: [], details: { async: { state: 'running', type: 'task' }, progress: [{ id: 'Ann', agent: 'scout', assignment: 'look', status: 'running' }] } })
  omp.compact()
  omp.record({ role: 'custom', customType: 'async-result', content: '', details: { jobs: [{ jobId: 'Ann', agentId: 'Ann', type: 'task', status: 'completed', durationMs: 5 }] } })
  const tab = await open()
  await tab.loadOlder()
  expect(tab.subagents.byId.Ann).toMatchObject({ agent: 'scout', assignment: 'look', parentToolCallId: 't1', status: 'completed' })
})

test.each([
  ['another conversation', (tab: TabState) => tab.newSession()],
  ['a move in the tree', (tab: TabState) => tab.moveTo(omp.entries[0].id)],
  ['a compaction', async (tab: TabState) => tab.handle({ type: 'auto_compaction_start' })],
])('what comes after %s is dropped', async (_, change) => {
  talk('a')
  omp.compact()
  talk('b')
  const tab = await open()
  let come = () => {}
  vi.mocked(svc.EntryPage).mockImplementationOnce(((_: string, before: string, want: string[]) => new Promise((go) => (come = () => go(omp.page(before, want))))) as never)
  const load = tab.loadOlder()
  await vi.waitFor(() => expect(pages()).toBe(1))
  expect(tab.loadingOlder).toBe(true)
  await change(tab)
  const now = shown(tab)
  come()
  expect(await load).toBe(false)
  expect([shown(tab), tab.loadingOlder, tab.toasts.length]).toEqual([now, false, 0])
})

test('an entry omp had to cut shows what came of it, and says so', async () => {
  omp.say('user', 'big')
  const big = omp.record({ role: 'assistant', content: [{ type: 'text', text: 'start' }] })
  omp.compact()
  const tab = await open()
  const lost = { id: big, type: 'message', timestamp: '2026-01-01T00:00:00Z' }
  const cut = { ...lost, message: { role: 'assistant', content: [{ type: 'text', text: 'start\n…[9 chars elided]' }, { type: 'image', data: 'AA…' }, { type: 'toolCall', id: 'c', name: 'edit', arguments: { path: 'x', edits: ['…[3 items elided]'] } }, '…[2 items elided]'] } }
  for (const entry of [cut, lost]) {
    vi.mocked(svc.EntryPage).mockImplementationOnce((async () => ({ entries: [entry], first: big, more: true, cut: true })) as never)
    const t = await open()
    await t.loadOlder(big)
    const m = t.transcript.messages[0]
    expect([m.cut, m.entry]).toEqual([true, big])
    if (entry === cut) expect(m.content).toEqual([cut.message.content[0], { type: 'toolCall', id: 'c', name: 'edit', arguments: { path: 'x' } }])
  }
  expect(tab.hasOlder).toBe(true)
})

test('with an omp that gives no pages there is nothing to load', async () => {
  talk('a')
  omp.compact()
  talk('b')
  vi.mocked(svc.Entries).mockImplementation((async (_: string, since: string) => omp.since(since)) as never)
  const tab = await open()
  expect([tab.hasOlder, await tab.loadOlder(), pages()]).toEqual([false, false, 0])
})

test('a failure is told, and asking again works', async () => {
  talk('a')
  omp.compact()
  const tab = await open()
  vi.mocked(svc.EntryPage).mockRejectedValueOnce(new Error('gone'))
  expect(await tab.loadOlder()).toBe(false)
  expect([tab.toasts.map((x) => x.text), tab.loadingOlder]).toEqual([['older.failed'], false])
  expect(await tab.loadOlder()).toBe(true)
})

test('an edit given up after loading does not bring the messages loaded to its end', async () => {
  talk('a')
  omp.compact()
  talk('b')
  const tab = await open()
  await tab.loadOlder()
  await tab.edit(tab.transcript.messages.find((m) => said(m) === 'b1?')!)
  await tab.cancelEdit()
  expect(shown(tab)).toEqual(['-compact-', 'b1?', 'b1.'])
})

test('on another machine the conversation shows with the last entries read, and the others come after', async () => {
  talk('a', 3)
  omp.compact()
  talk('b')
  const all = omp.since('')
  vi.mocked(svc.Entries).mockImplementation((async () => ({ leafId: all.leafId, entries: all.entries.slice(-3), paged: true, more: true })) as never)
  const steps: (() => void)[] = []
  vi.mocked(svc.OlderEntries).mockImplementation(((_: string, before: string) =>
    new Promise((go) => {
      const end = all.entries.findIndex((e) => e.id === before)
      steps.push(() => go({ entries: all.entries.slice(Math.max(0, end - 2), end), more: end > 2 }))
    })) as never)
  const tab = await open('box')
  expect(shown(tab)).toEqual(['-compact-', 'b1?', 'b1.'])
  expect([tab.entriesMore, tab.hasOlder]).toEqual([true, true])
  // Asked for before the tree has them, they wait for it.
  const load = tab.loadOlder()
  for (let i = 0; i < 3; i++) {
    await vi.waitFor(() => expect(steps).toHaveLength(i + 1))
    steps[i]()
  }
  expect(await load).toBe(true)
  await vi.waitFor(() => expect(tab.entriesMore).toBe(false))
  expect(tab.entries.map((e) => e.id)).toEqual(all.entries.map((e) => e.id))
  while (tab.hasOlder) await tab.loadOlder()
  expect(shown(tab).slice(0, 2)).toEqual(['a1?', 'a1.'])
  expect(shown(tab)).toHaveLength(9)
})

test('after a /clear with nothing said since, the divider comes with what was before, and a note of ours changes nothing', async () => {
  talk('a')
  omp.clear()
  const tab = await open()
  addNote(tab.transcript, 'info', 'restarted')
  expect([shown(tab), tab.hasOlder]).toEqual([['restarted'], true])
  expect(tab.nearOlder.size).toBe(3)
  await tab.loadOlder()
  expect(shown(tab)).toEqual(['a1?', 'a1.', '-clear-', 'restarted'])
  expect(tab.hasOlder).toBe(false)
})

test('a shell command that starts a conversation here is not taken for one of before', async () => {
  const tab = await open()
  settleShell(tab.transcript, addShell(tab.transcript, 'ls', false), { output: 'a', exitCode: 0 })
  omp.record({ role: 'bashExecution', command: 'ls', output: 'a' })
  talk('a')
  tab.transcript.messages.push(...fromHistory(omp.messages().slice(1)).messages)
  await tab.loadEntries()
  expect(tab.hasOlder).toBe(false)
})

test('a new conversation takes nothing of the first entries of the one left', async () => {
  talk('a', 3)
  const all = omp.since('')
  vi.mocked(svc.Entries).mockResolvedValueOnce({ leafId: all.leafId, entries: all.entries.slice(-2), paged: true, more: true } as never)
  let come = () => {}
  vi.mocked(svc.OlderEntries).mockImplementation((() => new Promise((go) => (come = () => go({ entries: all.entries.slice(0, 4), more: true })))) as never)
  const tab = await open('box')
  await vi.waitFor(() => expect(svc.OlderEntries).toHaveBeenCalled())
  vi.mocked(svc.Entries).mockRejectedValue(new Error('gone'))
  await tab.newSession()
  come()
  await new Promise((r) => setTimeout(r))
  expect([tab.entries, tab.entriesMore]).toEqual([[], false])
})

test('a compaction omp made twice, or told of by itself, has one divider', () => {
  const at = (id: string, type: string, rest: object = {}): FullEntry => ({ id, type, timestamp: `2026-01-01T00:00:0${id}Z`, ...rest })
  const marker = at('5', 'custom_message', { customType: MARKER, display: true, content: '', details: { method: 'soft', tokensBefore: 9 } })
  const t = fromHistory([])
  prependEntries(t, [marker, at('6', 'message', { message: { role: 'user', content: 'hi', timestamp: 6 } })])
  expect(t.messages.map(said)).toEqual(['-compact-', 'hi'])
  prependEntries(t, [
    at('1', 'compaction', { method: 'snapcompact', firstKeptEntryId: 'x' }),
    at('2', 'compaction', { method: 'snapcompact', firstKeptEntryId: 'x', parentId: '1' }),
    at('3', 'compaction', { method: 'soft' }),
    at('4', 'custom_message', { customType: 'eval-state', display: false, content: 'x' }),
  ])
  expect(t.messages.map((m) => m.entry)).toEqual(['2', '3', '4', '6'])
  t.messages.forEach((m, i) => expect(t.index[m.key]).toBe(i))
})
