import { beforeEach, describe, expect, test, vi } from 'vitest'
import recorded from './__fixtures__/commit-request.json'
import { call } from './bridge'
import type { ChangedFile } from './changes'
import { searchText } from './search'
import { TabState } from './tab.svelte'
import { fromHistory } from './transcript'
import { scheduledPrompt, typedPrompt } from './typedPrompt'

vi.mock('./bridge', () => ({ call: vi.fn(async () => null), svc: {}, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => false, i18n: { locale: 'en' } }))

beforeEach(() => vi.clearAllMocks())

const WITH = `/commit ${recorded.instructions}`

describe('the prompt omp makes of /commit', () => {
  test('reads back as the command, with all the lines of its instructions, a heading like omp\'s included', () => {
    expect(typedPrompt(recorded.bare)).toBe('/commit')
    expect(typedPrompt(recorded.with)).toBe(WITH)
  })

  test('any other text stays whole: one about it, one that quotes it, and a format not known', () => {
    for (const text of [
      '## Commit Request',
      '## Commit Request\n\nWrite a template for it',
      '## Commit Request\n\nThe user ran `/commit`',
      `Explain this:\n${recorded.bare}`,
      recorded.bare.replace('### Draft', '### Changes'),
      recorded.bare.replace('`/commit`', '`/commit` again'),
      '/commit now',
    ])
      expect(typedPrompt(text)).toBe(text)
  })

  test('in the conversation, its search, the title, the queue and an edit', async () => {
    const content = [{ type: 'text', text: recorded.with }]
    const t = fromHistory([{ role: 'user', content, timestamp: 1 }])
    expect(t.messages[0].content).toEqual([{ type: 'text', text: WITH }])
    expect(searchText(t.messages[0])).toBe(WITH)
    const tab = new TabState('tab-1', '/w', {})
    tab.handle({ type: 'message_start', message: { role: 'user', content, timestamp: 1 } })
    expect(tab.title).toBe('/commit em português')
    vi.mocked(call).mockImplementation(async (_id, command) =>
      command === 'navigate_tree' ? { editorText: recorded.with } : command === 'abort_and_restore_queue' ? { steering: [], followUp: [{ text: recorded.bare }] } : null,
    )
    expect((await tab.navigate('e1'))?.editorText).toBe(WITH)
    const restore = vi.spyOn(tab.draft, 'restore')
    await tab.abort()
    expect(restore.mock.calls[0][0]).toEqual(['/commit'])
  })
})

describe('asking for a commit from the changes panel', () => {
  const file = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({ path, status: 'modified', staged: false, unstaged: true, added: 1, deleted: 0, binary: false, stamp: '1:1', ...more })
  function tabWith(files: ChangedFile[], commands = [{ name: 'commit' }]) {
    const tab = new TabState('tab-1', '/w', {})
    tab.handle({ type: 'available_commands_update', commands })
    tab.changes.status = { repo: true, root: '/w', prefix: '', files }
    tab.changes.toolWritten = new Map([['a.txt', 'make'], ['/lib/b.txt', 'make'], ['inner', 'make']])
    return tab
  }
  const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => c[2])

  test("offered for the agent's files in the tab's own repository only, the filter on or off, when omp has the command", () => {
    const tab = tabWith([file('a.txt'), file('mine.txt')])
    expect(tab.commitOffered).toBe(true)
    tab.changes.touchedOnly = true
    expect(tab.commitOffered).toBe(true)
    expect(tabWith([file('a.txt')], [{ name: 'goal' }]).commitOffered).toBe(false)
    expect(tabWith([file('mine.txt'), file('/lib/b.txt', { repo: '/lib' }), file('inner', { nested: true })]).commitOffered).toBe(false)
    tab.changes.status = { ...tab.changes.status!, nested: true }
    expect(tab.commitOffered).toBe(false)
    tab.changes.status = { repo: false, root: '', prefix: '', files: [] }
    expect(tab.commitOffered).toBe(false)
  })

  test('sends /commit once and leaves the draft alone; not during a reply', async () => {
    vi.mocked(call).mockImplementation(async () => null)
    const tab = tabWith([file('a.txt')])
    tab.draft.saved = { text: 'a draft', chips: [] }
    await Promise.all([tab.commit(), tab.commit()])
    expect(sent()).toEqual([{ message: '/commit' }])
    expect([tab.draft.saved.text, tab.canCommit]).toEqual(['a draft', false])
  })

  test("omp's refusal shows under the command, and it can be asked for again", async () => {
    const tab = tabWith([file('a.txt')])
    vi.mocked(call).mockImplementation(async (_id, command) => {
      if (command !== 'prompt') return command === 'get_state' ? { isStreaming: false } : null
      tab.handle({ type: 'command_output', text: 'needs the setting' })
      return { agentInvoked: false }
    })
    await tab.commit()
    expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'command', command: '/commit', content: 'needs the setting' })
    await vi.waitFor(() => expect(tab.canCommit).toBe(true))
  })
})

// What pipa sends is made in Go (ScheduledPrompt), whose test has the same texts.
describe('a message pipa sent at the time scheduled', () => {
  const sent = (prompt: string, about = '') => `## Scheduled Run\n\npipa sent this at the time the user had scheduled for it.${about}\n\n### Request\n\n${prompt}`

  test('reads back as the user scheduled it, a heading like its own included', () => {
    for (const prompt of ['Look at the deploy', '/commit', 'Two\n\n### Request\n\nheadings', '# Title\n\ntext\n']) {
      expect(typedPrompt(sent(prompt))).toBe(prompt)
      expect(scheduledPrompt(sent(prompt))?.notifies).toBe(false)
    }
    // Named by the user, the tool is not what pipa told the agent.
    expect(scheduledPrompt(sent('Call `pipa_notify`'))?.notifies).toBe(false)
    expect(scheduledPrompt(sent('Look', ' Call `pipa_notify` only if it is worth it.'))).toEqual({ prompt: 'Look', notifies: true })
  })

  test('is marked in the history, and any other is not', () => {
    const t = fromHistory([
      { role: 'user', content: sent('Look'), timestamp: 1 },
      { role: 'user', content: '## Scheduled Run\n\nWrite about it', timestamp: 2 },
    ])
    expect(t.messages.map((m) => [m.content, !!m.scheduled])).toEqual([
      ['Look', true],
      ['## Scheduled Run\n\nWrite about it', false],
    ])
  })
})
