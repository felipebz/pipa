// @vitest-environment happy-dom
// Reviewing a refused plan again: from its card or the Mode menu to omp's question and what comes of each answer.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

/** omp as it answers /plan and /plan-review (modes/rpc/rpc-plan.ts). */
const omp = vi.hoisted(() => ({ plan: false, files: 1, late: false, refusesPlan: false, ids: 0, sent: [] as string[], emit: (_f: any) => {} }))
vi.mock('../lib/bridge', () => ({
  call: vi.fn(async (_id: string, command: string, params?: { message?: string }) => {
    if (command === 'get_state') return { sessionId: 's', sessionFile: '/s/a.jsonl', planModeEnabled: omp.plan, isSettled: true }
    if (command !== 'prompt') return null
    const said = params!.message!
    omp.sent.push(said)
    const say = (text: string) => setTimeout(() => omp.emit({ type: 'command_output', text }), 1)
    if (said === '/plan on' && omp.refusesPlan) say('Plan mode is disabled.')
    else if (said === '/plan on' || said === '/plan off') {
      omp.plan = said === '/plan on'
      say('Plan mode.')
    } else if (said === '/plan-review') {
      if (!omp.plan) say('Plan mode is not active.')
      else if (!omp.files) say('No plan to review yet.')
      else {
        const ask = () => omp.emit({ type: 'extension_ui_request', method: 'select', approval: true, id: `r${++omp.ids}`, title: 'Approve plan "new" and start implementation?\n\n# New', options: ['Approve and execute', 'Refine plan'], planFilePath: '/s/local/new-plan.md' })
        if (omp.late) return new Promise((r) => (setTimeout(ask, 1), setTimeout(() => r({ agentInvoked: false }), 60)))
        setTimeout(ask, 1)
      }
    }
    return { agentInvoked: false }
  }),
  svc: {
    Respond: vi.fn(async (_id: string, r: { value?: string }) => void (r.value === 'Approve and execute' && (omp.plan = false))),
    Messages: vi.fn(async () => []),
    Entries: vi.fn(async () => ({ entries: [], leafId: '' })),
    ApprovalMode: vi.fn(async () => ({})),
    SessionTitle: vi.fn(async () => ''),
    WakeTab: vi.fn(async () => {}),
    Changes: vi.fn(async () => null),
    ExistingFiles: vi.fn(async () => ({})),
  },
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('../lib/i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => false, i18n: { locale: 'en' } }))

import ToolCard from './ToolCard.svelte'
import { svc } from '../lib/bridge'
import { composerModes } from '../lib/modes'
import { planReviews } from '../lib/planReview.svelte'
import { TabState } from '../lib/tab.svelte'
import { fromHistory } from '../lib/transcript'

const REFUSED = 'The user did not approve plan demo. Plan mode stays on.\nReply in one short sentence.'
const propose = (id: string, text = REFUSED) => [
  { role: 'assistant', content: [{ type: 'toolCall', id, name: 'bash', arguments: { command: 'propose demo' } }] },
  { role: 'toolResult', toolCallId: id, toolName: 'bash', content: [{ type: 'text', text }], details: { toolCommands: [{ tool: 'propose', inner: { planFilePath: 'local://demo-plan.md', planExists: true } }] } },
]
const APPROVED = { role: 'developer', content: [{ type: 'text', text: 'Plan approved.\n- History usable' }], synthetic: true }
const COMMANDS = [{ name: 'plan', source: 'builtin' as const }, { name: 'plan-review', source: 'builtin' as const }]
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms)).then(() => flushSync())

let app: Record<string, unknown> | null = null
beforeEach(() => {
  Object.assign(omp, { plan: false, files: 1, late: false, refusesPlan: false })
  omp.sent.length = 0
  vi.clearAllMocks()
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function tabWith(messages: object[], plan = false) {
  omp.plan = plan
  const tab = new TabState('tab-1', '/w', { sessionId: 's', sessionFile: '/s/a.jsonl', planModeEnabled: plan, isSettled: true })
  omp.emit = (f) => tab.handle(f)
  tab.commands = COMMANDS
  tab.transcript = fromHistory(messages)
  return tab
}
const modeMenu = (tab: TabState) => composerModes(tab, { openGoal: () => {}, openGuidedGoal: () => {}, openLoop: () => {}, now: 0 })[0].actions.map((a) => a.id)
const marks = (tab: TabState) => tab.transcript.messages.flatMap((m) => (m.mark?.kind === 'plan' ? [m.mark.on] : []))
const commandLines = (tab: TabState) => tab.transcript.messages.filter((m) => m.role === 'command').map((m) => m.command)

function card(tab: TabState, id: string) {
  const reviews = { call: () => tab.refusedPlan, block: () => tab.planBlock, open: () => void tab.planReview.open() }
  app = mount(ToolCard, { target: document.body, props: { run: tab.transcript.tools[id] }, context: new Map([[planReviews, reviews]]) })
  flushSync()
}
const button = () => document.querySelector<HTMLButtonElement>('.review')

describe('the card of the plan', () => {
  test('refused, then reviewed and approved: the question is that of a proposal, the work starts, and the button is gone', async () => {
    const tab = tabWith(propose('c1'), true)
    card(tab, 'c1')
    button()!.click()
    await wait()
    expect(omp.sent).toEqual(['/plan-review'])
    expect(tab.ui.map((r) => r.planFilePath)).toEqual(['/s/local/new-plan.md'])
    expect([tab.phase, tab.working, tab.sleepy, button()]).toEqual(['needsYou', false, false, null])
    await tab.answer(tab.ui[0].id, { value: 'Approve and execute' })
    tab.handle({ type: 'agent_start' })
    tab.handle({ type: 'message_start', messageId: 'm1', message: APPROVED })
    await wait()
    // The divider is ahead of the work, not after it.
    expect(tab.transcript.messages.slice(-2).map((m) => m.mark?.kind ?? m.role)).toEqual(['plan', 'developer'])
    expect([tab.planMode, tab.refusedPlan, button()]).toEqual([false, '', null])
    expect(commandLines(tab)).toEqual([])
  })

  test('only the last plan has the button; an approval, in its question or in a review, takes it away, as it is read again too', () => {
    const last = (...m: object[][]) => tabWith(m.flat(), true).refusedPlan
    expect(last(propose('c1'), propose('c2'))).toBe('c2')
    expect(last(propose('c1'), propose('c2', 'Plan approved.\n- History'))).toBe('')
    expect(last(propose('c1'), [APPROVED])).toBe('')
    expect(last(propose('c1'), [APPROVED], propose('c2'))).toBe('c2')
    expect(last(propose('c1', 'Plan demo was not approved, and plan mode is off. Do not call `propose`.'))).toBe('c1')
    expect(last([{ role: 'user', content: REFUSED }])).toBe('')
  })

  test('an omp without the command offers nothing, in the card or the menu', () => {
    const tab = tabWith(propose('c1'), true)
    expect(modeMenu(tab)).toEqual(['review', 'off'])
    tab.commands = COMMANDS.slice(0, 1)
    card(tab, 'c1')
    expect([button(), modeMenu(tab)]).toEqual([null, ['off']])
  })

  test('with the agent at work it says why it waits, and sends nothing', async () => {
    const tab = tabWith(propose('c1'), true)
    tab.busy = true
    card(tab, 'c1')
    expect(button()!.title).toBe('plan.busy')
    button()!.click()
    await wait()
    expect([omp.sent, tab.toasts.map((x) => x.text)]).toEqual([[], ['plan.busy']])
  })
})

describe('with plan mode off, as in a conversation opened again', () => {
  async function opened() {
    const tab = tabWith(propose('c1'))
    expect(modeMenu(tab)).toEqual(['on'])
    void tab.planReview.open()
    await wait()
    expect(omp.sent).toEqual(['/plan on', '/plan-review'])
    expect(tab.ui).toHaveLength(1)
    return tab
  }

  test('closed without an answer, the mode is off again and nothing of it stays', async () => {
    const tab = await opened()
    await tab.answer(tab.ui[0].id, { cancelled: true })
    await wait()
    expect(omp.sent.at(-1)).toBe('/plan off')
    expect([tab.planMode, marks(tab), commandLines(tab), tab.refusedPlan]).toEqual([false, [], [], 'c1'])
  })

  test('to refine, the mode stays on, and its divider says so', async () => {
    const tab = await opened()
    await tab.answer(tab.ui[0].id, { value: 'Refine plan' })
    await wait()
    expect([omp.sent.length, tab.planMode, marks(tab)]).toEqual([2, true, [true]])
  })

  test('approved, the mode is off with no divider', async () => {
    const tab = await opened()
    await tab.answer(tab.ui[0].id, { value: 'Approve and execute' })
    tab.handle({ type: 'agent_start' })
    await wait()
    expect([omp.sent.length, tab.planMode, marks(tab)]).toEqual([2, false, []])
  })

  test('a message sent meanwhile closes the question: the agent got it in plan mode, which stays', async () => {
    const tab = await opened()
    tab.handle({ type: 'agent_start' })
    tab.handle({ type: 'extension_ui_request', method: 'cancel', id: 'x', targetId: tab.ui[0].id })
    await wait()
    expect([tab.ui.length, omp.sent.length, marks(tab)]).toEqual([0, 2, [true]])
  })

  test('closed by omp with no turn, or refused for want of a plan, the mode goes off', async () => {
    const tab = await opened()
    tab.handle({ type: 'extension_ui_request', method: 'cancel', id: 'x', targetId: tab.ui[0].id })
    await wait()
    expect([tab.planMode, marks(tab)]).toEqual([false, []])
    omp.files = 0
    void tab.planReview.open()
    await wait(40)
    expect([tab.planMode, marks(tab), tab.toasts.map((x) => x.text)]).toEqual([false, [], ['No plan to review yet.']])
  })

  test('a mode that cannot be turned on says why: a goal, or what omp says', async () => {
    const tab = tabWith(propose('c1'))
    tab.goal = { enabled: true, mode: 'active', goal: { status: 'active', objective: 'x' } } as never
    await tab.planReview.open()
    tab.goal = null
    omp.refusesPlan = true
    await tab.planReview.open()
    expect(tab.toasts.map((x) => x.text)).toEqual(['plan.goal', 'Plan mode is disabled.'])
    expect(omp.sent).toEqual(['/plan on'])
  })

  test('the omp that asked ends: the one after it is taken out of plan mode', async () => {
    const tab = await opened()
    tab.onRestarting(1, 3, 'omp exited')
    expect([tab.ui.length, tab.planReview.active]).toEqual([0, false])
    await tab.onRestarted({ sessionId: 's', planModeEnabled: true }, false)
    await wait()
    expect([omp.sent.at(-1), tab.planMode]).toEqual(['/plan off', false])
  })
})

test('a tab that sleeps wakes first, and does not sleep while the question is open', async () => {
  const tab = tabWith(propose('c1'), true)
  tab.onSlept()
  void tab.planReview.open()
  await wait()
  expect([omp.sent, tab.ui.length]).toEqual([[], 0])
  expect(svc.WakeTab).toHaveBeenCalledTimes(1)
  await tab.onWoke({ sessionId: 's', sessionFile: '/s/a.jsonl', planModeEnabled: true }, false, false)
  await wait()
  expect([tab.ui.length, tab.sleepy]).toEqual([1, false])
  await tab.answer(tab.ui[0].id, { cancelled: true })
  expect([tab.sleepy, tab.planMode]).toEqual([true, true])
})

describe('typed', () => {
  test('it asks with no line of its own, each time, also when omp answers the command only after the choice', async () => {
    const tab = tabWith(propose('c1'), true)
    for (const late of [false, true]) {
      omp.late = late
      expect(await tab.send('/plan-review')).toBe(true)
      expect([tab.ui.length, tab.busy]).toEqual([1, false])
      // What another command says meanwhile is its own.
      tab.handle({ type: 'command_output', text: 'usage' })
      await tab.answer(tab.ui[0].id, { cancelled: true })
      await wait(80)
    }
    expect(commandLines(tab)).toEqual([undefined, undefined])
    expect(tab.planMode).toBe(true)
  })

  test('refused, it shows with what omp says under it', async () => {
    const tab = tabWith([])
    await tab.send('/plan-review')
    expect(tab.transcript.messages.map((m) => [m.command, m.content])).toEqual([['/plan-review', 'Plan mode is not active.']])
  })
})
