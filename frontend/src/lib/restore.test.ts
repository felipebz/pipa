import { describe, expect, test, vi } from 'vitest'

vi.mock('./bridge', () => ({ call: vi.fn(), svc: {}, errorText: String }))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, i18n: { locale: 'en' } }))

import { dormantTabs, savedTab, snapshot } from './restore'
import { TabState } from './tab.svelte'
import type { SavedTab } from './bridge'

function opened(over: { messages?: string[]; loading?: boolean; own?: 'write' | null; side?: TabState['side'] } = {}) {
  const tab = new TabState('tab-1', '/work', { sessionFile: '/s/1.jsonl', sessionName: 'Fix the parser' }, 'work')
  tab.transcript.messages = (over.messages ?? []).map((role, i) => ({ key: `m${i}`, role, content: 'x', streaming: false }))
  tab.loading = over.loading ?? false
  tab.approval.info = { profile: 'yolo', own: over.own ?? null }
  if (over.side !== undefined) tab.side = over.side
  return tab
}

describe('savedTab', () => {
  test('a conversation: its session, title, own approval mode and panel', () => {
    expect(savedTab(opened({ messages: ['user', 'assistant'], own: 'write', side: 'changes' }))).toEqual({
      cwd: '/work',
      profile: 'work',
      session: '/s/1.jsonl',
      title: 'Fix the parser',
      approval: 'write',
      panel: 'changes',
    })
  })

  test('a tab nothing was sent in comes back as a new conversation in its folder', () => {
    // omp names a session file before it writes one: a command's output is no message.
    expect(savedTab(opened({ messages: ['command'], side: null }))).toEqual({ cwd: '/work', profile: 'work', session: '', title: '', approval: '', panel: '' })
  })

  test('a conversation still loading keeps its session', () => {
    expect(savedTab(opened({ loading: true })).session).toBe('/s/1.jsonl')
  })

  test('a reopened tab not started yet is saved as it came, with the panel it shows now', () => {
    const saved: SavedTab = { cwd: '/b', profile: '', session: '/s/2.jsonl', title: 'Later', approval: 'always-ask', panel: 'btw' }
    const [tab] = dormantTabs({ tabs: [saved], active: 0, dropped: [] })
    tab.side = null
    expect(savedTab(tab)).toEqual({ ...saved, panel: '' })
  })
})

test('snapshot: the tabs in order and the one on show', () => {
  const a = opened({ messages: ['user'] })
  const [b, c] = dormantTabs({ tabs: [{ cwd: '/b', profile: '' }, { cwd: '/c', profile: '', session: '/s/3.jsonl', title: 'C' }], active: 1, dropped: [] })
  const s = snapshot([b, a, c], c.id)
  expect(s.version).toBe(1)
  expect(s.tabs!.map((t) => t.cwd)).toEqual(['/b', '/work', '/c'])
  expect(s.active).toBe(2)
  expect(snapshot([a], null).active).toBe(-1)
})

test('dormantTabs: placeholders with what the sidebar and the start need, none started', () => {
  const tabs = dormantTabs({
    tabs: [
      { cwd: '/a', profile: 'work', session: '/s/1.jsonl', title: 'A', approval: 'write', panel: 'changes' },
      { cwd: '/b', profile: '', panel: 'nonsense' },
    ],
    active: 0,
    dropped: [],
  })
  expect(tabs.map((t) => [t.title, t.cwd, t.profile, t.side, t.approval.info.own, t.state.sessionFile])).toEqual([
    ['A', '/a', 'work', 'changes', 'write', '/s/1.jsonl'],
    ['tab.newConversation', '/b', '', null, null, ''],
  ])
  expect(new Set(tabs.map((t) => t.id)).size).toBe(2)
  expect(tabs.every((t) => t.dormant && !t.working)).toBe(true)
})
