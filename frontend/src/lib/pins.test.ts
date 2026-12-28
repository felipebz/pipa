import { beforeEach, describe, expect, test, vi } from 'vitest'
import { FakeSession } from './__fixtures__/fakeSession'
import { call, svc } from './bridge'
import { headline } from './markdown'
import { TabState } from './tab.svelte'

let omp: FakeSession
vi.mock('./bridge', () => ({
  call: vi.fn(),
  svc: { Messages: vi.fn(), Entries: vi.fn(), EntryText: vi.fn(), SessionTitle: vi.fn(async () => ''), Changes: vi.fn(async () => null), ApprovalMode: vi.fn(async () => ({})), WakeTab: vi.fn(async () => {}), ForkTab: vi.fn() },
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => false, i18n: { locale: 'en' } }))

const PLAN = '# The plan\n\n1. One\n2. Two\n\n' + 'Details of it. '.repeat(40)

beforeEach(() => {
  vi.clearAllMocks()
  omp = new FakeSession()
  vi.mocked(call).mockImplementation((async (_: string, command: string, params: any) =>
    command === 'get_state' ? { sessionFile: '/s/a.jsonl', sessionId: 's', isSettled: true } : omp.call(command, params)) as never)
  vi.mocked(svc.Messages).mockImplementation((async () => omp.messages()) as never)
  vi.mocked(svc.Entries).mockImplementation((async (_: string, since: string) => omp.since(since)) as never)
  vi.mocked(svc.EntryText).mockImplementation((async (_: string, id: string) => [omp.get(id)!.full]) as never)
})

async function open() {
  const tab = new TabState('tab-1', '/w', { sessionFile: '/s/a.jsonl', sessionId: 's' })
  await tab.loadHistory()
  return tab
}
const labels = (tab: TabState) => tab.pins.map((p) => `${p.id} ${p.label}`)
/** The tree as the user sees it: its rows, the current one marked. */
const seen = (tab: TabState) => tab.tree.rows().map((r) => `${r.depth}${r.start ? '↳' : ' '}${r.active ? '•' : ' '}${r.text.slice(0, 12)}${r.leaf ? ' *' : ''}`)
const users = (tab: TabState) => tab.transcript.messages.filter((m) => m.role === 'user').map((m) => m.content)

test('a reply pinned is named after its heading; unpinned, no label is left', async () => {
  omp.say('user', 'plan it')
  const plan = omp.say('assistant', PLAN)
  const tab = await open()
  tab.side = 'pins'
  await tab.pin(plan, PLAN)
  expect(labels(tab)).toEqual([`${plan} The plan`])
  await tab.unpin(plan)
  expect(call).toHaveBeenLastCalledWith('tab-1', 'set_label', { entryId: plan })
  expect(tab.pins).toEqual([])
  expect(tab.side).toBeNull()
})

test('pinned while another reply runs, nothing else changes; the label is there as the conversation opens again', async () => {
  omp.say('user', 'plan it')
  const plan = omp.say('assistant', PLAN)
  const tab = await open()
  tab.handle({ type: 'agent_start' })
  omp.say('user', 'phase 1')
  await tab.pin(plan, PLAN)
  omp.say('assistant', 'Phase 1 done.')
  expect([tab.working, tab.toasts.length]).toEqual([true, 0])
  omp.reopen()
  const again = await open()
  expect(labels(again)).toEqual([`${plan} The plan`])
  expect(users(again)).toEqual(['plan it', 'phase 1'])
  expect(again.tree.siblings(again.tree.entryOf(again.transcript.messages[2])!)).toMatchObject({ index: 0, ids: [expect.any(String)] })
})

test('a write omp refuses is told, and pins nothing', async () => {
  omp.say('user', 'plan it')
  const plan = omp.say('assistant', PLAN)
  const tab = await open()
  vi.mocked(call).mockRejectedValueOnce(new Error('disk full'))
  await tab.pin(plan, PLAN)
  expect(tab.pins).toEqual([])
  expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['error', 'pins.pinFailed']])
  expect(tab.pinning).toBe(false)
})

test('in a tab that sleeps, the pin waits for its omp, and is written once', async () => {
  omp.say('user', 'plan it')
  const plan = omp.say('assistant', PLAN)
  const tab = await open()
  tab.onSlept()
  const pinned = tab.pin(plan, PLAN)
  await Promise.resolve()
  expect(svc.WakeTab).toHaveBeenCalledTimes(1)
  const written = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'set_label').length
  expect(written()).toBe(0)
  await tab.onWoke({ sessionFile: '/s/a.jsonl', sessionId: 's' }, false, false)
  await pinned
  expect(written()).toBe(1)
  expect(labels(tab)).toEqual([`${plan} The plan`])
})

test('after a compaction the pinned one is read whole, once, and has no message to go to', async () => {
  omp.say('user', 'plan it')
  const plan = omp.say('assistant', PLAN)
  let tab = await open()
  await tab.pin(plan, PLAN)
  expect(tab.messageOf(plan)?.role).toBe('assistant')
  omp.compact()
  omp.say('user', 'phase 1')
  tab = await open()
  expect(users(tab)).toEqual(['phase 1'])
  expect(svc.EntryText).not.toHaveBeenCalled()
  expect(await tab.entryText(plan)).toEqual([PLAN])
  await tab.entryText(plan)
  // The entry before it is where omp starts looking, for a session that is not in a file here.
  expect(vi.mocked(svc.EntryText).mock.calls).toEqual([['tab-1', plan, 'e1']])
  expect(tab.messageOf(plan)).toBeUndefined()
  expect(tab.tree.onPath(plan)).toBe(true)
})

test('a text that could not be read is asked for again', async () => {
  omp.say('user', 'plan it')
  const plan = omp.say('assistant', PLAN)
  const tab = await open()
  vi.mocked(svc.EntryText).mockRejectedValueOnce(new Error('gone'))
  await expect(tab.entryText(plan)).rejects.toThrow('gone')
  expect(await tab.entryText(plan)).toEqual([PLAN])
})

test("the terminal's labels are pins too, a prompt's included; one on an entry without text is none", async () => {
  const ask = omp.say('user', 'plan it')
  const empty = omp.say('assistant', '')
  omp.call('set_label', { entryId: ask, label: 'start' })
  omp.call('set_label', { entryId: empty, label: 'nothing' })
  expect(labels(await open())).toEqual([`${ask} start`])
})

describe('a pin moves nothing', () => {
  /** plan it → the plan → [phase 1 → done 1, phase 2 → done 2], now on the second. */
  async function branched() {
    omp.say('user', 'plan it')
    const plan = omp.say('assistant', PLAN)
    const one = omp.say('user', 'phase 1')
    const doneOne = omp.say('assistant', 'done 1')
    omp.leaf = plan
    const two = omp.say('user', 'phase 2')
    const doneTwo = omp.say('assistant', 'done 2')
    return { tab: await open(), plan, one, doneOne, two, doneTwo }
  }

  test('the current point, the rows and the place a copy is cut are the same', async () => {
    const { tab, plan, doneOne, doneTwo } = await branched()
    const before = [seen(tab), tab.tree.tip, tab.tree.leafId]
    await tab.pin(plan, PLAN)
    await tab.pin(doneOne, 'done 1')
    expect([seen(tab), tab.tree.tip, tab.tree.leafId]).toEqual(before)
    expect(tab.tree.leafId).toBe(doneTwo)
    // What omp goes back to after a copy is its own leaf, the label.
    vi.mocked(svc.ForkTab).mockResolvedValue({ file: '/s/copy.jsonl' } as never)
    await tab.forkAt(doneTwo)
    expect(svc.ForkTab).toHaveBeenCalledWith('tab-1', doneTwo, omp.leaf)
  })

  test('on another machine, a copy that would lose what came before a pin is refused, and says so', async () => {
    const { plan, two, doneTwo } = await branched()
    const tab = new TabState('tab-1', '/w', {}, '', 'box')
    await tab.loadHistory()
    vi.mocked(svc.ForkTab).mockResolvedValue({ file: '/s/copy.jsonl' } as never)
    await tab.pin(plan, PLAN)
    expect(await tab.forkAt(doneTwo)).not.toBeNull()
    omp.say('user', 'phase 3')
    const three = omp.say('assistant', 'done 3')
    await tab.loadHistory()
    expect(await tab.forkAt(three)).toBeNull()
    expect(svc.ForkTab).toHaveBeenCalledTimes(1)
    expect(tab.toasts.at(-1)?.text).toBe('branch.copyPinned')
    // Before the label, the copy is whole.
    expect(await tab.forkAt(two)).not.toBeNull()
  })

  test('pinned at a point left behind, no new branch shows there', async () => {
    const { tab, plan } = await branched()
    await tab.moveTo(plan)
    const before = seen(tab)
    await tab.pin(plan, PLAN)
    expect(seen(tab)).toEqual(before)
    expect(before.filter((r) => r.endsWith('*'))).toHaveLength(1)
    // What is said next is one more branch at the plan, as it would be without the label.
    const three = omp.say('user', 'phase 3')
    await tab.loadEntries()
    expect(tab.tree.siblings(three).ids).toHaveLength(3)
  })

  test('switching branches lands on their real end, not on a newer label', async () => {
    const { tab, plan, one, doneOne, two, doneTwo } = await branched()
    await tab.pin(plan, PLAN)
    await tab.switchBranch(one)
    expect([omp.leaf, users(tab)]).toEqual([doneOne, ['plan it', 'phase 1']])
    // A label at the plan itself, newer than both ends.
    await tab.moveTo(plan)
    await tab.pin(doneTwo, 'done 2')
    await tab.switchBranch(two)
    expect([omp.leaf, users(tab)]).toEqual([doneTwo, ['plan it', 'phase 2']])
    expect(tab.tree.branchLeaf(omp.entries[0].id)).toBe(doneTwo)
  })

  test('going to the current point stays there, with nothing to summarize', async () => {
    const { tab, plan, doneTwo } = await branched()
    await tab.pin(plan, PLAN)
    const leaf = omp.leaf
    await tab.moveTo(doneTwo, true)
    expect(call).toHaveBeenCalledWith('tab-1', 'navigate_tree', { entryId: leaf, summarize: true })
    expect(omp.leaf).toBe(leaf)
  })

  test('a message edited and given up is back where it was, pinned or not meanwhile', async () => {
    const { tab, plan, doneTwo } = await branched()
    await tab.pin(plan, PLAN)
    await tab.edit(tab.transcript.messages.find((m) => m.content === 'phase 2')!)
    expect(users(tab)).toEqual(['plan it'])
    await tab.unpin(plan)
    await tab.cancelEdit()
    expect(users(tab)).toEqual(['plan it', 'phase 2'])
    expect(tab.tree.leafId).toBe(doneTwo)
  })

  test('the conversation opens again at the point it was, a prompt never answered included', async () => {
    const { tab, one, plan } = await branched()
    await tab.switchBranch(one)
    omp.say('user', 'and then?')
    await tab.loadHistory()
    const before = seen(tab)
    await tab.pin(plan, PLAN)
    omp.reopen()
    const again = await open()
    expect(seen(again)).toEqual(before)
    expect(users(again)).toEqual(['plan it', 'phase 1', 'and then?'])
  })
})

test.each([
  ['# The *plan* for `retry.go`\n\ntext', 'The plan for retry.go'],
  ['First, a word.\n\n## Phases\n\n- a', 'Phases'],
  ['```sh\n# not a heading\n```\n\nSetext\n======', 'Setext'],
  ['\n\n**Done**: see [the file](a.go), all [x](y).\nMore.', 'Done: see the file, all x.'],
  ['- one\n- two', 'one'],
  ['![](chart.png)', '![](chart.png)'],
  ['# A very long heading that goes on well past what a list of pinned replies can show', 'A very long heading that goes on well past what a list of…'],
  ['é'.repeat(80), 'é'.repeat(60) + '…'],
])('%j is called %j', (text, name) => {
  expect(headline(text)).toBe(name)
})
