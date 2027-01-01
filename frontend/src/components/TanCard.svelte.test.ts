// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => true,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: new Proxy({}, { get: (_t, name) => async () => (name === 'Messages' ? svcMessages : null) }), errorText: String }))

import Chat from './Chat.svelte'
import { call } from '../lib/bridge'
import type { SavedSubagent } from '../lib/bridge'
import { TabState } from '../lib/tab.svelte'
import { fromHistory } from '../lib/transcript'
import { Subagents } from '../lib/subagents.svelte'
import { findMatches } from '../lib/search'
import { dispatched, ended, frames, lifecycle, output, progress, recorded, says } from '../lib/__fixtures__/tan'

let svcMessages: unknown[] = []
let app: Record<string, unknown> | null = null
let asked: string[]
beforeEach(() => {
  asked = []
  vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'prompt' ? { agentInvoked: false } : command === 'get_state' ? { isSettled: true } : {})) as never)
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r))
  flushSync()
}
function show(tab = new TabState('tab-1', '/w', {}, '')) {
  app = mount(Chat, { target: document.body, props: { tab, onOpenSubagent: (id) => asked.push(id), onFork: () => {} } })
  flushSync()
  return tab
}
const emit = async (tab: TabState, ...list: object[]) => {
  list.forEach((f) => tab.handle(f))
  await settle()
}
const card = (id = '') => [...document.querySelectorAll<HTMLElement>('.tan')].find((c) => !id || c.querySelector('.who')?.textContent === id)!
const state = (id = '') => card(id).querySelector('.count')?.textContent
const said = (id = '') => card(id).querySelector('.body')?.textContent?.trim()
const open = async (id = '') => {
  card(id).querySelector<HTMLElement>('.head')!.click()
  await settle()
}

describe('live', () => {
  test('the command typed becomes the card, which opens on the report and leads to the agent', async () => {
    const tab = show()
    await tab.send('/tan look')
    await settle()
    expect(document.querySelector('.prompt.slash')?.textContent).toBe('/tan look')
    await emit(tab, ...frames(dispatched('A', 'look')), output('A'))
    // Before its agent says a word, it runs: the tab does not sleep, nor close without asking.
    expect([state(), tab.closeRisks, tab.sleepy]).toEqual(['tan.running', ['subagents'], false])
    expect(document.querySelectorAll('.prompt.slash, .note')).toHaveLength(0)
    await emit(tab, lifecycle('A', 'started'), progress('A', 'look'), lifecycle('A', 'completed'), ...frames(ended('A', 'look', '**Fine.**')), ...frames(recorded('A', 'look')))
    expect([state(), card().querySelector('.time')?.textContent, said()]).toEqual(['tan.done', '4.0s', undefined])
    expect(document.querySelectorAll('.tan, .sys')).toHaveLength(1)
    await open()
    expect(said()).toBe('Fine.')
    card().querySelector<HTMLElement>('.who')!.click()
    expect(asked).toEqual(['A'])
    expect(tab.closeRisks).toEqual([])
  })

  test('the message may come before the answer to the command', async () => {
    const tab = show()
    vi.mocked(call).mockImplementation((async (_id: string, command: string) => {
      if (command !== 'prompt') return {}
      frames(dispatched('A', 'look')).forEach((f) => tab.handle(f))
      return { agentInvoked: false }
    }) as never)
    await tab.send('/tan look')
    await settle()
    expect(document.querySelectorAll('.tan, .prompt.slash')).toHaveLength(1)
  })

  test('two at once go each their own way: one fails, one is cancelled', async () => {
    const tab = show()
    for (const [id, work] of [['A', 'one'], ['B', 'two']]) await emit(tab, ...frames(dispatched(id, work)), lifecycle(id, 'started'), progress(id, work))
    await emit(tab, ...says('B', '', { stopReason: 'error', errorMessage: 'no key' }), lifecycle('B', 'failed'), ...frames(ended('B', 'two', '(no output)')))
    expect([state('A'), state('B')]).toEqual(['tan.running', 'tan.failed'])
    await open('B')
    expect(said('B')).toBe('no key')
    // omp tells of a cancelled one as of one that went well.
    await emit(tab, lifecycle('A', 'aborted'), ...frames(ended('A', 'one', '(no output)')))
    await open('A')
    expect([state('A'), said('A')]).toEqual(['tan.stopped', 'tan.cut'])
  })

  test('from the command until its agent starts, the tab does not sleep, restart nor close without asking', async () => {
    const tab = show()
    await emit(tab, { type: 'available_commands_update', commands: [{ name: 'tan', source: 'builtin' }] })
    const held = () => [tab.closeRisks.includes('subagents'), !tab.idle]
    await tab.send('/tan first')
    await settle()
    expect(held()).toEqual([true, true])
    await emit(tab, ...frames(dispatched('A', 'first')), lifecycle('A', 'started'), lifecycle('A', 'completed'))
    expect(held()).toEqual([false, false])
    await tab.send('/tan second')
    await emit(tab, { type: 'notice', level: 'error', message: '/tan was not started: it was cancelled, or the session changed.', source: 'tan' })
    expect(held()).toEqual([false, false])
    // Any other command that omp runs itself does not.
    await tab.send('/usage')
    await settle()
    expect(held()).toEqual([false, false])
  })

  test('the last words of one of a conversation just left make no card in the new one', async () => {
    const tab = show()
    await emit(tab, lifecycle('A', 'started'), progress('A', 'old'))
    vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'new_session' ? { cancelled: false } : { isSettled: true })) as never)
    await tab.newSession()
    await emit(tab, ...says('A', 'x'), progress('A', 'old'), lifecycle('A', 'aborted'))
    expect([document.querySelectorAll('.tan').length, tab.subagents.list.length]).toEqual([0, 0])
    // One of the new conversation may have the same name.
    await emit(tab, lifecycle('A', 'started'), progress('A', 'new'))
    expect([card().querySelector('.vis')?.textContent, state()]).toEqual(['new', 'tan.running'])
  })

  test('one that a message woke goes on with the card it had', async () => {
    const tab = show()
    await emit(tab, ...frames(dispatched('A', 'wake')), lifecycle('A', 'started'), progress('A', 'wake'), lifecycle('A', 'completed'), ...frames(ended('A', 'wake', 'Fine.')))
    await emit(tab, lifecycle('A', 'started'), progress('A', ''))
    expect([state(), card().querySelector('.vis')?.textContent]).toEqual(['tan.running', 'wake'])
    await emit(tab, lifecycle('A', 'completed'))
    expect([state(), document.querySelectorAll('.tan').length]).toEqual(['tan.done', 1])
  })

  test('one that omp went down with during a reply stays, as it had ended', async () => {
    const tab = show()
    const hi = { role: 'user', content: 'hi', timestamp: 1 }
    await emit(tab, { type: 'agent_start' }, ...frames(hi))
    for (const id of ['Ok', 'Cut']) await emit(tab, lifecycle(id, 'started'), progress(id, `down ${id}`))
    await emit(tab, ...says('Ok', 'Fine.'), lifecycle('Ok', 'completed'))
    tab.busy = true
    tab.onRestarting(1, 3, 'crash')
    await settle()
    svcMessages = [hi]
    await tab.onRestarted({ sessionFile: '/s/a.jsonl' }, false)
    await settle()
    expect([state('Ok'), state('Cut')]).toEqual(['tan.done', 'tan.stopped'])
    await open('Ok')
    expect(said('Ok')).toBe('Fine.')
  })

  test('a job that fails before its agent starts ends the card', async () => {
    const tab = show()
    await emit(tab, ...frames(dispatched('A', 'start')), ...frames(ended('A', 'start', 'no session', 5000, { failed: true })))
    await open()
    expect([state(), said(), tab.subagents.running]).toEqual(['tan.failed', 'no session', 0])
  })

  test('a refusal and an error stay, under the command', async () => {
    const tab = show()
    await tab.send('/tan look')
    await emit(tab, { type: 'notice', level: 'error', message: '/tan is not available in plan mode.', source: 'tan' })
    expect(tab.toasts.map((x) => x.text)).toEqual(['/tan is not available in plan mode.'])
    expect(document.querySelector('.prompt.slash')?.textContent).toBe('/tan look')
    await emit(tab, { type: 'command_output', text: '/tan failed: boom' })
    expect(document.querySelector('.note.command')?.textContent).toContain('/tan failed: boom')
  })

  test('its word does not answer a command that waits for its own', async () => {
    const tab = show()
    await emit(tab, { type: 'available_commands_update', commands: [{ name: 'jobs', source: 'builtin' }] })
    void tab.jobs.load()
    await emit(tab, output('A'), { type: 'command_output', text: 'Background Jobs\nRunning: 1\n\n```text\n[sh-1] bash (running) — 1m\n  make\n```' })
    expect(tab.jobs.running).toBe(1)
    // Its own job is not one more thing to lose.
    await emit(tab, lifecycle('A', 'started'))
    void tab.jobs.load()
    await emit(tab, { type: 'command_output', text: 'Background Jobs\nRunning: 1\n\n```text\n[tan-run] task (running) — 1m\n  /tan look\n```' })
    expect([tab.jobs.running, tab.closeRisks]).toEqual([1, ['subagents']])
    tab.jobs.stop()
  })

  test('the agent does not wait for it', async () => {
    const tab = show()
    vi.mocked(call).mockImplementation((async () => ({ isSettled: false })) as never)
    await emit(tab, { type: 'agent_start' }, lifecycle('A', 'started'), progress('A', 'look'), { type: 'agent_end', isTerminal: false, yielded: true, awaitingAsyncWork: true })
    expect(document.querySelector('.working')?.textContent).toContain('jobs.waiting')
  })
})

describe('reopened', () => {
  const messages = [dispatched('Ok', 'one', 1000), ended('Ok', 'one', 'Fine.'), dispatched('Cut', 'two', 2000), dispatched('Hush', 'three', 3000), ended('Hush', 'three', '(no output)'), dispatched('Bad', 'four', 4000), ended('Bad', 'four', '(no output)')]
  const saved = (id: string, stopReason: string, error = ''): SavedSubagent => ({ id, agent: '', task: '', model: '', startedAt: 1, stopReason, error })

  async function reopen(answer: (ids: string[]) => Promise<SavedSubagent[]>) {
    const tab = new TabState('tab-1', '/w', {}, '')
    tab.subagents = new Subagents({ id: 'tab-1', call: (async () => ({ subagents: [] })) as never, toast: () => {}, looping: () => false, sessionFile: () => '/s/a.jsonl', transcriptOf: async () => [], saved: (_f, ids) => answer(ids), remote: false })
    tab.transcript = fromHistory(messages)
    await tab.subagents.load(messages)
    show(tab)
    await settle()
    return tab
  }

  test('each says how it ended, as its own transcript has it', async () => {
    const read: string[][] = []
    const tab = await reopen(async (ids) => (read.push(ids), [saved('Ok', 'stop'), saved('Hush', 'aborted'), saved('Bad', 'error', 'no key')]))
    expect(read).toEqual([['Ok', 'Cut', 'Hush', 'Bad']])
    expect(['Ok', 'Cut', 'Hush', 'Bad'].map(state)).toEqual(['tan.done', 'tan.stopped', 'tan.stopped', 'tan.failed'])
    await open('Ok')
    await open('Bad')
    expect([said('Ok'), said('Bad')]).toEqual(['Fine.', 'no key'])
    card('Cut').querySelector<HTMLElement>('.who')!.click()
    expect(asked).toEqual(['Cut'])
    expect(tab.subagents.byId.Cut).toMatchObject({ agent: 'tan', assignment: 'two' })
  })

  test('one whose end another branch has is as its transcript says, its report too', async () => {
    await reopen(async () => [{ ...saved('Cut', 'stop'), report: 'All **done**.' }])
    await open('Cut')
    expect([state('Cut'), said('Cut')]).toEqual(['tan.done', 'All done.'])
  })

  test('without the transcript, a silent end is not said to have gone well', async () => {
    await reopen(async () => Promise.reject(new Error('gone')))
    expect(state('Hush')).toBe('tan.ended')
  })

  test('search finds what was asked, and opens the card only for that', async () => {
    const tab = await reopen(async () => [])
    expect(findMatches(tab.transcript.messages, 'three')).toHaveLength(1)
    expect(findMatches(tab.transcript.messages, 'Fine')).toHaveLength(0)
  })
})
