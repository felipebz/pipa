import { beforeEach, describe, expect, test, vi } from 'vitest'
import { frames, names, recording, type Line } from './__fixtures__/recordings'
import { call, svc, type SavedTab } from './bridge'
import { TabState, TODO_HIDE_MS, reloadFreeTabs } from './tab.svelte'
import { savedTab } from './restore'
import { reloadAfterUpdate } from './ompUpdate.svelte'
import type { AttentionEvent } from './attention'
import { CONTINUATION } from './goal'
import { injectOf, latestTurn, turnsOf } from './btw'
import { fromHistory, isBtwInject, markKind, newTranscript, startsTurn, type ContextMark, type Mark } from './transcript'
import { modesOf } from './context'
import { breakdown } from './__fixtures__/contextBreakdown'
import { fromContent, type ImageContent } from './images'
import { trimEntries } from './__fixtures__/entries'
import { phasesFrom, progress, withContent, withStatus, type TodoPhase } from './todos'
import { contentText } from './format'
import { draftFrom, serialize } from './chips'
import { resolveSelector, type PickerRow } from './modelMentions'
import { mentionParts, mentionText } from './promptMentions'
import type { ChangeList, ChangedFile } from './changes'

// The recording being replayed answers every bridge call.
const replayer = vi.hoisted(() => ({ next: (_command: string, _params?: Record<string, unknown>): unknown => undefined }))
vi.mock('./bridge', () => ({
  call: vi.fn(async (_tab: string, command: string, params?: Record<string, unknown>) => replayer.next(command, params)),
  svc: {
    Messages: vi.fn(async () => replayer.next('get_messages')),
    SessionTitle: vi.fn(async () => ''),
    Entries: vi.fn(async () => trimEntries(replayer.next('get_entries'))),
    ForkTab: vi.fn(async () => {
      replayer.next('fork')
      const file = (replayer.next('get_state') as { sessionFile: string }).sessionFile
      return { file, planLost: '', copyPlanLost: '', problem: '' }
    }),
    Respond: vi.fn(async () => {}),
    SubagentTranscript: vi.fn(async () => []),
    RestartTab: vi.fn(async () => {}),
    ReloadTab: vi.fn(async () => {}),
    Changes: vi.fn(async () => ({ repo: false, root: "", prefix: "", files: [] })),
    ApprovalMode: vi.fn(async () => ({ profile: 'yolo', own: '' })),
    SetTabApprovalMode: vi.fn(async () => {}),
    SetProfileApprovalMode: vi.fn(async (_id: string, mode: string) => ({ profile: mode, own: '' })),
  },
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => false }))

beforeEach(() => vi.clearAllMocks())

/** What the tab reads by commands of its own, as a session opens or settles, and what omp answers with nothing there. */
const OWN_READS: Record<string, string> = {
  '/jobs': 'No background jobs running.',
  '/dirs': 'Workspace directories:\n  /work/proj (working directory)',
}
const messageOf = (params: unknown) => (params as { message?: string } | undefined)?.message ?? ''
const ownRead = (params: unknown) => messageOf(params) in OWN_READS

const CONTEXT_COMMAND = /^\/(compact|shake|handoff)\b/

/**
 * Where a context menu action starts, for the command line at i: the
 * get_state and get_session_stats it sends right before its command, with no
 * frame in between. A command typed in the composer has no such read.
 */
function contextAction(lines: Line[], i: number): number | null {
  const sent: number[] = []
  for (let j = i - 1; j >= 0 && sent.length < 2; j--) {
    if (!lines[j].pipa) return null
    if (lines[j].pipa === 'sent') sent.unshift(j)
  }
  return sent.length === 2 && lines[sent[0]].command === 'get_state' && lines[sent[1]].command === 'get_session_stats' ? sent[0] : null
}

/**
 * Replays a recording through TabState: frames go to handle(), and each
 * command the UI sent is repeated through the TabState method that sends it.
 * The mocked bridge answers every call with the next recorded response to the
 * same command, so refresh() and abort() see what the real UI saw.
 * `at` runs after each line with the tab and that line.
 */
async function play(name: string, at?: (tab: TabState, line: Line, n: number) => void): Promise<TabState> {
  const lines = recording(name)
  let pos = 0
  // An action that reads get_state before its command (the context menu's)
  // replays from that read: `from` is where the next response is looked for.
  let from: number | null = null
  const next = (command: string) => {
    const start = from ?? pos
    const i = lines.findIndex((l, j) => j >= start && l.pipa === 'response' && l.command === command)
    if (from != null && i >= 0) from = i + 1
    const r = i >= 0 ? lines[i] : undefined
    if (r?.error) throw new Error(r.error)
    return r?.data
  }
  // Recorded before the tab had reads of its own: their omp answers that there is nothing.
  replayer.next = (command, params) => {
    if (command !== 'prompt' || !ownRead(params)) return next(command)
    tab.handle({ type: 'command_output', text: OWN_READS[messageOf(params)] })
    return { agentInvoked: false }
  }

  const tab = new TabState('tab-1', '/work/proj', next('get_state'))
  let lastSent = ''
  /** recorded get_btw_history reads so far: the panel's and the tab's own */
  let histories = 0
  for (; pos < lines.length; pos++) {
    const l = lines[pos]
    if (!l.pipa) tab.handle(l)
    else if (l.pipa === 'sent') {
      const p = l.params ?? {}
      const previous = lastSent
      lastSent = l.command ?? ''
      switch (l.command) {
        case 'cancel_subagent':
          // One click on "Cancel subagents" sends one cancel_subagent per subagent.
          if (previous !== 'cancel_subagent') await tab.subagents.cancel()
          break
        case 'prompt': {
          const message = String(p.message)
          const start = contextAction(lines, pos)
          if (start != null && CONTEXT_COMMAND.test(message)) {
            // The context menu: refresh, then the command.
            const [name, word] = message.slice(1).split(' ')
            const modes = modesOf(tab.commands, name) ?? []
            const mode = modes.some((m) => m.name === word) ? word : undefined
            from = start
            await tab.context.command(name === 'compact' ? markKind(mode) : (name as ContextMark['kind']), message, mode)
            from = null
            break
          }
          const plan = /^\/plan (on|off)$/.exec(message)
          if (plan) {
            // The composer's plan chip. It waits for omp's answer, a line further on.
            void tab.setPlanMode(plan[1] === 'on')
            break
          }
          const mode = p.streamingBehavior === 'steer' || p.streamingBehavior === 'followUp' ? p.streamingBehavior : 'prompt'
          await tab.send(message, mode, fromContent(p.images as ImageContent[] | undefined))
          break
        }
        case 'clear_context':
          from = contextAction(lines, pos)
          await tab.context.clear()
          from = null
          break
        case 'abort_and_restore_queue':
          await tab.abort()
          break
        case 'extension_ui_response': {
          const { id, ...response } = p
          await tab.answer(String(id), response)
          break
        }
        case 'get_messages':
          await tab.loadHistory()
          break
        case 'navigate_tree':
          // After a fork, Go moves the tab back to the branch it was on.
          if (previous !== 'get_tree') await tab.navigate(String(p.entryId), !!p.summarize)
          break
        case 'fork':
          await tab.forkAt(String(p.entryId))
          break
        case 'set_todos':
          await tab.editTodos(phasesFrom(p.phases))
          break
        case 'goal':
          if (p.op === 'create') await tab.createGoal(String(p.objective), p.token_budget as number | undefined)
          else await tab.goalCommand(p as { op: 'pause' | 'resume' | 'drop' })
          break
        case 'btw':
          await tab.askBtw(String(p.question), p.recordId as string | undefined)
          break
        case 'btw_cancel':
          await tab.cancelBtw()
          break
        case 'get_btw_history': {
          // The panel reads the topics as it opens; the tab reads them itself when the session changes.
          histories++
          const sentByTab = vi.mocked(call).mock.calls.filter((c) => c[1] === 'get_btw_history').length
          if (sentByTab < histories) await tab.loadBtw()
          break
        }
        // get_state, get_session_stats and get_subagents come from refresh() and
        // loadHistory(); the rest are sent by the Go side.
      }
    }
    // Lets the refresh() calls that handle() starts finish against the mock.
    for (let i = 0; i < 20; i++) await Promise.resolve()
    at?.(tab, l, pos)
  }
  return tab
}

const finalText = (tab: TabState) => {
  const last = tab.transcript.messages.at(-1)
  return Array.isArray(last?.content) ? last.content.map((b: { text?: string }) => b.text ?? '').join('') : ''
}

test.each(names)(
  '%s ends idle, without dialogs, toasts or streaming messages',
  async (name) => {
    const tab = await play(name)
    expect(tab.busy).toBe(false)
    expect(tab.activity).toBe('')
    expect(tab.ui).toEqual([])
    expect(tab.toasts).toEqual([])
    expect(tab.queue).toEqual({ steering: [], followUp: [] })
    expect(tab.transcript.messages.some((m) => m.streaming)).toBe(false)
    expect(tab.closed).toBeNull()
  },
)

describe('busy and commands', () => {
  test('busy from agent_start until the session settles', async () => {
    const seen: string[] = []
    const tab = await play('markdown', (tab, l) => {
      if (l.type === 'agent_start' || l.type === 'message_update' || l.type === 'session_settled') seen.push(`${l.type}:${tab.busy}`)
    })
    expect(seen[0]).toBe('agent_start:true')
    expect(seen.filter((s) => s.startsWith('message_update')).every((s) => s.endsWith(':true'))).toBe(true)
    expect(seen.at(-1)).toBe('session_settled:false')
    expect(tab.title).toBe('Think about how to organize the project')
  })

  test('slash commands come from available_commands_update', async () => {
    const tab = await play('markdown')
    expect(tab.commands.length).toBeGreaterThan(0)
    expect(tab.commands.every((c: { source?: string }) => c.source === 'builtin')).toBe(true)
  })
})

describe('dialogs', () => {
  test('tool approval waits in ui until answered', async () => {
    let pending: unknown[] = []
    let afterAnswer: unknown[] | undefined
    await play('approval', (tab, l) => {
      if (l.type === 'extension_ui_request' && l.method === 'select') pending = [...tab.ui]
      if (l.pipa === 'sent' && l.command === 'extension_ui_response') afterAnswer = [...tab.ui]
    })
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({
      method: 'select',
      approval: true,
      title: 'Allow tool: bash\nCommand: echo approved',
      options: ['Approve', 'Approve bash for this session', 'Deny'],
    })
    expect(afterAnswer).toEqual([])
    expect(svc.Respond).toHaveBeenCalledWith('tab-1', { id: (pending[0] as { id: string }).id, value: 'Approve' })
  })

  test('an approval request knows the call it approves, or the call a nested one runs in', async () => {
    const seen: unknown[] = []
    let waitingAfter: string[] = []
    const tab = await play('approvals', (tab, l) => {
      if (l.type === 'extension_ui_request' && l.method === 'select') {
        const target = tab.approvalTargetOf(tab.ui[0])
        seen.push({
          tool: target?.run.name,
          nested: target?.nested,
          subagent: target?.subagent?.id,
          waiting: [...tab.awaitingApproval].map((id) => tab.transcript.tools[id]?.name),
          path: target?.run.args.path,
          command: target?.run.args.command,
        })
      }
      if (l.pipa === 'sent' && l.command === 'extension_ui_response') waitingAfter = [...tab.awaitingApproval]
    })
    expect(seen).toEqual([
      { tool: 'write', nested: false, subagent: undefined, waiting: ['write'], path: 'notes.txt', command: undefined },
      { tool: 'edit', nested: false, subagent: undefined, waiting: ['edit'], path: undefined, command: undefined },
      { tool: 'bash', nested: false, subagent: undefined, waiting: ['bash'], path: undefined, command: 'ls -la && echo done' },
      { tool: 'eval', nested: false, subagent: undefined, waiting: ['eval'], path: undefined, command: undefined },
      // The write an eval cell asked for has no start frame: the request points at the eval.
      { tool: 'eval', nested: true, subagent: undefined, waiting: ['eval'], path: undefined, command: undefined },
      { tool: 'task', nested: false, subagent: undefined, waiting: ['task'], path: undefined, command: undefined },
    ])
    expect(waitingAfter).toEqual([])
    // The answers are omp's options, as before.
    expect(vi.mocked(svc.Respond).mock.calls.map((c) => c[1]?.value)).toEqual(['Approve', 'Approve', 'Deny', 'Approve', 'Deny', 'Approve'])
    // A subagent's own calls ran without a request: omp asks only for the main agent's.
    expect(tab.subagents.list.map((s) => s.id)).toEqual(['ShellStep'])
  })

  test('a request without a known call has no target, as from an omp before toolCallId', async () => {
    let target: unknown = 'unset'
    await play('approval', (tab, l) => {
      if (l.type === 'extension_ui_request' && l.method === 'select') target = tab.approvalTargetOf(tab.ui[0])
    })
    expect(target).toBeNull()
  })

  test('ask form waits in ui until answered', async () => {
    let pending: unknown[] = []
    const tab = await play('ask', (tab, l) => {
      if (l.type === 'extension_ui_request' && l.method === 'form') pending = [...tab.ui]
    })
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ method: 'form' })
    expect(svc.Respond).toHaveBeenCalledWith('tab-1', { id: (pending[0] as { id: string }).id, data: { db: 'Postgres' } })
    expect(finalText(tab)).toContain('"db": "Postgres"')
  })

  test('setWidget requests never become dialogs', async () => {
    const tab = await play('subagents')
    expect(tab.ui).toEqual([])
  })
})

/** What omp saved for subagent id: the messages its live events ended with. */
function savedTranscript(name: string, id: string): unknown[] {
  return frames(name).flatMap((f) =>
    f.type === 'subagent_event' && f.payload?.id === id && f.payload.event?.type === 'message_end' ? [f.payload.event.message] : [],
  )
}

describe('subagents', () => {
  test('list, status, progress and live transcript', async () => {
    let runningMid = 0
    const tab = await play('subagents', (tab, l) => {
      if (l.type === 'subagent_progress') runningMid = Math.max(runningMid, tab.subagents.running)
    })
    expect(runningMid).toBe(2)
    const list = tab.subagents.list
    expect(list.map((s) => s.id).sort()).toEqual(['MapRoutes', 'ReviewTests'])
    const task = Object.values(tab.transcript.tools).find((r) => r.name === 'task')
    for (const s of list) {
      expect(s.status).toBe('completed')
      expect(s.agent).toBe('task')
      expect(s.parentToolCallId).toBe(task?.id)
      expect(s.progress).toBeDefined()
      expect(s.endedAt).toBeGreaterThanOrEqual(s.startedAt)
      const roles = s.transcript.messages.map((m) => m.role)
      expect(roles).toContain('user')
      expect(roles.at(-1)).toBe('assistant')
      expect(s.transcript.messages.some((m) => m.streaming)).toBe(false)
    }
    expect(tab.subagents.running).toBe(0)
  })

  test('after an abort the tab keeps working until background subagents finish', async () => {
    let atAbort: Record<string, unknown> | undefined
    const tab = await play('subagents-abort', (tab, l) => {
      if (l.pipa === 'response' && l.command === 'abort_and_restore_queue') {
        atAbort = { busy: tab.busy, working: tab.working, running: tab.subagents.running, canCancel: tab.subagents.canCancel }
      }
    })
    // omp's abort stops the main loop only; the subagents run on and the tab shows it.
    expect(atAbort).toEqual({ busy: false, working: true, running: 2, canCancel: true })
    expect(tab.subagents.list.map((s) => s.status)).toEqual(['completed', 'completed'])
    expect(tab.working).toBe(false)
    expect(tab.subagents.canCancel).toBe(false)
  })

  test('the cancel button is offered while the agent waits for its subagents, not while it runs', async () => {
    const seen = new Set<string>()
    await play('subagents', (tab, l) => {
      if (l.type === 'subagent_progress') seen.add(`looping=${tab.looping} canCancel=${tab.subagents.canCancel}`)
    })
    // Progress arrives during the task call (loop running) and after the agent yielded to wait.
    expect([...seen].sort()).toEqual(['looping=false canCancel=true', 'looping=true canCancel=false'])
  })

  test('a prompt sent after the abort is a new prompt, not a steer', async () => {
    let sent: Promise<boolean> | undefined
    await play('subagents-abort', (tab, l) => {
      if (l.pipa === 'response' && l.command === 'abort_and_restore_queue') sent = tab.send('what now?')
    })
    await sent
    expect(call).toHaveBeenCalledWith('tab-1', 'prompt', { message: 'what now?' })
  })

  test('cancelling the subagents left by an abort reports the ones that fail', async () => {
    let cancelled: Promise<void> | undefined
    let tabAtAbort: TabState | undefined
    await play('subagents-abort', (tab, l) => {
      if (l.pipa !== 'response' || l.command !== 'abort_and_restore_queue') return
      const next = replayer.next
      replayer.next = (command, params) => {
        if (command === 'cancel_subagent' && params?.subagentId === 'ReviewTests') throw new Error('tombstone write failed')
        return command === 'cancel_subagent' ? { cancelled: true } : next(command, params)
      }
      tabAtAbort = tab
      cancelled = tab.subagents.cancel()
    })
    await cancelled
    expect(call).toHaveBeenCalledWith('tab-1', 'cancel_subagent', { subagentId: 'MapRoutes' })
    expect(call).toHaveBeenCalledWith('tab-1', 'cancel_subagent', { subagentId: 'ReviewTests' })
    expect(tabAtAbort?.toasts.map((t) => t.level)).toEqual(['error'])
  })

  test('cancel subagents left running by an abort', async () => {
    let offered: boolean | undefined
    const tab = await play('subagents-cancel', (tab, l) => {
      if (l.pipa === 'sent' && l.command === 'cancel_subagent' && offered === undefined) offered = tab.subagents.canCancel
    })
    expect(offered).toBe(true)
    expect(vi.mocked(call).mock.calls.filter((c) => c[1] === 'cancel_subagent').map((c) => c[2])).toEqual([
      { subagentId: 'ReviewTests' },
      { subagentId: 'MapRoutes' },
    ])
    expect(tab.subagents.list.map((s) => s.status)).toEqual(['aborted', 'aborted'])
    expect(tab.working).toBe(false)
    expect(tab.subagents.canCancel).toBe(false)
    expect(tab.toasts).toEqual([])
  })

  test('reopening a conversation with cancelled subagents shows them cancelled', async () => {
    const tab = await play('reopen-cancelled')
    expect(tab.subagents.list.map((s) => [s.id, s.status, s.fromHistory])).toEqual(
      expect.arrayContaining([
        ['MapRoutes', 'aborted', true],
        ['ReviewTests', 'aborted', true],
      ]),
    )
    expect(tab.subagents.running).toBe(0)
  })

  test('a live subagent transcript is read through omp', async () => {
    const tab = await play('subagents')
    tab.subagents.byId.MapRoutes.transcript = newTranscript()
    await tab.subagents.loadTranscript('MapRoutes')
    expect(call).toHaveBeenCalledWith('tab-1', 'get_subagent_messages', { subagentId: 'MapRoutes' })
    expect(svc.SubagentTranscript).not.toHaveBeenCalled()
  })

  test('on another machine a transcript is read through omp, each time it opens and when the subagent ends', async () => {
    vi.mocked(svc.SubagentTranscript).mockClear()
    const said = (text: string) => ({ messages: [{ role: 'assistant', content: [{ type: 'text', text }] }] })
    let answer = said('one')
    const answers = vi.mocked(call).getMockImplementation()!
    vi.mocked(call).mockImplementation(async (_tab, command) => (command === 'get_subagent_messages' ? answer : null))
    const tab = new TabState('tab-1', '/srv', { sessionFile: '/there/a.jsonl' }, '', 'box')
    const read = () => tab.subagents.byId.Scout.transcript.messages.map((m) => m.content)
    tab.handle({ type: 'subagent_lifecycle', payload: { id: 'Scout', agent: 'task', index: 0, status: 'started' } })
    tab.subagents.selected = 'Scout'
    await tab.subagents.loadTranscript('Scout')
    expect(read()).toEqual([said('one').messages[0].content])
    answer = said('two')
    await tab.subagents.loadTranscript('Scout')
    expect(read()).toEqual([said('two').messages[0].content])
    answer = said('three')
    tab.handle({ type: 'subagent_lifecycle', payload: { id: 'Scout', agent: 'task', index: 0, status: 'completed' } })
    await vi.waitFor(() => expect(read()).toEqual([said('three').messages[0].content]))
    // Neither one of a reopened conversation: its folder is there.
    tab.subagents.byId.Scout.fromHistory = true
    await tab.subagents.loadTranscript('Scout')
    expect(svc.SubagentTranscript).not.toHaveBeenCalled()
    vi.mocked(call).mockImplementation(answers)
  })

  test('reopening a conversation restores its subagents from history', async () => {
    const tab = await play('reopen-subagents')
    expect(tab.transcript.messages).toHaveLength(6)
    const task = Object.values(tab.transcript.tools).find((r) => r.name === 'task')
    const list = [...tab.subagents.list].sort((a, b) => a.index - b.index)
    expect(list.map((s) => [s.id, s.agent, s.status, s.assignment, s.progress?.durationMs])).toEqual([
      ['MapRoutes', 'task', 'completed', "List the project's HTTP routes.", 1066],
      ['ReviewTests', 'task', 'completed', 'Review the test coverage.', 1070],
    ])
    for (const s of list) {
      expect(s.fromHistory).toBe(true)
      expect(s.parentToolCallId).toBe(task?.id)
      expect(s.endedAt).toBe(s.startedAt + s.progress.durationMs)
    }
    expect(tab.subagents.running).toBe(0)
    expect(tab.working).toBe(false)

    // The panel opens the transcript omp saved next to the session file.
    const saved = savedTranscript('subagents', 'MapRoutes')
    vi.mocked(svc.SubagentTranscript).mockResolvedValueOnce(saved)
    await tab.subagents.loadTranscript('MapRoutes')
    expect(svc.SubagentTranscript).toHaveBeenCalledWith(tab.id, tab.state.sessionFile, 'MapRoutes')
    expect(call).not.toHaveBeenCalledWith('tab-1', 'get_subagent_messages', expect.anything())
    expect(tab.subagents.byId.MapRoutes.transcript.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(saved).toHaveLength(2)
  })
})

describe('session entries', () => {
  test('entries that cannot be read say why, until a read succeeds', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    vi.mocked(svc.Entries).mockRejectedValueOnce(new Error('RPC response exceeded the transport limit'))
    await tab.loadEntries(true)
    expect(tab.entries).toEqual([])
    expect(tab.entriesError).toBe('RPC response exceeded the transport limit')
    vi.mocked(svc.Entries).mockResolvedValueOnce({ entries: [{ id: 'u1', type: 'message', time: '', role: 'user', text: 'hi' }], leafId: 'u1' } as never)
    await tab.loadEntries(true)
    expect(tab.entries.map((e) => e.id)).toEqual(['u1'])
    expect(tab.entriesError).toBe('')
  })

  // The only word of it on another machine, whose tool updates do not come.
  test('one that says what a background command changed gives it its files', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.handle({ type: 'tool_execution_start', toolCallId: 'c', toolName: 'bash', args: { command: 'x' } })
    tab.handle({ type: 'tool_execution_end', toolCallId: 'c', toolName: 'bash', result: { content: [], details: { async: { state: 'running', type: 'bash' } } } })
    const changes = [{ tool: 'write', args: { path: '/work/proj/a.txt', content: 'x' } }]
    vi.mocked(svc.Entries).mockResolvedValueOnce({ entries: [{ id: 'j', type: 'custom', time: '', changes: { toolCallId: 'c', changes } }], leafId: 'j' } as never)
    await tab.loadEntries()
    expect([tab.transcript.tools.c.status, [...tab.changes.touched]]).toEqual(['done', ['/work/proj/a.txt']])
  })
})

describe('queue and abort', () => {
  test('a follow-up queued mid-reply goes back to the editor on abort', async () => {
    let queued: unknown
    const tab = await play('queue-abort', (tab, l) => {
      if (l.type === 'queue_update' && Array.isArray(l.followUp) && l.followUp.length) queued = { ...tab.queue }
    })
    expect(queued).toEqual({ steering: [], followUp: ['then summarize it in one line'] })
    expect(tab.draft.restored).toBe('then summarize it in one line')
    expect(tab.editorText).toBeNull()
    expect(tab.transcript.messages.at(-1)?.stopReason).toBe('aborted')
  })

  test('images taken back by an abort return to the draft with the text', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.draft.images.push({ mimeType: 'image/png', data: 'AAA' })
    replayer.next = (command) =>
      command === 'abort_and_restore_queue'
        ? { steering: [{ text: 'use this', images: [{ type: 'image', mimeType: 'image/webp', data: 'BBB' }] }], followUp: [{ text: 'then this' }] }
        : undefined
    await tab.abort()
    expect(tab.draft.restored).toBe('use this\n\nthen this')
    // Added after what the draft already had.
    expect(tab.draft.images).toEqual([
      { mimeType: 'image/png', data: 'AAA' },
      { mimeType: 'image/webp', data: 'BBB' },
    ])
    expect(tab.toasts).toEqual([])
  })

  test('removing a queued message brings back its text and images; dropped images are reported', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = (command) =>
      command === 'remove_queued_message' ? { removed: true, images: [{ type: 'image', mimeType: 'image/png', data: 'CCC' }] } : undefined
    await tab.removeQueued('look at this', 'followUp')
    expect(call).toHaveBeenCalledWith('tab-1', 'remove_queued_message', { message: 'look at this', queue: 'followUp' })
    expect(tab.draft.restored).toBe('look at this')
    expect(tab.draft.images).toEqual([{ mimeType: 'image/png', data: 'CCC' }])

    replayer.next = (command) => (command === 'remove_queued_message' ? { removed: true, imagesDropped: true } : undefined)
    await tab.removeQueued('and this', 'steering')
    expect(tab.toasts.map((t) => [t.level, t.text])).toEqual([['warning', 'composer.imagesDropped']])

    // Already delivered: nothing comes back.
    tab.draft.restored = null
    replayer.next = (command) => (command === 'remove_queued_message' ? { removed: false } : undefined)
    await tab.removeQueued('gone', 'steering')
    expect(tab.draft.restored).toBeNull()
  })

  test('promoting a follow-up sends its text; promoted: false is no error', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = (command) => (command === 'promote_queued_message' ? { promoted: true } : undefined)
    await tab.promoteQueued('do it now')
    expect(call).toHaveBeenCalledWith('tab-1', 'promote_queued_message', { message: 'do it now' })

    replayer.next = (command) => (command === 'promote_queued_message' ? { promoted: false } : undefined)
    await tab.promoteQueued('already delivered')
    expect(tab.toasts).toEqual([])
  })
})

describe('the user\'s shell commands', () => {
  const run = (tab: TabState) => tab.transcript.messages.filter((m) => m.role === 'bashExecution')

  test('the command shows running, then as what omp answered; !! asks to keep it out of the context', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    let finish: (r: unknown) => void = () => {}
    replayer.next = (command) => (command === 'bash' ? new Promise((r) => (finish = r)) : undefined)
    const pending = tab.runShell('git status', true)
    expect(call).toHaveBeenCalledWith('tab-1', 'bash', { command: 'git status', excludeFromContext: true })
    expect(tab.shellRunning).toBe(true)
    expect(run(tab).map((m) => [m.command, m.shell?.running, m.shell?.excluded])).toEqual([['git status', true, true]])

    finish({ output: 'clean\n', exitCode: 0, cancelled: false, truncated: false })
    expect(await pending).toBe(true)
    expect(tab.shellRunning).toBe(false)
    expect(run(tab).map((m) => m.shell)).toEqual([{ output: 'clean\n', exitCode: 0, cancelled: false, truncated: false, excluded: true, running: false, ms: expect.any(Number) }])
  })

  test('a command without !! sends no excludeFromContext', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = (command) => (command === 'bash' ? { output: '', exitCode: 0, cancelled: false, truncated: false } : undefined)
    await tab.runShell('ls', false)
    expect(call).toHaveBeenCalledWith('tab-1', 'bash', { command: 'ls' })
  })

  test('cancelling asks omp to abort; its answer marks the command cancelled', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    let finish: (r: unknown) => void = () => {}
    replayer.next = (command) => (command === 'bash' ? new Promise((r) => (finish = r)) : undefined)
    const pending = tab.runShell('sleep 60', false)
    await tab.abortShell()
    expect(call).toHaveBeenCalledWith('tab-1', 'abort_bash')
    finish({ output: 'partial', cancelled: true, truncated: false })
    await pending
    expect(run(tab)[0].shell).toMatchObject({ cancelled: true, running: false, output: 'partial' })
  })

  test('omp refusing the command takes it off the conversation, shows its text and answers false', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = (command) => {
      if (command === 'bash') throw new Error('shell is not available')
    }
    expect(await tab.runShell('ls', false)).toBe(false)
    expect(run(tab)).toEqual([])
    expect(tab.shellRunning).toBe(false)
    expect(tab.toasts.map((t) => [t.level, t.text])).toEqual([['error', 'shell is not available']])
  })

  test('a command runs while the agent answers, a cd too: omp records it at the turn\'s end', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = (command) => (command === 'bash' ? { output: '', exitCode: 0, cancelled: false, truncated: false } : undefined)
    tab.busy = true
    expect(await tab.runShell('ls', false)).toBe(true)
    expect(await tab.runShell('cd /tmp', false)).toBe(true)
    expect(call).toHaveBeenCalledWith('tab-1', 'bash', { command: 'cd /tmp' })
    expect(tab.toasts).toEqual([])
  })

  test('a second command while one runs is refused, not queued', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    let finish: (r: unknown) => void = () => {}
    replayer.next = (command) => (command === 'bash' ? new Promise((r) => (finish = r)) : undefined)
    const first = tab.runShell('sleep 5', false)
    expect(await tab.runShell('ls', false)).toBe(false)
    expect(tab.toasts.map((t) => t.text)).toEqual(['shell.running'])
    finish({ output: '', cancelled: false, truncated: false })
    await first
    expect(run(tab)).toHaveLength(1)
  })

  test('while one runs the tab says closing loses it, and omp does not start again, for its own reasons or for a new mode', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    let finish: (r: unknown) => void = () => {}
    replayer.next = (command) => (command === 'bash' ? new Promise((r) => (finish = r)) : undefined)
    expect(tab.closeRisks).toEqual([])
    const pending = tab.runShell('npm run build', false)
    expect(tab.closeRisks).toEqual(['shell'])
    for (const wanted of [{ kind: 'credentials' }, { kind: 'update', version: '1' }, { kind: 'mcp' }, { kind: 'mcp', endJobs: true }] as const) {
      tab.reloadWanted = wanted
      reloadFreeTabs([tab])
    }
    await tab.approval.setTab('write')
    expect(svc.ReloadTab).not.toHaveBeenCalled()
    expect(svc.SetTabApprovalMode).not.toHaveBeenCalled()

    finish({ output: '', exitCode: 0, cancelled: false, truncated: false })
    await pending
    expect(tab.closeRisks).toEqual([])
    reloadFreeTabs([tab])
    await vi.waitFor(() => expect(svc.ReloadTab).toHaveBeenCalledTimes(1))
  })

  test('the saved command reads back as the live one', () => {
    const saved = fromHistory([{ role: 'bashExecution', command: 'ls', output: 'a', exitCode: 0, cancelled: false, truncated: false, excludeFromContext: true, timestamp: 1 }])
    expect(saved.messages[0]).toMatchObject({ role: 'bashExecution', command: 'ls', shell: { output: 'a', exitCode: 0, cancelled: false, truncated: false, excluded: true, running: false } })
  })
})

describe('sending images', () => {
  const img = { mimeType: 'image/png', data: 'iVBORw0KGgo=', name: 'shot.png' }
  const images = [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }]

  test('send carries the images in all three modes, and an image alone', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = () => undefined
    await tab.send('what is this?', 'prompt', [img])
    expect(call).toHaveBeenLastCalledWith('tab-1', 'prompt', { message: 'what is this?', images })
    // A prompt while busy steers.
    await tab.send('and this?', 'prompt', [img])
    expect(call).toHaveBeenLastCalledWith('tab-1', 'prompt', { message: 'and this?', images, streamingBehavior: 'steer' })
    await tab.send('later', 'followUp', [img])
    expect(call).toHaveBeenLastCalledWith('tab-1', 'prompt', { message: 'later', images, streamingBehavior: 'followUp' })
    tab.busy = false
    await tab.send('', 'prompt', [img])
    expect(call).toHaveBeenLastCalledWith('tab-1', 'prompt', { message: '', images })
  })

  test('a model without image input refuses attachments', async () => {
    const tab = new TabState('tab-1', '/work/proj', { model: { id: 'fake-text-model', input: ['text'] } })
    expect(tab.draft.imagesAllowed).toBe(false)
    await tab.draft.attach([new Blob(['x'], { type: 'image/png' })])
    expect(tab.draft.images).toEqual([])
    expect(tab.toasts.map((t) => t.text)).toEqual(['composer.imagesUnsupported'])

    expect(new TabState('tab-1', '/w', { model: { input: ['text', 'image'] } }).draft.imagesAllowed).toBe(true)
    // No model info: omp decides.
    expect(new TabState('tab-1', '/w', {}).draft.imagesAllowed).toBe(true)
  })
})

test('the files omp read for @ mentions follow the prompt, live and reopened', async () => {
  for (const name of ['mention', 'reopen-mention']) {
    const tab = await play(name)
    const msgs = tab.transcript.messages
    const i = msgs.findIndex((m) => m.role === 'fileMention')
    expect(msgs[i - 1]?.role, name).toBe('user')
    expect(msgs[i].files, name).toEqual([
      { path: 'notes.md', skippedReason: undefined },
      { path: 'my docs/plan.md', skippedReason: undefined },
      { path: 'blob.bin', skippedReason: 'tooLarge' },
    ])
  }
})

describe('^ model mentions', () => {
  const tagged = [
    ['Fake Deep Model · high', 'fake/fake-deep-model:high · m1'],
    ['Fake Text Model', 'fake/fake-text-model · m2'],
  ]
  const shown = (tab: TabState) =>
    tab.transcript.messages
      .filter((m) => m.role === 'user')
      .map((m) =>
        mentionParts(contentText(m.content), m.mentions)
          .filter((p) => p.mention)
          .map((p) => [p.text, `${p.mention!.selector} · ${p.mention!.agent}`]),
      )

  test('the models omp registered show as names, live and reopened; an unknown selector stays text', async () => {
    for (const name of ['model-mention', 'reopen-model-mention']) {
      const tab = await play(name)
      expect(shown(tab), name).toEqual([tagged, [['Fake Deep Model · low', 'fake/fake-deep-model:low · m3']]])
      const first = tab.transcript.messages.find((m) => m.role === 'user')!
      expect(mentionText(contentText(first.content), first.mentions), name).toBe(
        'compare Fake Deep Model · high with Fake Text Model, and ^nope/x stays literal now',
      )
      expect(tab.title, name).toMatch(/^compare Fake Deep Model · high with/)
    }
  })

  test('an edited prompt comes back with its tokens, which turn back into chips', async () => {
    const lines = recording('model-mention')
    const edited = lines.find((l) => l.pipa === 'response' && l.command === 'navigate_tree')?.data
    const editorText = edited && typeof edited === 'object' && 'editorText' in edited ? String(edited.editorText) : ''
    expect(editorText).toBe('compare ^fake/fake-deep-model:high with ^fake/fake-text-model, and ^nope/x stays literal')
    const rows: PickerRow[] = lines.flatMap((l) =>
      l.pipa === 'response' && l.command === 'get_model_picker' && l.data && typeof l.data === 'object' && 'rows' in l.data && Array.isArray(l.data.rows)
        ? l.data.rows
        : [],
    )
    const d = await draftFrom(editorText, async (token) => {
      const m = resolveSelector(token.slice(1), rows)
      return m && { token: `^${m.selector}`, name: m.name }
    })
    expect(d.chips.map((c) => d.text.slice(c.start, c.end))).toEqual(['Fake Deep Model · high', 'Fake Text Model'])
    expect(serialize(d.text, d.chips)).toBe(editorText)
  })
})

test('edits, retries and branch switches reload the branch they move to', async () => {
  const prompts = (tab: TabState) => tab.transcript.messages.filter((m) => m.role === 'user').map((m) => contentText(m.content))
  const seen: string[][] = []
  const tab = await play('branches', (tab, l) => {
    if (l.pipa === 'response' && l.command === 'get_messages') seen.push(prompts(tab))
  })
  const one = ['first question']
  const original = [...one, 'second question']
  const edited = [...one, 'second question edited']
  // edit, retry, ‹, ‹, ›, regenerate, tree jump, back after the fork
  expect(seen).toEqual([one, one, edited, original, edited, one, original, original])
  expect(prompts(tab)).toEqual(original)
  const second = tab.tree.entryOf(tab.transcript.messages.filter((m) => m.role === 'user')[1])!
  expect(tab.tree.siblings(second)).toMatchObject({ index: 0 })
  expect(tab.tree.siblings(second).ids).toHaveLength(4)
})

test('a request passed from /btw starts a turn: it branches and retries as a prompt', async () => {
  // The session ends at a request omp's TUI passed from /btw (text and an
  // image); it is retried, and the branches are switched back to it.
  const turns = (tab: TabState) => tab.transcript.messages.filter(startsTurn).map((m) => `${m.role}: ${contentText(m.content)}`)
  const seen: string[][] = []
  const tab = await play('reopen-btw-inject', (tab, l) => {
    if ((l.pipa === 'response' && l.command === 'get_messages') || l.type === 'agent_end') seen.push(turns(tab))
  })
  const btw = 'custom: Pause and check the failing test in `src/app.go` first.'
  // reopened, back before it, retried and answered, switched back
  expect(seen).toEqual([['user: hello', btw], ['user: hello'], ['user: hello', 'user: Pause and check the failing test in `src/app.go` first.'], ['user: hello', btw]])
  // Retrying sent its text and image as a prompt.
  const sent = recording('reopen-btw-inject').find((l) => l.pipa === 'sent' && l.command === 'prompt')!
  expect(sent.params?.message).toBe('Pause and check the failing test in `src/app.go` first.')
  expect(sent.params?.images as unknown[]).toHaveLength(1)
  const request = tab.transcript.messages.find(isBtwInject)!
  expect(request.content.filter((b: { type: string }) => b.type === 'image')).toHaveLength(1)
  const entry = tab.tree.entryOf(request)!
  expect(tab.tree.siblings(entry)).toMatchObject({ index: 0 })
  expect(tab.tree.siblings(entry).ids).toHaveLength(2)
  expect(tab.tree.rows().filter((r) => r.kind === 'user').map((r) => r.text)).toEqual([
    'hello',
    'Pause and check the failing test in `src/app.go` first.',
    'Pause and check the failing test in `src/app.go` first.',
  ])
})

test('reopen loads the saved transcript', async () => {
  const tab = await play('reopen-edit')
  expect(tab.loading).toBe(false)
  expect(tab.transcript.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'toolResult', 'assistant', 'user', 'assistant', 'toolResult', 'assistant'])
  expect(Object.values(tab.transcript.tools).map((r) => `${r.name}:${r.status}`)).toEqual(['write:done', 'edit:done'])
})

// Recorded with omp's thinkingTitles on and Claude, on Anthropic's own endpoint
// (omp 19.8.10 loses the titles field on any other), answered by a fake.
test("omp's thinking titles arrive in parts, marked as titles all along, live and reopened", async () => {
  type Thinking = { type: string; thinking?: string; titles?: boolean }
  const thinking = (tab: TabState) => tab.transcript.messages.flatMap((m) => (m.role === 'assistant' ? (m.content as Thinking[]) : [])).filter((b) => b?.type === 'thinking')
  const parts: string[] = []
  for (const name of ['thinking-titles', 'reopen-thinking-titles']) {
    const tab = await play(name, (t) => {
      for (const b of thinking(t)) {
        if (!b.thinking) continue
        expect(b.titles, `${name}: ${b.thinking}`).toBe(true)
        if (name === 'thinking-titles' && parts.at(-1) !== b.thinking) parts.push(b.thinking)
      }
    })
    expect(thinking(tab), name).toMatchObject([{ thinking: 'Reading the parser\nComparing the two branches\nPlanning the change\n', titles: true }])
  }
  expect(parts).toContain('Reading the parser\nComparing the ')
})

test("a prompt's magic keywords are the ones omp sent a notice for ahead of it, live and reopened", async () => {
  // jevify is off in the recording's config; the last prompt's word is a file name.
  for (const name of ['magic-keywords', 'reopen-magic-keywords']) {
    const tab = await play(name)
    const prompts = tab.transcript.messages.filter((m) => m.role === 'user').map((m) => [contentText(m.content), m.keywords])
    expect(prompts, name).toEqual([
      ['please ultrathink about it, and orchestrate it too; `chillax` stays code', ['ultrathink', 'orchestrate']],
      ['jevify the list, then workflowz it', ['workflow']],
      ['no keyword here: ultrathink.md is a file', undefined],
    ])
  }
})

describe('conversation with images', () => {
  test('the prompts carry the recorded images, and the tab shows them', async () => {
    const tab = await play('image')
    const sent = recording('image').filter((l) => l.pipa === 'sent' && l.command === 'prompt')
    expect(sent.map((l) => (l.params?.images as unknown[] | undefined)?.length)).toEqual([1, 1])
    expect(vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt' && !ownRead(c[2])).map((c) => c[2])).toEqual(sent.map((l) => l.params))
    const users = tab.transcript.messages.filter((m) => m.role === 'user')
    expect(users.map((m) => (m.content as { type: string }[]).map((b) => b.type))).toEqual([['text', 'image'], ['text', 'image']])
    expect(tab.draft.images).toEqual([])
  })

  test('reopening it brings the images back from the history', async () => {
    const tab = await play('reopen-image')
    const users = tab.transcript.messages.filter((m) => m.role === 'user')
    expect(users).toHaveLength(2)
    for (const m of users) expect((m.content as { type: string; mimeType?: string }[]).find((b) => b.type === 'image')?.mimeType).toBe('image/webp')
  })
})

describe('restart after omp crashes', () => {
  test('a crash mid-reply drops its dialogs and blocks the composer; the restart reloads the conversation', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.handle({ type: 'agent_start' })
    tab.handle({ type: 'extension_ui_request', id: 'ui-1', method: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'] })
    tab.handle({ type: 'subagent_lifecycle', payload: { id: 'Scout', agent: 'task', status: 'running' } })
    expect(tab.ui).toHaveLength(1)

    tab.onRestarting(1, 3, 'omp exited: exit status 1\nboom')
    expect(tab.restarting).toEqual({ attempt: 1, max: 3, reason: 'omp exited: exit status 1\nboom' })
    expect(tab.blocked).toBe(true)
    expect(tab.ui).toEqual([])
    expect(tab.busy).toBe(false)
    expect(tab.working).toBe(false)
    expect(tab.subagents.byId.Scout.status).toBe('aborted')
    // A second failed attempt is the same incident: the reply stays lost.
    tab.onRestarting(2, 3, 'omp failed to start')

    // The new omp answers as in a reopened conversation with subagents.
    const lines = recording('reopen-subagents')
    replayer.next = (command) => lines.find((l) => l.pipa === 'response' && l.command === command)?.data
    await tab.onRestarted(replayer.next('get_state'), false)
    expect(tab.restarting).toBeNull()
    expect(tab.blocked).toBe(false)
    expect(svc.Messages).toHaveBeenCalledWith('tab-1')
    // The saved conversation, then the note.
    expect(tab.transcript.messages).toHaveLength(7)
    expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'error', content: 'tab.restartedLost' })
    // Subagents come back from the history, as when reopening the conversation.
    expect(tab.subagents.list.map((s) => [s.id, s.fromHistory]).sort()).toEqual([
      ['MapRoutes', true],
      ['ReviewTests', true],
    ])
  })

  test('a restart while idle on an unsaved conversation starts a new session and says so', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.onRestarting(1, 3, 'omp exited: signal: killed')
    replayer.next = (command) => (command === 'get_messages' ? [] : undefined)
    await tab.onRestarted({ sessionFile: '/s/new.jsonl' }, true)
    expect(tab.transcript.messages.map((m) => [m.role, m.content])).toEqual([
      ['info', 'tab.restarted'],
      ['error', 'tab.restartedNewSession'],
    ])
  })

  test('what had arrived of the reply stays, whether omp saved it or not', async () => {
    const user = { role: 'user', content: [{ type: 'text', text: 'go' }], timestamp: 1 }
    const calls = { role: 'assistant', content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'make' } }], timestamp: 2 }
    const start = () => {
      const tab = new TabState('tab-1', '/work/proj', {})
      tab.handle({ type: 'agent_start' })
      tab.handle({ type: 'message_start', messageId: 'u', message: user })
      tab.handle({ type: 'message_end', messageId: 'u', message: user })
      return tab
    }
    const restart = async (tab: TabState, saved: unknown[]) => {
      replayer.next = (command) => (command === 'get_messages' ? saved : undefined)
      tab.onRestarting(1, 3, 'omp exited: signal: killed')
      await tab.onRestarted({}, false)
    }

    // Cut in the middle of the text, which get_messages leaves out.
    const text = start()
    text.handle({ type: 'message_start', messageId: 'a', message: { role: 'assistant', content: [], timestamp: 3 } })
    text.handle({ type: 'message_update', messageId: 'a', message: { role: 'assistant', content: [{ type: 'text', text: 'Half an ans' }], timestamp: 3 } })
    await restart(text, [user])
    expect(text.transcript.messages.map((m) => [m.role, m.streaming])).toEqual([['user', false], ['assistant', false], ['error', false]])
    expect(text.transcript.messages[1].content).toMatchObject([{ type: 'text', text: 'Half an ans' }])
    // A second crash, while idle, reloads what omp has: nothing doubles.
    await restart(text, [user, { role: 'assistant', content: [{ type: 'text', text: 'Half an ans' }], timestamp: 3 }])
    expect(text.transcript.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'info'])

    // Cut in the middle of a command: the call saved without a result, or nothing saved.
    for (const saved of [[user, calls], []]) {
      const run = start()
      run.handle({ type: 'message_start', messageId: 'a', message: calls })
      run.handle({ type: 'message_end', messageId: 'a', message: calls })
      run.handle({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'make' } })
      run.handle({ type: 'tool_execution_update', toolCallId: 'c1', partialResult: { content: [{ type: 'text', text: 'line 1' }] } })
      await restart(run, saved)
      expect(run.transcript.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'error'])
      expect(run.transcript.tools.c1).toMatchObject({ status: 'error', partial: { content: [{ text: 'line 1' }] } })
    }
  })

  test('an omp that ended with too much of its output unread says so, and what it had saved shows', async () => {
    const lines = recording('reopen-subagents')
    replayer.next = (command) => lines.find((l) => l.pipa === 'response' && l.command === command)?.data
    for (const busy of [true, false]) {
      const tab = new TabState('tab-1', '/work/proj', {})
      if (busy) tab.handle({ type: 'agent_start' })
      tab.onRestarting(1, 3, 'omp exited: exit status 1\nRPC output spool limit of 134217728 undelivered bytes exceeded')
      // The next attempts say why omp did not start, not why it ended.
      tab.onRestarting(2, 3, 'omp failed to start')
      await tab.onRestarted({}, false)
      expect(tab.transcript.messages).toHaveLength(7)
      expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'error', content: 'tab.restartedUnread' })
      // Another end, later, is not the same one.
      tab.onRestarting(1, 3, 'omp exited: exit status 3')
      await tab.onRestarted({}, false)
      expect(tab.transcript.messages.at(-1)).toMatchObject({ role: 'info', content: 'tab.restarted' })
    }
  })

  test('new credentials in the profile: omp starts again once the tab is free, and says why', async () => {
    const tab = new TabState('tab-1', '/work/proj', {}, 'work')
    tab.handle({ type: 'agent_start' })
    tab.reloadWanted = { kind: 'credentials' }
    // A reply runs: it would be lost.
    expect(tab.free).toBe(false)
    tab.handle({ type: 'session_settled' })
    expect(tab.free).toBe(true)

    await tab.reloadNow()
    expect(svc.ReloadTab).toHaveBeenCalledWith('tab-1')
    expect(tab.reloadWanted).toBeNull()
    tab.onRestarting(1, 3, '')
    expect(tab.free).toBe(false)
    replayer.next = (command) => (command === 'get_messages' ? [] : undefined)
    await tab.onRestarted({ sessionFile: '/s/a.jsonl' }, false)
    expect(tab.transcript.messages.map((m) => [m.role, m.content])).toEqual([['info', 'accounts.tabReloaded']])
  })

  test('a new omp: idle tabs start it at once, a busy one once its reply ends; reopened and stopped tabs are left alone', async () => {
    const idle = new TabState('tab-1', '/a', {})
    const busy = new TabState('tab-2', '/b', {})
    busy.handle({ type: 'agent_start' })
    const reopened = new TabState('tab-3', '/c', {})
    reopened.dormant = { cwd: '/c', profile: '' } as SavedTab
    const stopped = new TabState('tab-4', '/d', {})
    stopped.onClosed('omp exited: exit status 1')
    const tabs = [idle, busy, reopened, stopped]

    reloadAfterUpdate(tabs, '19.8.2')
    const update = { kind: 'update', version: '19.8.2' }
    expect(tabs.map((t) => t.reloadWanted)).toEqual([update, update, null, null])
    reloadFreeTabs(tabs)
    expect(vi.mocked(svc.ReloadTab).mock.calls).toEqual([['tab-1']])

    busy.handle({ type: 'session_settled' })
    reloadFreeTabs(tabs)
    reloadFreeTabs(tabs)
    expect(vi.mocked(svc.ReloadTab).mock.calls).toEqual([['tab-1'], ['tab-2']])

    idle.onRestarting(1, 3, '')
    replayer.next = (command) => (command === 'get_messages' ? [] : undefined)
    await idle.onRestarted({ sessionFile: '/s/a.jsonl' }, false)
    expect(idle.transcript.messages.map((m) => [m.role, m.content])).toEqual([['info', 'update.tabReloaded']])
  })

  test('after the last attempt fails the tab stays closed until reopened in place', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.onRestarting(3, 3, 'omp exited: exit status 1')
    tab.onClosed('omp exited: exit status 1')
    expect(tab.restarting).toBeNull()
    expect(tab.closed).toBe('omp exited: exit status 1')
    expect(tab.blocked).toBe(true)
    expect(tab.transcript.messages.at(-1)?.role).toBe('error')

    await tab.reopen()
    expect(svc.RestartTab).toHaveBeenCalledWith('tab-1')
    // The same tab goes through restarting and restarted again.
    tab.onRestarting(1, 3, '')
    expect(tab.closed).toBeNull()
    expect(tab.blocked).toBe(true)
  })
})

describe('todo list', () => {
  const statuses = (phases: TodoPhase[]) => phases.flatMap((p) => p.tasks.map((t) => `${t.content}:${t.status}`))

  test('follows the todo calls live, the user edits, and the finished list stays until it times out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const counts: string[] = []
      const edits: { sent: unknown; from: TodoPhase[] }[] = []
      let before: TodoPhase[] = []
      const tab = await play('todos', (tab, l) => {
        if (l.type === 'tool_execution_end' && l.toolName === 'todo') {
          const p = progress(tab.todos)
          counts.push(`${p.done}/${p.total}`)
        }
        if (l.pipa === 'sent' && l.command === 'set_todos') edits.push({ sent: l.params?.phases, from: before })
        before = tab.todos
      })
      // plan: init, done, done; finish: done Fix; then, after reopening a task, finish again
      expect(counts).toEqual(['0/4', '1/4', '2/4', '4/4', '4/4'])
      // The panel's two edits: reword "Run the tests", then reopen it.
      expect(edits.map((e) => e.sent)).toEqual([
        withContent(edits[0].from, 1, 1, 'Run the parser tests'),
        withStatus(edits[1].from, 1, 1, 'pending'),
      ])
      expect(statuses(tab.todos)).toEqual([
        'Read the code:completed',
        'Find the bug:completed',
        'Patch the parser:completed',
        'Run the parser tests:completed',
      ])
      // Finished live: it stays a minute, then goes.
      expect(tab.todoHidden).toBe(false)
      vi.advanceTimersByTime(TODO_HIDE_MS)
      expect(tab.todoHidden).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  test('a reopened conversation restores its list from get_state', () => {
    const lines = recording('todos')
    // The state after the first prompt: two tasks still open.
    const state = lines.filter((l) => l.pipa === 'response' && l.command === 'get_state').map((l) => l.data as { todoPhases?: unknown })
    const open = state.find((s) => progress(phasesFrom(s.todoPhases)).done === 2)!
    const tab = new TabState('tab-1', '/work/proj', open)
    expect(statuses(tab.todos)).toContain('Patch the parser:in_progress')
    expect(tab.todoHidden).toBe(false)
  })

  test('a list finished before the conversation was reopened stays hidden', async () => {
    const tab = await play('reopen-todos')
    expect(progress(tab.todos)).toEqual({ done: 4, total: 4 })
    expect(tab.todoHidden).toBe(true)
  })

  test('edits wait until the agent stops', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.busy = true
    await tab.editTodos([{ name: 'Tasks', tasks: [{ content: 'a', status: 'completed' }] }])
    expect(vi.mocked(call)).not.toHaveBeenCalled()
    expect(tab.toasts.map((t) => t.text)).toEqual(['todo.busy'])
  })
})

describe('changes', () => {
  const file = (path: string, stamp: string): ChangedFile => ({ path, status: 'modified', staged: false, unstaged: true, added: 1, deleted: 0, binary: false, stamp })
  const list = (...files: ChangedFile[]): ChangeList => ({ repo: true, root: '/work/proj', prefix: '', files })

  test("a file is the agent's tools' when a tool call names it or it changed while one ran; a file saved during the reply outside any tool is set apart", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const generated = [file('fmt.go', '2'), file('gen.go', '1'), file('mine.txt', '1')]
      const reads = [
        list(file('mine.txt', '1')), // the tab opens
        list(file('mine.txt', '1')), // the reply starts
        list(file('mine.txt', '1')), // the bash run starts
        list(...generated), // it ended: it wrote gen.go and changed fmt.go
        list(...generated), // the write starts
        list(...generated, file('notes.md', '1')), // it ended
        list(...generated, file('notes.md', '1'), file('user.txt', '1')), // the user saved user.txt meanwhile, no tool running
        list(...generated, file('notes.md', '1'), file('user.txt', '1')), // the reply ends
      ]
      // Only this tab gets the reads: a tab from an earlier test may still read on a real timer.
      vi.mocked(svc.Changes).mockImplementation(((id: string) => Promise.resolve(id === 'tab-changes' ? reads.shift()! : list())) as unknown as typeof svc.Changes)
      const tab = new TabState('tab-changes', '/work/proj', {})
      tab.changes.refresh(0)
      await vi.runAllTimersAsync()

      tab.handle({ type: 'agent_start' })
      await vi.runAllTimersAsync()
      tab.handle({ type: 'tool_execution_start', toolCallId: 'b1', toolName: 'bash', args: { command: 'go generate ./...' } })
      await vi.runAllTimersAsync()
      tab.handle({ type: 'tool_execution_end', toolCallId: 'b1', toolName: 'bash', result: { content: [] } })
      await vi.runAllTimersAsync()
      tab.handle({ type: 'tool_execution_start', toolCallId: 'w1', toolName: 'write', args: { path: 'notes.md', content: 'x' } })
      await vi.runAllTimersAsync()
      tab.handle({ type: 'tool_execution_end', toolCallId: 'w1', toolName: 'write', result: { content: [] } })
      await vi.runAllTimersAsync()
      // A focus change reads again while the reply goes on: no tool runs.
      tab.changes.refresh(0)
      await vi.runAllTimersAsync()
      tab.handle({ type: 'agent_end', messages: [] })
      await vi.runAllTimersAsync()
      expect(reads).toEqual([])

      expect(tab.changes.touched.has('notes.md')).toBe(true)
      expect(Object.fromEntries(tab.changes.toolWritten)).toMatchObject({ 'fmt.go': 'go generate ./...', 'gen.go': 'go generate ./...' })
      expect(tab.changes.toolWritten.has('user.txt')).toBe(false)
      expect([...tab.changes.replyWritten]).toEqual(['user.txt'])

      // Everything shows by default; the filter keeps what the tools name or changed while they ran.
      expect(tab.changes.shown.map((f) => f.path)).toEqual(['fmt.go', 'gen.go', 'mine.txt', 'notes.md', 'user.txt'])
      expect(tab.changes.during).toEqual([])
      tab.changes.touchedOnly = true
      expect(tab.changes.shown.map((f) => f.path)).toEqual(['fmt.go', 'gen.go', 'notes.md'])
      expect(tab.changes.during.map((f) => f.path)).toEqual(['user.txt'])
    } finally {
      vi.useRealTimers()
      vi.mocked(svc.Changes).mockImplementation(((_id: string) => Promise.resolve({ ...list(), repo: false, root: '' })) as unknown as typeof svc.Changes)
    }
  })

  test("a subagent's bash run counts too; a file saved with no reply going on counts for nobody", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const reads = [list(), list(), list(file('out.txt', '1')), list(file('out.txt', '1'), file('mine.txt', '1'))]
      vi.mocked(svc.Changes).mockImplementation(((id: string) => Promise.resolve(id === 'tab-sub' ? reads.shift()! : list())) as unknown as typeof svc.Changes)
      const tab = new TabState('tab-sub', '/work/proj', {})
      tab.changes.refresh(0)
      await vi.runAllTimersAsync()
      const sub = (event: object) => tab.handle({ type: 'subagent_event', payload: { id: 'S1', event } })
      sub({ type: 'tool_execution_start', toolCallId: 'b1', toolName: 'bash', args: { command: 'make out' } })
      await vi.runAllTimersAsync()
      sub({ type: 'tool_execution_end', toolCallId: 'b1', toolName: 'bash', result: { content: [] } })
      await vi.runAllTimersAsync()
      tab.handle({ type: 'subagent_lifecycle', payload: { id: 'S1', agent: 'task', status: 'completed' } })
      tab.changes.refresh(0)
      await vi.runAllTimersAsync()
      expect(reads).toEqual([])
      expect(Object.fromEntries(tab.changes.toolWritten)).toEqual({ 'out.txt': 'make out' })
      expect([...tab.changes.replyWritten]).toEqual([])
    } finally {
      vi.useRealTimers()
      vi.mocked(svc.Changes).mockImplementation(((_id: string) => Promise.resolve({ ...list(), repo: false, root: '' })) as unknown as typeof svc.Changes)
    }
  })

  test("a tool that wrote before the read its start asked for came back is still the one that wrote; a file saved long before is not", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // The stamp's time is when the run wrote: now, as it starts.
      const now = `1:${Date.now()}000000`
      const old = `1:${Date.now() - 60_000}000000`
      const reads = [
        list(), // the tab opens
        list(), // the reply starts
        list(file('menu.svelte', now), file('mine.txt', old)), // the run starts: it already wrote; the user saved a minute ago
        list(file('menu.svelte', now), file('mine.txt', old)), // it ended
      ]
      vi.mocked(svc.Changes).mockImplementation(((id: string) => Promise.resolve(id === 'tab-fast' ? reads.shift()! : list())) as unknown as typeof svc.Changes)
      const tab = new TabState('tab-fast', '/work/proj', {})
      tab.changes.refresh(0)
      await vi.runAllTimersAsync()
      tab.handle({ type: 'agent_start' })
      await vi.runAllTimersAsync()
      tab.handle({ type: 'tool_execution_start', toolCallId: 'b1', toolName: 'bash', args: { command: 'sed -i s/a/b/ menu.svelte' } })
      await vi.runAllTimersAsync()
      tab.handle({ type: 'tool_execution_end', toolCallId: 'b1', toolName: 'bash', result: { content: [] } })
      await vi.runAllTimersAsync()
      expect(reads).toEqual([])
      expect(Object.fromEntries(tab.changes.toolWritten)).toEqual({ 'menu.svelte': 'sed -i s/a/b/ menu.svelte' })
      expect([...tab.changes.replyWritten]).toEqual(['mine.txt'])
    } finally {
      vi.useRealTimers()
      vi.mocked(svc.Changes).mockImplementation(((_id: string) => Promise.resolve({ ...list(), repo: false, root: '' })) as unknown as typeof svc.Changes)
    }
  })
})

describe('context actions', () => {
  const marks = (tab: TabState) => tab.transcript.messages.filter((m) => m.mark).map((m) => m.mark)
  const commandNotes = (tab: TabState) => tab.transcript.messages.filter((m) => m.role === 'command').map((m) => [m.command, m.content])

  test('the menu leaves a divider with the context before and after; an action that changed nothing shows its output', async () => {
    const tab = await play('context')
    expect(vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt' && !ownRead(c[2])).map((c) => messageOf(c[2])).filter((m) => m.startsWith('/'))).toEqual([
      '/shake elide',
      '/shake',
      '/compact',
    ])
    expect(marks(tab)).toEqual([
      { kind: 'shake', mode: 'elide', before: 14710, after: 10809 },
      { kind: 'compact', mode: undefined, before: 11489, after: 11613 },
    ])
    // The shake and the compaction's own outputs give way to their dividers;
    // the typed /shake that found nothing shows what omp said.
    expect(commandNotes(tab)).toEqual([['/shake', 'Nothing to shake.']])
    expect(tab.context.running).toBe(false)
    expect(tab.context.block).toBeNull()
  })

  test('/context typed in the composer shows what omp says, in the chat', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    const said = 'Context window: 200000 tokens (5% used)\n  Skills           [░░░░] 5%  10000 tokens'
    replayer.next = (command) => {
      if (command === 'prompt') tab.handle({ type: 'command_output', text: said })
      return { agentInvoked: false }
    }
    await tab.send('/context', 'prompt')
    expect(commandNotes(tab)).toEqual([['/context', said]])
    expect(tab.context.report).toBeNull()
  })

  describe("the context menu's breakdown", () => {
    const used = (tokens: number) => ({ ...breakdown, usedTokens: tokens })
    /** A tab whose answers to get_context_breakdown come when the test says. */
    function reading() {
      const tab = new TabState('tab-1', '/work/proj', { sessionId: 's1' })
      const answers: { with: (v: unknown) => Promise<void>; fail: (text: string) => Promise<void> }[] = []
      const settle = async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve()
      }
      replayer.next = (command) => {
        if (command === 'get_state') return tab.state
        if (command !== 'get_context_breakdown') return {}
        return new Promise((resolve, reject) => {
          answers.push({ with: (v) => (resolve(v), settle()), fail: (text) => (reject(new Error(text)), settle()) })
        })
      }
      return { tab, answers, settle }
    }

    test('is read as the menu opens, during a reply too, and the last one shows until the new one comes', async () => {
      const { tab, answers } = reading()
      tab.busy = true
      const close = tab.context.show()
      expect(tab.context.report).toBeNull()
      await answers[0].with(used(20_000))
      expect(tab.context.report?.percent).toBe(10)
      close()
      tab.context.show()
      expect(tab.context.report?.percent).toBe(10)
      await answers[1].with(used(40_000))
      expect(tab.context.report?.percent).toBe(20)
    })

    test.each(['Unknown command: get_context_breakdown', 'Context usage is unavailable: no model is selected or its context window is unknown'])('an omp that answers "%s" gives none, and no error shows', async (text) => {
      const { tab, answers } = reading()
      tab.context.show()
      await answers[0].fail(text)
      expect(tab.context.report).toBeNull()
      expect(tab.toasts).toEqual([])
      expect(tab.transcript.messages).toEqual([])
    })

    test('an answer that comes after the menu closed, or after a newer one, is dropped', async () => {
      const { tab, answers } = reading()
      const close = tab.context.show()
      await answers[0].with(used(20_000))
      close()
      tab.context.show()()
      await answers[1].with(used(40_000))
      expect(tab.context.report?.percent).toBe(10)

      tab.context.show()()
      tab.context.show()
      await answers[3].with(used(60_000))
      await answers[2].with(used(80_000))
      expect(tab.context.report?.percent).toBe(30)
    })

    test('an answer about the conversation the tab left is dropped, as is what was read of it', async () => {
      const { tab, answers } = reading()
      tab.context.show()
      await answers[0].with(used(20_000))
      tab.context.show()
      tab.state = { sessionId: 's2' }
      expect(tab.context.report).toBeNull()
      await answers[1].with(used(40_000))
      expect(tab.context.report).toBeNull()
    })

    test('after an action, what was read before it is gone; with the menu open, it is read again', async () => {
      const { tab, answers, settle } = reading()
      const close = tab.context.show()
      await answers[0].with(used(20_000))
      close()
      await tab.context.clear()
      expect(tab.context.report).toBeNull()
      expect(answers).toHaveLength(1)

      const clearing = tab.context.clear()
      tab.context.show()
      expect(answers).toHaveLength(1)
      await clearing
      await settle()
      expect(answers).toHaveLength(2)
      await answers[1].with(used(4_000))
      expect(tab.context.report?.percent).toBe(2)
    })
  })

  test('a reopened conversation shows the compaction and the shake its session recorded, then handoff and clear add theirs', async () => {
    let loaded: (Mark | undefined)[] = []
    let before = ''
    const tab = await play('reopen-context', (t, l) => {
      if (l.pipa === 'sent' && l.command === 'get_messages') {
        loaded = marks(t)
        const msgs = t.transcript.messages
        const shake = msgs.findIndex((m) => m.mark?.kind === 'shake')
        before = `${msgs[0].mark?.kind}|${msgs[shake - 1]?.role}`
      }
    })
    expect(loaded).toEqual([
      { kind: 'compact', mode: 'soft', before: 14795, after: 11481, freed: undefined },
      { kind: 'shake', mode: undefined, before: 14710, after: undefined, freed: 3901 },
    ])
    // The compaction's summary opens the context; the shake follows the message that was last when it ran.
    expect(before).toBe('compact|assistant')
    expect(marks(tab).slice(2)).toEqual([
      { kind: 'handoff', mode: undefined, before: 10554, after: 11273 },
      { kind: 'clear', before: 11273, after: 11135 },
    ])
    expect(vi.mocked(call).mock.calls.some((c) => c[1] === 'clear_context')).toBe(true)
    expect(tab.context.running).toBe(false)
  })

  test('waits while the agent works instead of queueing the command', async () => {
    const tab = new TabState('tab-1', '/work/proj', { contextUsage: { tokens: 1000, contextWindow: 200000, percent: 0.5 } })
    tab.busy = true
    expect(tab.context.block).toBe('context.busy')
    await tab.context.command('compact', '/compact')
    await tab.context.clear()
    expect(vi.mocked(call)).not.toHaveBeenCalled()
    expect(marks(tab)).toEqual([])
  })
})

describe('goal mode', () => {
  const goalMarks = (tab: TabState) => tab.transcript.messages.flatMap((m) => (m.mark?.kind === 'goal' ? [`${m.mark.status}: ${m.mark.objective}`] : []))
  const continuations = (tab: TabState) => tab.transcript.messages.filter((m) => m.role === 'custom' && m.customType === CONTINUATION).length
  const recorded = (name: string) => frames(name).filter((f) => f.type === 'message_start' && f.message?.customType === CONTINUATION).length

  test('a goal runs on its own turn after turn; pause and resume stop and restart it; it ends complete, then the next out of budget and dropped', async () => {
    const events: AttentionEvent[] = []
    const afterCommand: string[] = []
    const tab = await play('goal', (t, l, n) => {
      if (n === 0) t.onAttention = (e) => events.push(e)
      if (l.pipa === 'response' && l.command === 'goal') afterCommand.push(t.goal?.goal.status ?? 'none')
    })
    expect(goalMarks(tab)).toEqual([
      'set: Organize the notes slowly in 6 rounds',
      'complete: Organize the notes slowly in 6 rounds',
      'set: Index the docs in 9 rounds',
      'budget-limited: Index the docs in 9 rounds',
      'dropped: Index the docs in 9 rounds',
    ])
    // Create, pause, resume; create with a budget; drop.
    expect(afterCommand).toEqual(['active', 'paused', 'active', 'active', 'none'])
    expect(vi.mocked(call).mock.calls.filter((c) => c[1] === 'goal').map((c) => c[2])).toEqual([
      { op: 'create', objective: 'Organize the notes slowly in 6 rounds' },
      { op: 'pause' },
      { op: 'resume' },
      { op: 'create', objective: 'Index the docs in 9 rounds', token_budget: 25000 },
      { op: 'drop' },
    ])
    // omp's hidden prompts continue the goal: a divider each, never a message of the user's.
    expect(continuations(tab)).toBe(recorded('goal'))
    expect(continuations(tab)).toBeGreaterThan(6)
    expect(tab.transcript.messages.some((m) => m.role === 'user')).toBe(false)
    // The completed goal's divider closes its last turn, after the agent's last words.
    const msgs = tab.transcript.messages
    const done = msgs.findIndex((m) => m.mark?.kind === 'goal' && m.mark.status === 'complete')
    expect(contentText(msgs[done - 1].content)).toBe('The goal is complete.')
    // Turns a goal continues are not the end of a reply: the pause's, the completion and the budget are.
    expect(events.map((e) => e.goal ?? e.kind)).toEqual(['done', 'complete', 'budget-limited'])
    expect(tab.goal).toBeNull()
    expect(tab.goalBlock).toBeNull()
    expect(tab.title).toBe('Organize the notes slowly in 6 rounds')
  })

  test("a reopened conversation shows its goals' dividers from the session, and the goal it was running comes back paused", async () => {
    let loaded: string[] = []
    let first = ''
    let paused = ''
    let block: string | null = null
    const tab = await play('reopen-goal', (t, l) => {
      if (l.pipa === 'sent' && l.command === 'get_messages') {
        loaded = goalMarks(t)
        first = t.transcript.messages[0]?.mark?.kind ?? ''
        paused = `${t.goal?.goal.status}/${t.goal?.enabled}`
        block = t.goalBlock
      }
    })
    expect(loaded).toEqual([
      'set: Tidy the notes in 2 rounds',
      'complete: Tidy the notes in 2 rounds',
      'set: Index the docs in 9 rounds',
      'budget-limited: Index the docs in 9 rounds',
      'dropped: Index the docs in 9 rounds',
      'set: Write the report slowly in 30 rounds',
    ])
    // The first goal opens the conversation, before any message.
    expect(first).toBe('goal')
    expect(paused).toBe('paused/false')
    expect(block).toBe('goal.exists')
    // Resumed, it went on for two turns; then it was dropped.
    expect(goalMarks(tab).slice(loaded.length)).toEqual(['dropped: Write the report slowly in 30 rounds'])
    expect(vi.mocked(call).mock.calls.filter((c) => c[1] === 'goal').map((c) => c[2])).toEqual([{ op: 'resume' }, { op: 'drop' }])
    expect(continuations(tab)).toBeGreaterThan(recorded('reopen-goal'))
    expect(tab.goal).toBeNull()
  })

  test("/guided-goal: the questions and answers are the conversation, and omp's instructions for them never show, live or reopened", async () => {
    const COMMAND = '/guided-goal Accept trailing commas in the parser:\n\n- in `lists`\n- in maps'
    const live: string[] = []
    for (const name of ['guided-goal', 'reopen-guided-goal']) {
      const shown: string[] = []
      const tab = await play(name, (t) => void shown.push(JSON.stringify([t.transcript.messages, t.queue, t.title])))
      // omp did send them, in the prompt it recorded.
      expect(JSON.stringify(recording(name))).toContain('interview in normal conversation')
      expect(shown.some((s) => s.includes('interview in normal conversation'))).toBe(false)
      expect(tab.transcript.messages.filter((m) => m.role === 'user').map((m) => contentText(m.content))).toEqual([COMMAND, 'go test ./parser passes', 'only parser/, stop after 5 attempts'])
      expect(tab.title).toBe('/guided-goal Accept trailing commas in the parse…')
      expect(tab.goal).toBeNull()
      if (name === 'guided-goal') live.push(...goalMarks(tab).map((m) => m.split('\n')[0]))
    }
    // The agent set the goal at the end of the interview, and worked on it.
    expect(live).toEqual(['set: ## Objective', 'complete: ## Objective'])
  })

  test('titles: a conversation of goal turns has its objective in a line; a /guided-goal without an idea, the first answer', () => {
    const goal = { id: 'g1', objective: '## Objective\nShip the **parser**\n\n## Boundaries\nparser/', status: 'active', tokensUsed: 10, timeUsedSeconds: 1 }
    const tab = new TabState('tab-1', '/work/proj', { goal: { enabled: true, mode: 'active', goal } })
    expect(tab.title).toBe('Ship the parser')
    const bare = new TabState('tab-2', '/work/proj', {})
    const say = (text: string, timestamp: number) => bare.handle({ type: 'message_end', messageId: `m${timestamp}`, message: { role: 'user', content: [{ type: 'text', text }], timestamp } })
    say('/guided-goal', 1)
    expect(bare.title).toBe('/guided-goal')
    say('Make CI green', 2)
    expect(bare.title).toBe('Make CI green')
  })

  test('a goal cannot be set over another, in plan mode, or while omp is down', async () => {
    const goal = { id: 'g1', objective: 'Ship it', status: 'paused', tokensUsed: 10, timeUsedSeconds: 1, createdAt: 1, updatedAt: 1 }
    const tab = new TabState('tab-1', '/work/proj', { goal: { enabled: false, mode: 'active', goal } })
    expect(tab.goalBlock).toBe('goal.exists')
    expect(await tab.createGoal('Another')).toBe(false)
    const planned = new TabState('tab-2', '/work/proj', { planModeEnabled: true })
    expect(planned.goalBlock).toBe('goal.plan')
    planned.closed = 'gone'
    expect(planned.goalBlock).toBe('goal.closed')
    expect(vi.mocked(call)).not.toHaveBeenCalled()
  })
})

describe('the goal after plan mode', () => {
  test('a transcript that still holds the plan mode_change does not block it once get_state says the plan is off', () => {
    const tab = new TabState('tab-1', '/work/proj', { planModeEnabled: false })
    tab.entries = [{ id: 'm1', type: 'mode_change', time: '2026-01-01T00:00:00Z', mode: 'plan' }]
    tab.leafId = 'm1'
    expect(tab.goalBlock).toBeNull()
  })
})

describe('side questions', () => {
  const questions = (tab: TabState) => tab.btw.map((r) => turnsOf(r).map((x) => `${x.status}: ${x.question}`))

  test('run beside the conversation, never in it, even during a reply; one is cancelled; a suggested instruction is sent', async () => {
    let duringReply = ''
    const tab = await play('btw', (t, l) => {
      const quick = t.btw.find((r) => r.question === 'quick one while you work')
      if (l.type === 'btw_record' && quick?.status === 'complete' && !duringReply) duringReply = `${t.working}`
    })
    expect(questions(tab)).toEqual([
      ['complete: quick one while you work'],
      ['cancelled: answer slowly please'],
      ['complete: what is the plan?', 'complete: and a steering prompt?'],
    ])
    // The question asked during the reply was answered while the agent still worked.
    expect(duringReply).toBe('true')
    expect(tab.transcript.messages.some((m) => contentText(m.content).includes('On the side'))).toBe(false)
    const btwCalls = vi.mocked(call).mock.calls.filter((c) => c[1].startsWith('btw')).map((c) => c[1] + ' ' + JSON.stringify(c[2]))
    // None says inject: omp follows its btw.inject setting.
    expect(btwCalls).toEqual([
      'btw {"question":"what is the plan?"}',
      `btw {"question":"and a steering prompt?","recordId":"${tab.btw[2].id}"}`,
      'btw {"question":"answer slowly please"}',
      `btw_cancel {"recordId":"${tab.btw[1].id}"}`,
      'btw {"question":"quick one while you work"}',
    ])
    // The instruction the follow-up drafted went to the conversation as a prompt.
    const drafted = injectOf(latestTurn(tab.btw[2]))!
    expect(drafted).toMatch(/^Pause what you are doing/)
    expect(vi.mocked(call).mock.calls.some((c) => c[1] === 'prompt' && (c[2] as { message?: string }).message === drafted)).toBe(true)
    expect(tab.btwRunning).toBeUndefined()
  })

  test('a reopened conversation lists its topics', async () => {
    const tab = await play('reopen-btw')
    expect(questions(tab)).toEqual([
      ['complete: quick one while you work'],
      ['cancelled: answer slowly please'],
      ['complete: what is the plan?', 'complete: and a steering prompt?'],
    ])
    expect(injectOf(latestTurn(tab.btw[2]))).toMatch(/^Pause what you are doing/)
  })

  test('one at a time, and not while omp is down', async () => {
    const running = { id: 'r1', question: 'q', answer: '', status: 'running', createdAt: 1, updatedAt: 1 } as const
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.btw = [running]
    expect(await tab.askBtw('another')).toBeNull()
    expect(tab.toasts.map((x) => x.text)).toEqual(['btw.busy'])
    tab.btw = []
    tab.closed = 'gone'
    expect(await tab.askBtw('another')).toBeNull()
    expect(vi.mocked(call)).not.toHaveBeenCalled()
  })
})

describe('tool approval', () => {
  test("a tab's own mode restarts omp on the session and says so; going back to the profile's too", async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = (command) => (command === 'get_messages' ? [] : undefined)
    await tab.approval.load()
    expect(tab.approval.mode).toBe('yolo')

    await tab.approval.setTab('always-ask')
    expect(vi.mocked(svc.SetTabApprovalMode)).toHaveBeenCalledWith('tab-1', 'always-ask')
    expect(tab.approval.info).toEqual({ profile: 'yolo', own: 'always-ask' })
    expect(tab.approval.mode).toBe('always-ask')
    tab.onRestarting(1, 3, '')
    // A tab without a message yet starts a new session, and has nothing to lose.
    await tab.onRestarted({}, true)
    expect(tab.transcript.messages.map((m) => m.content)).toEqual(['approval.changedTab'])
    // A crash later is a plain restart.
    tab.onRestarting(1, 3, 'omp exited: exit status 3')
    await tab.onRestarted({}, false)
    expect(tab.transcript.messages.map((m) => m.content)).toEqual(['tab.restarted'])

    await tab.approval.setTab('')
    expect(tab.approval.info.own).toBeNull()
    tab.onRestarting(1, 3, '')
    await tab.onRestarted({}, false)
    expect(tab.transcript.messages.at(-1)?.content).toBe('approval.backToProfile')
  })

  test('no restart while the agent works', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.handle({ type: 'agent_start' })
    await tab.approval.setTab('write')
    expect(vi.mocked(svc.SetTabApprovalMode)).not.toHaveBeenCalled()
  })

  test("the profile's default says when the project's config keeps another mode", async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    expect(await tab.approval.setProfile('write')).toBe(true)
    expect(tab.approval.info.profile).toBe('write')
    expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['info', 'approval.profileSavedNone']])
    vi.mocked(svc.SetProfileApprovalMode).mockResolvedValueOnce({ profile: 'always-ask', own: '', error: '' })
    await tab.approval.setProfile('write')
    expect(tab.approval.info.profile).toBe('always-ask')
    expect(tab.toasts.at(-1)).toMatchObject({ level: 'warning', text: 'approval.projectOverrides' })
  })

  test('an omp that has not said hides the mode', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    vi.mocked(svc.ApprovalMode).mockResolvedValueOnce({ profile: '', own: '', error: '' })
    await tab.approval.load()
    expect(tab.approval.mode).toBeNull()
    expect(tab.approval.error).toBe('')
  })

  const info = (m: { role: string }) => m.role === 'info'

  test('a mode the config changed under an open tab is said in the conversation; a tab with its own mode keeps it', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    await tab.approval.load()
    expect(tab.transcript.messages).toEqual([])
    vi.mocked(svc.ApprovalMode).mockResolvedValueOnce({ profile: 'always-ask', own: '', error: '' }).mockResolvedValueOnce({ profile: 'always-ask', own: '', error: '' })
    await tab.approval.load()
    expect(tab.approval.mode).toBe('always-ask')
    expect(tab.transcript.messages.map((m) => [m.role, m.content])).toEqual([['info', 'approval.changedConfig']])
    // Read again with nothing new: nothing more to say.
    await tab.approval.load()
    expect(tab.transcript.messages).toHaveLength(1)
    // Making it the profile's default from this tab changes its mode too.
    await tab.approval.setProfile('write')
    expect(tab.transcript.messages.map((m) => m.content)).toEqual(['approval.changedConfig', 'approval.changedConfig'])

    const own = new TabState('tab-2', '/work/proj', {})
    vi.mocked(svc.ApprovalMode).mockResolvedValueOnce({ profile: 'yolo', own: 'write', error: '' }).mockResolvedValueOnce({ profile: 'always-ask', own: 'write', error: '' })
    await own.approval.load()
    await own.approval.load()
    expect(own.approval.info).toEqual({ profile: 'always-ask', own: 'write' })
    expect(own.approval.mode).toBe('write')
    expect(own.transcript.messages).toEqual([])
  })

  test("going back to the profile's mode says only that, unless the profile's changed meanwhile", async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = (command) => (command === 'get_messages' ? [] : undefined)
    vi.mocked(svc.ApprovalMode).mockResolvedValueOnce({ profile: 'yolo', own: 'write', error: '' })
    await tab.approval.load()
    await tab.approval.setTab('')
    tab.onRestarting(1, 3, '')
    await tab.onRestarted({}, false)
    await vi.waitFor(() => expect(tab.approval.mode).toBe('yolo'))
    expect(tab.transcript.messages.filter(info).map((m) => m.content)).toEqual(['approval.backToProfile'])
  })

  test('a read that fails leaves the mode unknown, not the one read before; a tab with its own mode still runs with it', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    await tab.approval.load()
    expect(tab.approval.mode).toBe('yolo')
    vi.mocked(svc.ApprovalMode).mockResolvedValueOnce({ profile: '', own: '', error: 'omp config get: Settings config is invalid' })
    await tab.approval.load()
    expect([tab.approval.mode, tab.approval.error]).toEqual([null, 'omp config get: Settings config is invalid'])
    // The Go side not answering is the same.
    vi.mocked(svc.ApprovalMode).mockRejectedValueOnce(new Error('timed out'))
    await tab.approval.load()
    expect([tab.approval.mode, tab.approval.error]).toEqual([null, 'timed out'])
    // Readable again as it was: nothing changed, nothing to say.
    await tab.approval.load()
    expect([tab.approval.mode, tab.approval.error]).toEqual(['yolo', ''])
    expect(tab.transcript.messages).toEqual([])
    // Readable again as another mode: it changed while it could not be read.
    vi.mocked(svc.ApprovalMode).mockRejectedValueOnce(new Error('timed out')).mockResolvedValueOnce({ profile: 'write', own: '', error: '' })
    await tab.approval.load()
    await tab.approval.load()
    expect(tab.transcript.messages.map((m) => m.content)).toEqual(['approval.changedConfig'])

    const own = new TabState('tab-2', '/work/proj', {})
    vi.mocked(svc.ApprovalMode).mockResolvedValueOnce({ profile: '', own: 'write', error: 'boom' }).mockRejectedValueOnce(new Error('timed out'))
    await own.approval.load()
    expect([own.approval.mode, own.approval.error]).toEqual(['write', 'boom'])
    await own.approval.load()
    expect([own.approval.mode, own.approval.error]).toEqual(['write', 'timed out'])
  })

  test('sending a message reads the mode again without waiting for it; a read that answers after a later one is dropped', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    replayer.next = () => undefined
    const slow = Promise.withResolvers<{ profile: string; own: string; error: string }>()
    vi.mocked(svc.ApprovalMode).mockReturnValueOnce(slow.promise as ReturnType<typeof svc.ApprovalMode>).mockResolvedValueOnce({ profile: 'write', own: '', error: '' })
    expect(await tab.send('hello')).toBe(true)
    expect(svc.ApprovalMode).toHaveBeenCalledTimes(1)
    expect(tab.approval.mode).toBeNull()
    await tab.approval.load()
    expect(tab.approval.mode).toBe('write')
    slow.resolve({ profile: 'yolo', own: '', error: '' })
    await new Promise((r) => setTimeout(r, 0))
    expect(tab.approval.mode).toBe('write')
    expect(tab.transcript.messages.filter(info)).toEqual([])
  })
})

describe('where a conversation stands', () => {
  const ask = { type: 'extension_ui_request', id: 'ui-1', method: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'] }

  test('one phase for each case, a pending request first', () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    expect(tab.phase).toBe('idle')
    tab.handle({ type: 'agent_start' })
    expect(tab.phase).toBe('running')
    tab.handle({ type: 'queue_update', steering: [], followUp: ['next'] })
    expect(tab.phase).toBe('running')
    tab.handle(ask)
    expect(tab.phase).toBe('needsYou')
    tab.handle({ type: 'subagent_lifecycle', payload: { id: 'Scout', agent: 'task', status: 'running' } })
    tab.handle({ type: 'subagent_lifecycle', payload: { id: 'Docs', agent: 'task', status: 'running' } })
    // Subagents still run while the tab waits for you: a count apart, the phase stays.
    expect(tab.phase).toBe('needsYou')
    expect(tab.subagents.running).toBe(2)

    const queued = new TabState('tab-2', '/work/proj', {})
    queued.handle({ type: 'queue_update', steering: ['wait'], followUp: [] })
    expect(queued.phase).toBe('queued')

    const done = new TabState('tab-3', '/work/proj', {})
    done.attention = 'done'
    expect(done.phase).toBe('done')
    done.attention = 'error'
    expect(done.phase).toBe('failed')

    const closed = new TabState('tab-4', '/work/proj', {})
    closed.closed = 'omp exited'
    expect(closed.phase).toBe('failed')
    closed.handle(ask)
    expect(closed.phase).toBe('needsYou')
  })
})

describe('what was done in a pending request', () => {
  const req = (id: string) => ({ type: 'extension_ui_request', id, method: 'form', html: '<form><input name="db"></form>' })
  const draft = { value: 'postgres on staging', scroll: {}, focused: true, shown: true }

  test('stays while it waits and goes once it is answered, cancelled or expires, or omp stops', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    for (const id of ['ui-1', 'ui-2', 'ui-3']) {
      tab.handle(req(id))
      tab.requestDrafts.set(id, { ...draft })
    }
    await tab.answer('ui-1', { data: { db: 'postgres on staging' } })
    expect([...tab.requestDrafts.keys()]).toEqual(['ui-2', 'ui-3'])
    // omp withdraws a request it no longer waits on (its timeout included)
    tab.handle({ type: 'extension_ui_request', id: 'c-1', method: 'cancel', targetId: 'ui-2' })
    expect([...tab.requestDrafts.keys()]).toEqual(['ui-3'])
    expect(tab.requestDrafts.get('ui-3')?.value).toBe('postgres on staging')
    tab.onRestarting(1, 3, 'omp exited')
    expect(tab.requestDrafts.size).toBe(0)
  })

  test('an answer omp refused keeps it, to try again', async () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.handle(req('ui-1'))
    tab.requestDrafts.set('ui-1', { ...draft })
    vi.mocked(svc.Respond).mockRejectedValueOnce(new Error('gone'))
    await tab.answer('ui-1', { data: {} })
    expect(tab.requestDrafts.has('ui-1')).toBe(true)
  })
})

describe('plan mode', () => {
  const planMarksOf = (tab: TabState) => tab.transcript.messages.flatMap((m) => (m.mark?.kind === 'plan' ? [m.mark.on ? 'on' : 'off'] : []))

  test("the plan chip follows get_state, sends /plan on and off, and leaves a divider instead of omp's note", async () => {
    const seen: boolean[] = []
    const tab = await play('plan-mode', (tab, l) => {
      if (l.pipa === 'response' && l.command === 'get_state') seen.push(tab.planMode)
    })
    const prompts = vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt' && !ownRead(c[2])).map((c) => messageOf(c[2]))
    expect(prompts.slice(0, 2)).toEqual(['/plan on', '/plan off'])
    // Read before the chip, after /plan on, after /plan off, while the plan waited, and after its approval.
    expect(seen).toEqual([false, true, false, true, false])
    expect(tab.planMode).toBe(false)
    // Live: on and off from the chip, on with /plan <task>, off once the plan was approved.
    expect(planMarksOf(tab)).toEqual(['on', 'off', 'on', 'off'])
    expect(tab.transcript.messages.filter((m) => m.role === 'command').map((m) => m.content)).toEqual([])
  })

  test('the plan approval carries its file, and refine then approve answer with the option chosen', async () => {
    const asked: Record<string, unknown>[] = []
    await play('plan-mode', (tab, l) => {
      if (l.type === 'extension_ui_request' && l.method === 'select') asked.push({ ...tab.ui[0] })
    })
    expect(asked).toHaveLength(2)
    for (const r of asked) {
      expect(r).toMatchObject({ approval: true, options: ['Approve and execute', 'Refine plan'], planFilePath: expect.stringMatching(/\/local\/demo-plan\.md$/) })
      expect(String(r.title)).toMatch(/^Approve plan "demo" and start implementation\?\n\n# Split the parser/)
    }
    expect(vi.mocked(svc.Respond).mock.calls.map((c) => c[1])).toEqual([
      { id: asked[0].id, value: 'Refine plan' },
      { id: asked[1].id, value: 'Approve and execute' },
    ])
  })

  test('plan mode cannot change under a goal, during a reply, or while omp is down', async () => {
    const goal = { id: 'g1', objective: 'Ship it', status: 'active', tokensUsed: 10, timeUsedSeconds: 1, createdAt: 1, updatedAt: 1 }
    const tab = new TabState('tab-1', '/work/proj', { goal: { enabled: true, mode: 'active', goal } })
    expect(tab.planBlock).toBe('plan.goal')
    await tab.setPlanMode(true)
    const busy = new TabState('tab-2', '/work/proj', {})
    busy.busy = true
    expect(busy.planBlock).toBe('plan.busy')
    busy.busy = false
    busy.closed = 'gone'
    expect(busy.planBlock).toBe('goal.closed')
    expect(vi.mocked(call)).not.toHaveBeenCalled()
    // In plan mode, no goal either.
    expect(new TabState('tab-3', '/work/proj', { planModeEnabled: true }).goalBlock).toBe('goal.plan')
  })

  test("omp's refusal is a toast in its words, though it comes behind the command's answer and the state, and the mode stays off", async () => {
    const refusal = 'Plan mode is disabled. Enable it in settings (plan.enabled).'
    const tab = new TabState('tab-1', '/work/proj', { planModeEnabled: false })
    replayer.next = (command) => {
      if (command === 'get_state') return { planModeEnabled: false, isSettled: true }
      if (command !== 'prompt') return null
      setTimeout(() => tab.handle({ type: 'command_output', text: refusal }), 20)
      return { agentInvoked: false }
    }
    await tab.setPlanMode(true)
    expect(tab.planMode).toBe(false)
    expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['warning', refusal]])
    expect(tab.transcript.messages).toEqual([])
  })

  test('a plan mode command that does not reach omp says that it failed', async () => {
    const tab = new TabState('tab-1', '/work/proj', { planModeEnabled: true })
    replayer.next = (command) => {
      if (command === 'get_state') return { planModeEnabled: true, isSettled: true }
      if (command === 'prompt') throw new Error('omp is gone')
    }
    await tab.setPlanMode(false)
    expect(tab.planMode).toBe(true)
    expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['error', 'plan.failed']])
  })
})

describe('the / command catalog', () => {
  const catalog = (...names: string[]) => names.map((name) => ({ name, source: 'builtin' as const }))

  test('is read from omp when the tab opens, and each available_commands_update replaces it', async () => {
    vi.mocked(call).mockResolvedValueOnce({ commands: catalog('todo', 'jobs') })
    const tab = new TabState('t', '/w', {})
    await tab.loadCommands()
    expect(call).toHaveBeenCalledWith('t', 'get_available_commands')
    expect(tab.commands.map((c) => c.name)).toEqual(['todo', 'jobs'])
    // A skill installed: omp sends the whole catalog again.
    tab.handle({ type: 'available_commands_update', commands: [...catalog('todo', 'jobs'), { name: 'review', source: 'skill' }] })
    expect(tab.commands.map((c) => [c.name, c.source])).toEqual([['todo', 'builtin'], ['jobs', 'builtin'], ['review', 'skill']])
  })

  test('an update that arrives while it is read is newer and stays; a failed read keeps the list', async () => {
    let answer!: (v: unknown) => void
    vi.mocked(call).mockImplementationOnce(() => new Promise((r) => (answer = r)))
    const tab = new TabState('t', '/w', {})
    const read = tab.loadCommands()
    tab.handle({ type: 'available_commands_update', commands: catalog('new') })
    answer({ commands: catalog('old') })
    await read
    expect(tab.commands.map((c) => c.name)).toEqual(['new'])

    vi.mocked(call).mockRejectedValueOnce(new Error('omp closed'))
    await tab.loadCommands()
    expect(tab.commands.map((c) => c.name)).toEqual(['new'])
  })
})

describe('/ commands omp runs itself', () => {
  const last = (tab: TabState) => tab.transcript.messages.at(-1)
  /** omp answering a prompt: the outputs come first, then whether the agent took it */
  const answer = (tab: TabState, outputs: string[], agentInvoked?: boolean) =>
    vi.mocked(call).mockImplementationOnce(async () => {
      for (const text of outputs) tab.handle({ type: 'command_output', text })
      return agentInvoked === undefined ? {} : { agentInvoked }
    })

  test('show the command typed, its output under it, more output added to it', async () => {
    const tab = new TabState('t', '/w', {})
    answer(tab, ['## [19.8.4]', '- more'], false)
    await tab.send('/changelog last ')
    expect(tab.transcript.messages.filter((m) => m.role === 'command')).toHaveLength(1)
    expect(last(tab)).toMatchObject({ role: 'command', command: '/changelog last', content: '## [19.8.4]\n\n- more' })
  })

  test('one without output shows alone; one omp made a prompt of (a skill) shows none, its message is omp\'s', async () => {
    const tab = new TabState('t', '/w', {})
    answer(tab, [], false)
    await tab.send('/fast')
    expect(last(tab)).toMatchObject({ role: 'command', command: '/fast', content: '' })
    const n = tab.transcript.messages.length
    answer(tab, [], true)
    await tab.send('/skill:release-notes')
    answer(tab, [])
    await tab.send('/review the diff')
    expect(tab.transcript.messages).toHaveLength(n)
  })

  test('an output no typed command waits for is a note of its own', async () => {
    const tab = new TabState('t', '/w', {})
    tab.handle({ type: 'command_output', text: 'Reloaded.' })
    expect(last(tab)).toMatchObject({ role: 'command', content: 'Reloaded.' })
    expect(last(tab)?.command).toBeUndefined()
  })

  test('a skill-prompt message carries the skill\'s name', () => {
    const t = fromHistory([{ role: 'custom', customType: 'skill-prompt', attribution: 'user', display: true, details: { name: 'release-notes' }, content: 'x', timestamp: 1 }])
    expect(t.messages[0].skill).toBe('release-notes')
  })
})

test('a / command\'s output that arrives after omp\'s answer still goes under it', async () => {
  const tab = new TabState('t', '/w', {})
  vi.mocked(call).mockResolvedValueOnce({ agentInvoked: false })
  await tab.send('/jobs')
  tab.handle({ type: 'command_output', text: 'No background jobs running.' })
  expect(tab.transcript.messages.filter((m) => m.role === 'command').map((m) => [m.command, m.content])).toEqual([['/jobs', 'No background jobs running.']])
})

describe('a conversation omp takes to another folder', () => {
  const WT = '/home/me/.omp/wt/one'
  const message = { role: 'custom', customType: 'session-move', content: "This session's working directory moved", display: true, details: { fromCwd: '/w', cwd: WT }, timestamp: 5 }
  const SUMMARY = `Moved to worktree ${WT} on branch one (checked out, uncommitted changes carried over).`
  const move = (tab: TabState) => {
    tab.handle({ type: 'message_start', message })
    tab.handle({ type: 'message_end', message })
  }
  const say = (tab: TabState, text: string) => tab.handle({ type: 'command_output', text })
  const shown = (tab: TabState) => tab.transcript.messages.map((m) => (m.mark?.kind === 'move' ? `→ ${m.mark.to}` : `${m.command ?? m.role}: ${m.content}`))

  test.each([
    ['before omp answers', true],
    ['after it, as frames come in batches', false],
  ])('leaves the command and a divider, the warnings but not the summary: %s', async (_name, first) => {
    const tab = new TabState('t', '/w', {})
    const frames = () => {
      move(tab)
      say(tab, SUMMARY)
      say(tab, 'Warning: Worktree created, but post-checkout hook exited with 1')
    }
    vi.mocked(call).mockImplementationOnce(async () => {
      if (first) frames()
      return { agentInvoked: false }
    })
    await tab.send('/wt one')
    if (!first) frames()
    expect(tab.cwd).toBe(WT)
    expect(shown(tab)).toEqual(['/wt one: Warning: Worktree created, but post-checkout hook exited with 1', `→ ${WT}`])
    // The next start opens the tab there.
    expect(savedTab(tab).cwd).toBe(WT)
  })

  test('one that omp refused says why, and nothing moves', async () => {
    const tab = new TabState('t', '/w', {})
    vi.mocked(call).mockImplementationOnce(async () => {
      say(tab, "Worktree creation failed: Branch 'one' already exists; pick another name.")
      return { agentInvoked: false }
    })
    await tab.send('/wt one')
    expect(tab.cwd).toBe('/w')
    expect(shown(tab)).toEqual(["/wt one: Worktree creation failed: Branch 'one' already exists; pick another name."])
    expect(svc.Changes).not.toHaveBeenCalled()
  })

  describe('asked for without typing the command', () => {
    /** omp's answer to /wt: what it does before it answers, then what comes after. */
    const answers = (tab: TabState, before: () => void, after: () => void = () => {}) =>
      vi.mocked(call).mockImplementation((async (_id: string, command: string, params?: { message?: string }) => {
        if (command !== 'prompt' || !params?.message?.startsWith('/wt')) return null
        before()
        setTimeout(after, 20)
        return { agentInvoked: false }
      }) as never)
    const lines = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)

    test.each([
      ['', '/wt'],
      ['   ', '/wt'],
      [' feat/x ', '/wt feat/x'],
      ['-x', '/wt -x'],
      ['a b', '/wt a b'],
      ['one\n/quit\r\n!rm', '/wt one /quit !rm'],
    ])('%j is one line, the argument of one command', async (typed, line) => {
      const tab = new TabState('t', '/w', {})
      answers(tab, () => move(tab))
      expect(await tab.toWorktree(typed)).toBeNull()
      expect(lines()[0]).toBe(line)
    })

    test('it is over as the conversation moves, not when the hook ends, whose warning follows the divider', async () => {
      const tab = new TabState('t', '/w', {})
      // A command before it: the warning is not its output.
      vi.mocked(call).mockImplementationOnce(async () => (say(tab, 'help'), { agentInvoked: false }))
      await tab.send('/help')
      let ended = () => {}
      vi.mocked(call).mockImplementationOnce(() => (move(tab), say(tab, SUMMARY), new Promise((r) => (ended = () => r({ agentInvoked: false })))))
      expect(await tab.toWorktree('one')).toBeNull()
      expect(tab.cwd).toBe(WT)
      say(tab, 'Warning: Worktree created, but post-checkout hook exited with 1')
      ended()
      expect(shown(tab)).toEqual(['/help: help', `→ ${WT}`, 'command: Warning: Worktree created, but post-checkout hook exited with 1'])
    })

    test('a warning before the move is no failure', async () => {
      const tab = new TabState('t', '/w', {})
      answers(tab, () => say(tab, 'Memory is off here.'), () => move(tab))
      expect(await tab.toWorktree('one')).toBeNull()
      await Promise.resolve()
      expect(shown(tab)).toEqual([`→ ${WT}`, 'command: Memory is off here.'])
    })

    test.each([true, false])('a refusal is given back and leaves nothing in the conversation; said before the answer: %s', async (first) => {
      const tab = new TabState('t', '/w', {})
      const refuse = () => say(tab, "Worktree creation failed: Branch 'one' already exists; pick another name.")
      answers(tab, first ? refuse : () => {}, first ? () => {} : refuse)
      expect(await tab.toWorktree('one')).toBe("Worktree creation failed: Branch 'one' already exists; pick another name.")
      expect([tab.cwd, shown(tab)]).toEqual(['/w', []])
      // What comes next is not its own.
      say(tab, 'other')
      expect(shown(tab)).toEqual(['command: other'])
    })

    test('with a message queued, whose reply omp gives before it says that it moved, it is no failure', async () => {
      const tab = new TabState('t', '/w', { sessionId: 's', sessionFile: '/s/w/a.jsonl' })
      vi.mocked(call).mockImplementation((async (_id: string, command: string) => {
        if (command === 'get_state') return { sessionId: 's', sessionFile: '/s/one/a.jsonl' }
        if (command === 'prompt') say(tab, SUMMARY)
        return { agentInvoked: false }
      }) as never)
      expect(await tab.toWorktree('one')).toBeNull()
      expect([tab.cwd, shown(tab)]).toEqual(['/w', [`command: ${SUMMARY}`]])
      move(tab)
      expect(tab.cwd).toBe(WT)
    })

    test('an omp that ends meanwhile says so', async () => {
      const tab = new TabState('t', '/w', {})
      vi.mocked(call).mockRejectedValueOnce(new Error('omp exited'))
      expect(await tab.toWorktree('one')).toBe('omp exited')
    })
  })

  test('the changes are read there, and what a read of the folder before says is dropped', async () => {
    const answers: ((l: ChangeList) => void)[] = []
    vi.mocked(svc.Changes).mockImplementation((() => new Promise((r) => answers.push(r as never))) as never)
    const list = (root: string, path: string) => ({ repo: true, root, prefix: '', files: [{ path }] }) as unknown as ChangeList
    const tab = new TabState('t', '/w', {})
    void tab.changes.read()
    move(tab)
    expect(answers).toHaveLength(2)
    answers[1](list(WT, 'there.ts'))
    answers[0](list('/w', 'here.ts'))
    await vi.waitFor(() => expect(tab.changes.status?.root).toBe(WT))
    await new Promise((r) => setTimeout(r))
    expect(tab.changes.status?.files.map((f) => f.path)).toEqual(['there.ts'])
    vi.mocked(svc.Changes).mockReset()
    // The mode of the folder's own config too.
    expect(svc.ApprovalMode).toHaveBeenCalled()
  })

  test('a move read from the history shows, and moves nothing', async () => {
    const tab = new TabState('t', '/elsewhere', {})
    vi.mocked(svc.Messages).mockResolvedValueOnce([{ role: 'user', content: 'hi', timestamp: 1 }, message] as never)
    vi.mocked(svc.Entries).mockResolvedValueOnce({ entries: [], leafId: '' } as never)
    vi.mocked(call).mockResolvedValue({})
    await tab.loadHistory()
    expect(shown(tab).at(-1)).toBe(`→ ${WT}`)
    expect(tab.cwd).toBe('/elsewhere')
    vi.mocked(call).mockReset()
    vi.mocked(call).mockImplementation((async (_tab: string, command: string, params?: Record<string, unknown>) => replayer.next(command, params)) as never)
  })

  test('on another machine it goes there too, with nothing read on this one', () => {
    const tab = new TabState('t', '/w', {}, '', 'box')
    move(tab)
    expect(tab.cwd).toBe(WT)
    expect(svc.Changes).not.toHaveBeenCalled()
  })
})

describe('extensions\' widgets and title', () => {
  const widget = (key: string, lines?: string[], placement?: string) => ({ type: 'extension_ui_request', id: `w-${key}`, method: 'setWidget', widgetKey: key, widgetLines: lines, widgetPlacement: placement })
  const shown = (tab: TabState) => tab.widgets.map((w) => [w.key, w.placement, w.lines.join('|')])

  test('kept per key in the order they came, above the composer unless said; changed in place; taken away without lines', () => {
    const tab = new TabState('t', '/w', {})
    tab.handle(widget('build', ['✓ build']))
    tab.handle(widget('clock', ['12:00'], 'belowEditor'))
    tab.handle(widget('queue', ['3 jobs'], 'aboveEditor'))
    expect(shown(tab)).toEqual([['build', 'aboveEditor', '✓ build'], ['clock', 'belowEditor', '12:00'], ['queue', 'aboveEditor', '3 jobs']])
    tab.handle(widget('build', ['✗ build', 'see log'], 'belowEditor'))
    expect(shown(tab)[0]).toEqual(['build', 'belowEditor', '✗ build|see log'])
    tab.handle(widget('clock', []))
    tab.handle(widget('queue'))
    expect(shown(tab)).toEqual([['build', 'belowEditor', '✗ build|see log']])
    // None of it waits for an answer.
    expect(tab.ui).toEqual([])
  })

  test('a title an extension sets names the tab while it is open; blank gives the conversation\'s back; never saved', () => {
    const tab = new TabState('t', '/w', { sessionName: 'Fix the parser' })
    tab.handle({ type: 'extension_ui_request', id: 't1', method: 'setTitle', title: 'Deploying…' })
    expect([tab.label, tab.title]).toEqual(['Deploying…', 'Fix the parser'])
    tab.handle({ type: 'extension_ui_request', id: 't2', method: 'setTitle', title: '  ' })
    expect(tab.label).toBe('Fix the parser')
  })

  test('gone when omp restarts: the extensions set them again in the new one', () => {
    const tab = new TabState('t', '/w', {})
    tab.handle(widget('build', ['✓ build']))
    tab.handle({ type: 'extension_ui_request', id: 't1', method: 'setTitle', title: 'Deploying…' })
    tab.onRestarting(1, 3, '')
    expect(tab.widgets).toEqual([])
    expect(tab.extensionTitle).toBe('')
  })
})

describe('a conversation\'s name once compaction cut its start', () => {
  const compacted = () => fromHistory([{ role: 'user', content: [{ type: 'text', text: 'a later question' }] }])

  test('the tab shows the name the list gives it, not the first message left in its context', async () => {
    vi.mocked(svc.SessionTitle).mockResolvedValueOnce('Act as a principal designer')
    const tab = new TabState('t', '/w', {})
    tab.transcript = compacted()
    replayer.next = (command) => (command === 'get_state' ? { sessionFile: '/s/a.jsonl' } : undefined)
    expect(tab.title).toBe('a later question')
    await tab.refresh()
    await vi.waitFor(() => expect(tab.title).toBe('Act as a principal designer'))
    expect(svc.SessionTitle).toHaveBeenCalledWith(tab.id, '/s/a.jsonl')
  })

  test('a name omp saved comes first; another session starts over; a session without a name yet asks again', async () => {
    vi.mocked(svc.SessionTitle).mockResolvedValue('')
    const tab = new TabState('t', '/w', {})
    tab.transcript = compacted()
    replayer.next = (command) => (command === 'get_state' ? { sessionFile: '/s/a.jsonl' } : undefined)
    await tab.refresh()
    await tab.refresh()
    expect(svc.SessionTitle).toHaveBeenCalledTimes(2)
    expect(tab.title).toBe('a later question')

    vi.mocked(svc.SessionTitle).mockResolvedValue('First prompt')
    await tab.refresh()
    await vi.waitFor(() => expect(tab.title).toBe('First prompt'))
    await tab.refresh()
    expect(svc.SessionTitle).toHaveBeenCalledTimes(3)

    replayer.next = (command) => (command === 'get_state' ? { sessionFile: '/s/a.jsonl', sessionName: 'Renamed' } : undefined)
    await tab.refresh()
    expect(tab.title).toBe('Renamed')

    replayer.next = (command) => (command === 'get_state' ? { sessionFile: '/s/b.jsonl' } : undefined)
    vi.mocked(svc.SessionTitle).mockResolvedValue('')
    await tab.refresh()
    expect(tab.title).toBe('a later question')
  })
})

describe('Fast mode', () => {
  test('reads get_state; an omp without the fields says no support', () => {
    expect(new TabState('t', '/w', { fastModeEnabled: true, fastModeActive: false, fastModeSupported: true }).fast).toEqual({ enabled: true, active: false, supported: true })
    expect(new TabState('t', '/w', {}).fast).toEqual({ enabled: false, active: false, supported: false })
  })

  test('set_fast_mode turns it on or off and the state is read again; a refusal shows omp\'s error', async () => {
    const tab = new TabState('t', '/w', {})
    vi.mocked(call).mockResolvedValueOnce({})
    vi.mocked(call).mockResolvedValueOnce({ fastModeEnabled: true, fastModeActive: true, fastModeSupported: true })
    await tab.setFastMode(true)
    expect(vi.mocked(call).mock.calls.slice(0, 2).map((c) => [c[1], c[2]])).toEqual([['set_fast_mode', { enabled: true }], ['get_state', undefined]])
    await vi.waitFor(() => expect(tab.fast.active).toBe(true))
    vi.mocked(call).mockRejectedValueOnce(new Error('Fast mode is not supported by this model'))
    await tab.setFastMode(true)
    expect(tab.toasts.at(-1)).toMatchObject({ level: 'error', text: 'Fast mode is not supported by this model' })
  })
})

describe('Slow mode', () => {
  test('reads get_state, with where it lives; an omp without the fields says no support', () => {
    expect(new TabState('t', '/w', { slowModeSupported: true, slowModeEnabled: true, slowModeScope: 'global' }).slow).toEqual({ enabled: true, supported: true, scope: 'global' })
    expect(new TabState('t', '/w', { slowModeSupported: true, slowModeScope: 'elsewhere' }).slow).toEqual({ enabled: false, supported: true, scope: '' })
    expect(new TabState('t', '/w', {}).slow).toEqual({ enabled: false, supported: false, scope: '' })
  })

  test('set_slow_mode is sent as asked and the state is read again, for Fast and Slow to show what omp did; a refusal shows omp\'s words', async () => {
    const tab = new TabState('t', '/w', {})
    vi.mocked(call).mockResolvedValueOnce({})
    vi.mocked(call).mockResolvedValueOnce({ slowModeSupported: true, slowModeEnabled: true, fastModeEnabled: false })
    await tab.setSlowMode(true)
    expect(vi.mocked(call).mock.calls.slice(0, 2).map((c) => [c[1], c[2]])).toEqual([['set_slow_mode', { enabled: true }], ['get_state', undefined]])
    await vi.waitFor(() => expect(tab.slow.enabled).toBe(true))
    vi.mocked(call).mockRejectedValueOnce(new Error('Slow mode cannot be combined with Fast mode'))
    await tab.setSlowMode(false)
    expect(tab.toasts.at(-1)).toMatchObject({ level: 'error', text: 'Slow mode cannot be combined with Fast mode' })
  })
})

describe('omp retrying a request', () => {
  const toasts = (tab: TabState) => tab.toasts.map((t) => [t.level, t.text])

  test('a retry says when, why and which attempt; its end clears it, and a failure with its final error is a toast', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const tab = new TabState('tab-1', '/w', {})
    tab.handle({ type: 'auto_retry_start', attempt: 2, maxAttempts: 4, delayMs: 12000, errorMessage: '529 overloaded' })
    expect(tab.autoRetry).toEqual({ attempt: 2, max: 4, until: Date.now() + 12000, error: '529 overloaded' })
    expect(tab.activity).toBe('tab.retrying')
    tab.handle({ type: 'auto_retry_end', success: false, attempt: 4, finalError: 'Overloaded: gave up' })
    expect(tab.autoRetry).toBeNull()
    expect(tab.activity).toBe('')
    expect(toasts(tab)).toEqual([['error', 'Overloaded: gave up']])
    vi.useRealTimers()
  })

  test('a retry that worked ends quietly', () => {
    const tab = new TabState('tab-1', '/w', {})
    tab.handle({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 1000, errorMessage: 'x' })
    tab.handle({ type: 'auto_retry_end', success: true, attempt: 1 })
    expect(tab.autoRetry).toBeNull()
    expect(tab.toasts).toEqual([])
    // A failure with nothing to say shows nothing either.
    tab.handle({ type: 'auto_retry_end', success: false, attempt: 1 })
    expect(tab.toasts).toEqual([])
  })

  test('Stop retrying sends abort_retry and nothing else: not the turn\'s abort', async () => {
    const tab = new TabState('tab-1', '/w', {})
    await tab.stopRetry()
    const sent = vi.mocked(call).mock.calls.map((c) => c[1])
    expect(sent).toEqual(['abort_retry'])
  })

  test('a fallback is told with where from and to, and its reason when omp gives one; the one that answered reads the state again', async () => {
    const tab = new TabState('tab-1', '/w', {})
    tab.handle({ type: 'retry_fallback_applied', from: 'a/one', to: 'b/two', role: 'default' })
    tab.handle({ type: 'retry_fallback_applied', from: 'b/two', to: 'c/three', role: 'default', reason: 'rate limited' })
    expect(toasts(tab)).toEqual([
      ['info', 'tab.fallback'],
      ['info', 'tab.fallbackReason'],
    ])
    vi.mocked(call).mockClear()
    tab.handle({ type: 'retry_fallback_succeeded', model: 'c/three', role: 'default' })
    await Promise.resolve()
    expect(vi.mocked(call).mock.calls.map((c) => c[1])).toContain('get_state')
    expect(tab.toasts).toHaveLength(2)
  })
})

describe('what the user sends brings the view to the end', () => {
  /** A tab whose view was left scrolled up. */
  const away = () => {
    const tab = new TabState('tab-1', '/work/proj', {})
    tab.view.following = false
    return tab
  }
  const view = (tab: TabState) => ({ asked: tab.followRequest, following: tab.view.following })

  test('a prompt that starts a turn does', async () => {
    const tab = away()
    await tab.send('next step')
    expect(view(tab)).toEqual({ asked: 1, following: true })
  })

  test('retry does', async () => {
    const tab = away()
    const prompt = { role: 'user', content: 'hi', timestamp: 1 }
    replayer.next = (command) => {
      if (command === 'get_entries') return { entries: [{ id: 'u1', type: 'message', timestamp: '2026-01-01T00:00:00Z', message: prompt }], leafId: 'u1' }
      if (command === 'get_messages') return []
      if (command === 'navigate_tree') return { editorText: 'hi' }
    }
    await tab.loadEntries(true)
    await tab.retry(fromHistory([prompt]).messages[0])
    expect(call).toHaveBeenCalledWith('tab-1', 'prompt', { message: 'hi' })
    expect(view(tab)).toEqual({ asked: 1, following: true })
  })

  test('a shell command does, as soon as it shows; one refused while another runs does not', async () => {
    const tab = away()
    const answer = Promise.withResolvers<unknown>()
    replayer.next = (command) => (command === 'bash' ? answer.promise : undefined)
    const pending = tab.runShell('ls', false)
    expect(view(tab)).toEqual({ asked: 1, following: true })
    tab.view.following = false
    expect(await tab.runShell('pwd', false)).toBe(false)
    expect(view(tab)).toEqual({ asked: 1, following: false })
    answer.resolve({ output: '', exitCode: 0, cancelled: false, truncated: false })
    await pending
  })

  test('a message that only joins the queue leaves the view where it was', async () => {
    const tab = away()
    tab.handle({ type: 'agent_start' })
    await tab.send('steer it', 'steer')
    await tab.send('after that', 'followUp')
    // A prompt sent while the agent is busy steers it.
    await tab.send('and this')
    expect(view(tab)).toEqual({ asked: 0, following: false })
  })
})
