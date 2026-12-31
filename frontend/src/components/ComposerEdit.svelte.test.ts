// @vitest-environment happy-dom
// Editing an earlier message: what becomes of the draft and of the point the
// conversation was at. The omp here has a session tree and moves in it as the real one.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))
type Row = { id: string; parentId?: string; role: string; content: unknown; at: number; stopReason?: string }
const omp = vi.hoisted(() => ({
  rows: [] as any[],
  leaf: '',
  session: 's1',
  /** what its state has besides */
  state: {} as Record<string, unknown>,
  /** refuses the moves, or the prompts */
  refuse: '' as '' | 'move' | 'prompt' | 'cancel',
  hold: null as Promise<unknown> | null,
  prompts: [] as any[],
  moves: [] as string[],
}))
vi.mock('../lib/bridge', () => {
  const path = () => {
    const out: any[] = []
    for (let r = omp.rows.find((x) => x.id === omp.leaf); r; r = omp.rows.find((x) => x.id === r.parentId)) out.unshift(r)
    return out
  }
  const text = (c: any) => (typeof c === 'string' ? c : c.filter((b: any) => b.type === 'text').map((b: any) => b.text).join(''))
  return {
    call: async (_tab: string, command: string, params: any) => {
      if (command === 'get_state') return { sessionId: omp.session, sessionFile: `/s/${omp.session}.jsonl`, ...omp.state }
      if (command === 'navigate_tree') {
        omp.moves.push(params.entryId)
        if (omp.hold) await omp.hold
        if (omp.refuse === 'move') throw new Error('omp: no (session_busy)')
        if (omp.refuse === 'cancel') return { cancelled: true }
        const r = omp.rows.find((x) => x.id === params.entryId)
        omp.leaf = r.role === 'user' ? (r.parentId ?? '') : r.id
        return { cancelled: false, ...(r.role === 'user' && { editorText: text(r.content) }) }
      }
      if (command === 'prompt') {
        omp.prompts.push(params)
        if (omp.refuse === 'prompt') throw new Error('refused')
        return { agentInvoked: true }
      }
      if (command === 'new_session') {
        Object.assign(omp, { rows: [], leaf: '', session: 's2' })
        return { cancelled: false }
      }
      return null
    },
    svc: new Proxy({}, {
      get: (_, k: string) => async () => {
        // As omp: a reply cut short at the end is not given back.
        if (k === 'Messages') return path().filter((r) => r.stopReason !== 'aborted').map((r) => ({ role: r.role, content: r.content, richText: r.richText, timestamp: r.at }))
        if (k === 'Entries') return { entries: omp.rows.map((r) => ({ id: r.id, parentId: r.parentId, type: 'message', role: r.role, msgTime: r.at, time: new Date(r.at).toISOString(), text: text(r.content), images: Array.isArray(r.content) ? r.content.filter((b: any) => b.type === 'image').length : 0 })), leafId: omp.leaf }
        return null
      },
    }),
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  }
})

import Composer from './Composer.svelte'
import { TabState } from '../lib/tab.svelte'
import { closedTab, reopenedTab, savedTab } from '../lib/restore'
import type { Attachment } from '../lib/images'
import type { SessionSummary } from '../lib/bridge'
import { setConversations } from '../lib/conversations.svelte'

const row = (id: string, parentId: string | undefined, role: string, content: unknown, at: number, more = {}): Row => ({ id, parentId, role, content, at, ...more })
const PNG = { type: 'image', mimeType: 'image/png', data: 'b2xk' }
const CHIP = { start: 0, end: 10, token: '^fake/model' }
const image = (name: string): Attachment => ({ mimeType: 'image/png', data: btoa(name), name })
const file = (name: string) => ({ name, size: 3, path: `/w/${name}` })

let app: Record<string, unknown> | null = null
let tab: TabState
beforeEach(async () => {
  Object.assign(omp, {
    rows: [
      row('u1', undefined, 'user', 'first @a.txt', 1),
      row('a1', 'u1', 'assistant', [{ type: 'text', text: 'one' }], 2),
      row('u2', 'a1', 'user', [{ type: 'text', text: 'second' }, PNG], 3),
      row('a2', 'u2', 'assistant', [{ type: 'text', text: 'two' }], 4),
      // Another branch at the second message, whose prompt was never answered.
      row('u3', 'a1', 'user', 'unanswered', 5),
    ],
    leaf: 'a2', session: 's1', refuse: '', hold: null, prompts: [], moves: [], state: {},
  })
  tab = await opened()
  await show()
})
afterEach(hide)

async function opened() {
  const t = new TabState('tab-1', '/w', { sessionId: 's1', sessionFile: '/s/s1.jsonl', ...omp.state })
  await t.loadHistory()
  return t
}
async function show() {
  app = mount(Composer, { target: document.body, props: { tab } })
  await settle()
}
function hide() {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
}
async function settle() {
  for (let i = 0; i < 6; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
const field = () => document.querySelector('textarea')!
const line = () => document.querySelector('.editing .what')?.textContent ?? null
const back = () => document.querySelector<HTMLButtonElement>('.editing button')!
const shown = () => tab.transcript.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((b: any) => b.text ?? '').join('')))
const names = () => [...tab.draft.images, ...tab.draft.files].map((x) => x.name)
const message = (id: string) => tab.transcript.messages.find((m) => tab.tree.entryOf(m) === id)!
async function edit(id: string) {
  await tab.edit(message(id))
  await settle()
}
async function key(k: string) {
  field().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
  await settle()
}
async function type(text: string) {
  field().value = text
  field().setSelectionRange(text.length, text.length)
  field().dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
  await settle()
}

/** Each kind of draft: how it is put there, and what shows that it is whole. */
const DRAFTS: Record<string, { text: string; put: () => void; names: string[] }> = {
  empty: { text: '', put: () => {}, names: [] },
  'text only': { text: 'my draft\nin two lines', put: () => {}, names: [] },
  chips: { text: '^fake/model try it', put: () => {}, names: [] },
  'an image': { text: 'see this', put: () => tab.draft.addAttachments([image('new.png')]), names: ['new.png'] },
  'files only': { text: '', put: () => tab.draft.addAttachments([], [file('a.md'), file('b.md')]), names: ['a.md', 'b.md'] },
}
/** The selection in the draft; a chip is never cut. */
const AT: [number, number][] = [
  [1, 3],
  [11, 14],
]
async function put(kind: string) {
  const d = DRAFTS[kind]
  tab.draft.saved = { text: d.text, chips: kind === 'chips' ? [CHIP] : [] }
  d.put()
  hide()
  await show()
  if (d.text) field().setSelectionRange(...AT[kind === 'chips' ? 1 : 0])
}
function whole(kind: string) {
  const d = DRAFTS[kind]
  expect(field().value).toBe(d.text)
  expect(tab.draft.saved.chips).toEqual(kind === 'chips' ? [CHIP] : [])
  expect(names()).toEqual(d.names)
  if (d.text) expect([field().selectionStart, field().selectionEnd]).toEqual(AT[kind === 'chips' ? 1 : 0])
}

describe.each(Object.keys(DRAFTS))('with a draft: %s', (kind) => {
  beforeEach(() => put(kind))

  test('the edit has only the message, and Go back gives back the draft and the point', async () => {
    await edit('u2')
    expect(field().value).toBe('second')
    expect(tab.draft.images.map((i) => i.data)).toEqual([PNG.data])
    expect(tab.draft.files).toEqual([])
    expect(line()).toBe(kind === 'empty' ? 'composer.editing' : 'composer.editing · composer.draftKept')
    expect(shown()).toEqual(['first @a.txt', 'one'])
    await type('second, changed')
    back().click()
    await settle()
    expect(omp.leaf).toBe('a2')
    expect(shown()).toEqual(['first @a.txt', 'one', 'second', 'two'])
    expect(line()).toBeNull()
    whole(kind)
    expect(omp.prompts).toEqual([])
  })

  test('sent, only the message goes, and the draft is back without being sent', async () => {
    await edit('u2')
    await type('second, changed')
    await key('Enter')
    expect(omp.prompts).toHaveLength(1)
    expect(omp.prompts[0].message).toBe('second, changed')
    expect(omp.prompts[0].images).toHaveLength(1)
    expect(omp.prompts[0].images[0].data).toBe(PNG.data)
    expect(line()).toBeNull()
    whole(kind)
  })

  test('refused, the edit goes on and the draft is still kept', async () => {
    await edit('u2')
    await type('second, changed')
    omp.refuse = 'prompt'
    await key('Enter')
    expect(field().value).toBe('second, changed')
    expect(tab.draft.images.map((i) => i.data)).toEqual([PNG.data])
    expect(tab.draft.files).toEqual([])
    expect(line()).toContain('composer.editing')
    omp.refuse = ''
    back().click()
    await settle()
    expect(omp.leaf).toBe('a2')
    whole(kind)
  })
})

test.each(['move', 'cancel'] as const)('omp does not move (%s): neither the conversation nor the draft changes', async (how) => {
  await put('an image')
  omp.refuse = how
  await edit('u2')
  expect(shown()).toHaveLength(4)
  expect(line()).toBeNull()
  whole('an image')
  // Nor does a refused Go back.
  omp.refuse = ''
  await edit('u2')
  await type('changed')
  omp.refuse = how
  back().click()
  await settle()
  expect([field().value, line() !== null, shown().length]).toEqual(['changed', true, 2])
})

test('editing another message keeps the first draft and the first point', async () => {
  await put('files only')
  await edit('u2')
  await type('second, changed')
  await edit('u1')
  expect(field().value).toBe('first @a.txt')
  expect(names()).toEqual([])
  expect(shown()).toEqual([])
  back().click()
  await settle()
  expect(omp.leaf).toBe('a2')
  whole('files only')
})

test('a reply cut short at the end shows again on Go back', async () => {
  omp.rows.push(row('u4', 'a2', 'user', 'third', 6))
  omp.leaf = 'u4'
  await tab.loadHistory()
  tab.handle({ type: 'agent_start' })
  const cut = { role: 'assistant', content: [{ type: 'text', text: 'half of' }], timestamp: 7, stopReason: 'aborted' }
  tab.handle({ type: 'message_start', message: { ...cut, content: [] } })
  tab.handle({ type: 'message_end', message: cut })
  omp.rows.push(row('a4', 'u4', 'assistant', cut.content, 7, { stopReason: 'aborted' }))
  omp.leaf = 'a4'
  tab.handle({ type: 'agent_end', messages: [] })
  await settle()
  await edit('u4')
  expect(shown()).not.toContain('half of')
  back().click()
  await settle()
  expect(omp.leaf).toBe('a4')
  expect(shown().filter((s) => s === 'half of')).toHaveLength(1)
})

describe('the tree and ‹ ›', () => {
  test('a prompt omp gives back is edited the same way', async () => {
    await put('chips')
    expect(await tab.moveTo('u2')).toBe(true)
    await settle()
    expect(field().value).toBe('second')
    expect(tab.draft.images).toHaveLength(1)
    back().click()
    await settle()
    whole('chips')

    await tab.switchBranch('u3')
    await settle()
    expect([field().value, line()]).toEqual(['unanswered', 'composer.editing · composer.draftKept'])
    back().click()
    await settle()
    expect(omp.leaf).toBe('a2')
    whole('chips')
  })

  test('without text given back the draft stays; in the middle of an edit it comes back', async () => {
    await put('an image')
    await tab.moveTo('a1')
    await settle()
    expect(line()).toBeNull()
    whole('an image')
    await tab.moveTo('u2')
    await tab.moveTo('a2')
    await settle()
    expect(line()).toBeNull()
    whole('an image')
  })
})

test('Resend leaves the draft alone', async () => {
  await put('an image')
  await tab.retry(message('u2'))
  await settle()
  expect(omp.prompts.map((p) => [p.message, p.images.map((i: any) => i.data)])).toEqual([['second', [PNG.data]]])
  expect(line()).toBeNull()
  whole('an image')
})

test('another tab shows in the middle: the edit and the draft are there after it', async () => {
  await put('chips')
  await edit('u2')
  await type('second, changed')
  hide()
  await show()
  expect([field().value, line()]).toEqual(['second, changed', 'composer.editing · composer.draftKept'])
  // Also when the tab does not show as the edit starts or ends.
  back().click()
  hide()
  await settle()
  await show()
  whole('chips')
  const going = tab.edit(message('u2'))
  hide()
  await going
  await show()
  expect(field().value).toBe('second')
})

test('↑ in an edit walks the history and comes back to it; the draft is not touched', async () => {
  tab.draft.sent = [{ text: 'sent before', chips: [] }]
  await put('text only')
  await edit('u2')
  field().setSelectionRange(0, 0)
  await key('ArrowUp')
  expect(field().value).toBe('sent before')
  await key('ArrowDown')
  expect(field().value).toBe('second')
  back().click()
  await settle()
  whole('text only')
})

test('an edit started from the history: Go back is at the same message of it, and ↓ still has the draft', async () => {
  tab.draft.sent = [{ text: 'sent before', chips: [] }]
  await put('chips')
  field().setSelectionRange(0, 0)
  await key('ArrowUp')
  await edit('u2')
  await key('ArrowDown')
  expect(field().value).toBe('second')
  await key('Enter')
  expect(field().value).toBe('sent before')
  // The message just sent is newer in the history.
  await key('ArrowDown')
  await key('ArrowDown')
  expect(field().value).toBe(DRAFTS.chips.text)
  expect(tab.draft.saved.chips).toEqual([CHIP])
})

test('a file still being read as the edit starts goes with the draft, never with the edit', async () => {
  await put('text only')
  let release!: () => void
  const slow = new File(['notes'], 'slow.txt', { type: 'text/plain' })
  const buffer = slow.arrayBuffer.bind(slow)
  const wait = new Promise<void>((r) => (release = r))
  slow.arrayBuffer = async () => (await wait, buffer())
  slow.text = async () => (await wait, 'notes')
  const reading = tab.draft.attach([slow])
  await edit('u1')
  release()
  await reading
  await settle()
  expect(names()).toEqual([])
  await key('Enter')
  expect(omp.prompts[0].message).toBe('first @a.txt')
  expect(names()).toEqual(['slow.txt'])
})

test('a pasted text that starts with ! is a message again when edited, not a shell command', async () => {
  omp.rows.push(row('u4', 'a2', 'user', '!important note', 6), row('a4', 'u4', 'assistant', [{ type: 'text', text: 'ok' }], 7))
  omp.leaf = 'a4'
  await tab.loadHistory()
  await edit('u4')
  hide()
  await show()
  await key('Enter')
  expect(omp.prompts.map((p) => p.message)).toEqual(['!important note'])
})

test.each(['newSession', '/new'])('the conversation starts over (%s): the edit ends and the draft is back', async (how) => {
  await put('files only')
  await edit('u2')
  if (how === '/new') {
    await type('/new')
    await key('Enter')
  } else await tab.newSession()
  await settle()
  expect(line()).toBeNull()
  whole('files only')
})

describe('a new omp in the tab', () => {
  beforeEach(async () => {
    await put('an image')
    await edit('u2')
    await type('second, changed')
  })
  const goesOn = async () => {
    expect([field().value, line() !== null, shown()[1], shown().includes('two')]).toEqual(['second, changed', true, 'one', false])
    expect(omp.leaf).toBe('a1')
    back().click()
    await settle()
    expect(omp.leaf).toBe('a2')
    whole('an image')
  }

  test('asleep and awake, the edit goes on', async () => {
    tab.onSlept()
    const waking = tab.wake()
    await tab.onWoke({ sessionId: 's1' }, false, false)
    await waking
    await settle()
    await goesOn()
  })

  test('one that opens the conversation at its old end goes back to the point of the edit', async () => {
    omp.leaf = 'a2'
    tab.onRestarting(1, 3, 'gone')
    await tab.onRestarted({ sessionId: 's1' }, false)
    await settle()
    await goesOn()
  })

  test('without that point any more, the edit ends and the draft is back', async () => {
    Object.assign(omp, { rows: [], leaf: '', session: 's9' })
    tab.onRestarting(1, 3, 'gone')
    await tab.onRestarted({ sessionId: 's9' }, true)
    await settle()
    expect(line()).toBeNull()
    whole('an image')
  })

  test('closed and brought back, the tab has the edit and the draft', async () => {
    expect(tab.closeRisks).toEqual(['draft'])
    await type('')
    tab.draft.clearAttachments()
    // Only what is kept: it still counts.
    expect(tab.closeRisks).toEqual(['draft'])
    expect(tab.draft.all.flatMap((c) => c.images.map((i) => i.name))).toEqual(['new.png'])
    await type('second, changed')
    const kept = reopenedTab(closedTab(tab), 'closed-1')
    hide()
    omp.leaf = 'a2'
    tab = new TabState('tab-2', '/w', { sessionId: 's1' })
    tab.draft.copyFrom(kept.draft)
    await tab.keepEdit()
    await tab.loadHistory()
    await show()
    await goesOn()
  })
})

test('the first message edited, the conversation is empty but still the one the next start opens', async () => {
  await edit('u1')
  expect(shown()).toEqual([])
  expect(savedTab(tab).session).toBe('/s/s1.jsonl')
})

test('an edited message that mentions a conversation comes back with its chip, gone or not, and is sent as it was', async () => {
  const said = 'as in session://c1, not (session://0199aaaa-gone)'
  hide()
  const mention = (url: string, label: string) => ({ type: 'mention', url, category: 'chat', label })
  omp.rows[0] = { ...omp.rows[0], content: said, richText: ['as in ', mention('session://c1', 'Fix the par…'), ', not (', mention('session://0199aaaa-gone', 'Old one'), ')'] }
  setConversations([{ id: 'c1', title: 'Fix the parser', preview: '' } as SessionSummary])
  omp.state = { continueShortcuts: ['.'] }
  tab = await opened()
  await show()
  await edit('u1')
  expect(field().value).toBe('as in Fix the parser, not (Old one)')
  await key('Enter')
  expect(omp.prompts.map((p) => p.message)).toEqual([said])
  setConversations([])
})
