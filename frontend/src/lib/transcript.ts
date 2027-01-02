// Rebuilds the conversation from omp session events. The functions mutate
// plain objects so they work on Svelte $state proxies and in tests alike.

import { registeredMentions, type Mention } from './modelMentions'
import { noticeKeyword } from './magicKeywords'
import { scheduledPrompt, typedPrompt } from './typedPrompt'
import { advisorNotes, type AdvisorNote } from './advisor'
import { finishedJobs, type FinishedJob } from './jobs'
import type { GoalMark } from './goal'
import type { PlanMark } from './plan'
import { tanOf, tanWork, type TanRun } from './tan'

export interface Msg {
  key: string
  role: string
  content: any
  streaming: boolean
  model?: string
  provider?: string
  usage?: any
  /** how long a reply took to come, and to its first token, in ms */
  duration?: number
  ttft?: number
  stopReason?: string
  errorMessage?: string
  timestamp?: number
  attribution?: string
  customType?: string
  display?: boolean
  /** fileMention: the files omp read for the @ mentions of the next prompt */
  files?: { path: string; skippedReason?: string }[]
  /** a prompt's mentions omp registered, from its richText */
  mentions?: Mention[]
  /** a divider: a change to the model's context (compaction, shake, clear), to the goal or of folder */
  mark?: Mark
  /** a command note: the / command typed that omp ran itself, which the note's output (its content) answers */
  command?: string
  /** a skill the user invoked (omp's skill-prompt message): its name */
  skill?: string
  /** a prompt's magic keywords omp applied: the ids of the notices it sent ahead of it */
  keywords?: string[]
  /** an advisor's card: the notes it left, one line each */
  /** a prompt pipa sent at the time the user had scheduled */
  scheduled?: boolean
  advisor?: AdvisorNote[]
  /** the background jobs whose results this message gives the agent */
  jobs?: FinishedJob[]
  /** the card of a /tan */
  tan?: TanRun
  /** a shell command of the user's (a ! in the composer): its command is `command`, what it did is here */
  shell?: ShellRun
  /** the session entry it is of, for one out of omp's context that was loaded above the others (prependEntries) */
  entry?: string
  /** it was too large for omp to send: parts of it are missing */
  cut?: boolean
}

/** What a shell command of the user's did, as omp records it (bashExecution). */
export interface ShellRun {
  output: string
  /** none while it runs or when it was cancelled */
  exitCode?: number
  cancelled: boolean
  /** cancelled by omp's time limit, not by the user; only known live, as omp does not record it */
  timedOut?: boolean
  /** omp cut the output: what shows is its tail */
  truncated: boolean
  /** a !! command: kept from the model's context */
  excluded: boolean
  running: boolean
  /** how long it ran; only known live, as omp does not record it */
  ms?: number
}

/** A divider's facts. */
export type Mark = ContextMark | GoalMark | PlanMark | MoveMark

/** The conversation went on in another folder (/wt, /move). */
export interface MoveMark {
  kind: 'move'
  from: string
  to: string
}

/** What a context action did: a divider in the conversation. */
export interface ContextMark {
  kind: 'compact' | 'shake' | 'handoff' | 'clear'
  /** the compaction mode (`/compact <mode>`) or the method omp recorded */
  mode?: string
  /** context tokens before and after */
  before?: number
  after?: number
  /** tokens freed, when omp records that instead of an after */
  freed?: number
}

/** The custom message a request passed from the /btw panel to the conversation is. */
export const BTW_INJECT = 'btw-inject'

/** A request /btw passed to the conversation: it starts a turn as a prompt does. */
export function isBtwInject(m: { role: string; customType?: string; attribution?: string }): boolean {
  return m.role === 'custom' && m.customType === BTW_INJECT && m.attribution === 'user'
}

/** A message that starts a turn of the user's: a prompt they wrote, or a request from /btw. */
export function startsTurn(m: { role: string; customType?: string; attribution?: string }): boolean {
  return (m.role === 'user' && m.attribution !== 'agent') || isBtwInject(m)
}

/** The custom message omp shows a shake or an idle compaction with. */
export const MARKER = 'idle-compaction-marker'

/** The kind of mark for a compaction method. */
export function markKind(method: string | undefined): ContextMark['kind'] {
  return method === 'shake' ? 'shake' : method === 'handoff' ? 'handoff' : 'compact'
}

/**
 * The mark omp records: a marker (`{method, tokensBefore, tokensAfter?,
 * tokensFreed?}`), as a shake's custom message and entry carry it, or a
 * compaction summary. An after it lacks is not worked out from tokensFreed:
 * omp counts the two differently, so the freed tokens show instead.
 */
export function markOf(m: { method?: string; tokensBefore?: number; tokensAfter?: number; tokensFreed?: number }): ContextMark {
  const kind = markKind(m.method)
  return {
    kind,
    mode: kind === 'compact' ? m.method : undefined,
    before: m.tokensBefore || undefined,
    after: m.tokensAfter ?? undefined,
    freed: m.tokensAfter == null ? m.tokensFreed || undefined : undefined,
  }
}

/** The move a message of omp's tells of, undefined for any other. */
export function moveOf(m: any): MoveMark | undefined {
  if (m?.role !== 'custom' || m.customType !== 'session-move') return undefined
  const { fromCwd, cwd } = m.details ?? {}
  return typeof fromCwd === 'string' && typeof cwd === 'string' && cwd ? { kind: 'move', from: fromCwd, to: cwd } : undefined
}

function messageMark(m: any): ContextMark | MoveMark | undefined {
  if (m?.role === 'compactionSummary') return markOf(m)
  if (m?.role === 'custom' && m.customType === MARKER && m.details) return markOf(m.details)
  return moveOf(m)
}

export interface ToolRun {
  id: string
  name: string
  args: any
  intent?: string
  status: 'pending' | 'running' | 'done' | 'error'
  partial?: any
  result?: any
  startedAt?: number
  endedAt?: number
}

export interface Transcript {
  messages: Msg[]
  tools: Record<string, ToolRun>
  /** key -> index in messages */
  index: Record<string, number>
  /** the key of each /tan's card, by its agent's id */
  tans: Record<string, string>
  /** key of the message a full-snapshot stream (subagents) is updating */
  current: string | null
  seq: number
  /** how many times another omp took over what shows: each one counts its messageIds from the start */
  takeovers: number
  /** the last plan the agent proposed: its call, and whether the user has yet to approve it */
  plan?: { call: string; refused: boolean }
  /** the oldest session entry loaded above the messages omp gave; none until one is */
  top?: string
}

export function newTranscript(): Transcript {
  return { messages: [], tools: {}, index: {}, tans: {}, current: null, seq: 0, takeovers: 0 }
}

/** Another omp goes on with the conversation as it shows: its messages are none of those here, which keep their keys. */
export function takenOver(t: Transcript) {
  t.takeovers++
  t.current = null
}

/** The key of a message by the id omp gave it, which is unique only within one omp. */
function liveKey(t: Transcript, messageId: string | undefined): string | undefined {
  return messageId && t.takeovers ? `${messageId}/${t.takeovers}` : messageId
}

function cloneContent(content: any): any {
  if (Array.isArray(content)) return content.map((b) => (b && typeof b === 'object' ? { ...b } : b))
  return content ?? []
}

/** A prompt's content, its text as the user typed it. */
function promptContent(content: any): any {
  if (typeof content === 'string') return typedPrompt(content)
  const blocks = cloneContent(content)
  for (const b of blocks) if (b?.type === 'text' && typeof b.text === 'string') b.text = typedPrompt(b.text)
  return blocks
}

/** What a prompt of the user's is that pipa sent at the time scheduled for it; null for any other message. */
export function scheduledOf(m: any): { prompt: string; notifies: boolean } | null {
  if (m?.role !== 'user') return null
  const first = typeof m.content === 'string' ? m.content : m.content?.find?.((b: any) => b?.type === 'text')?.text
  return typeof first === 'string' ? scheduledPrompt(first) : null
}

/** A command typed in omp's terminal, which may record the prompt it makes of it as a hidden message of its own; undefined for any other. */
function hiddenCommand(m: any): string | undefined {
  if (m?.role !== 'developer') return undefined
  const text = typeof m.content === 'string' ? m.content : m.content?.[0]?.text
  if (typeof text !== 'string') return undefined
  const typed = typedPrompt(text)
  return typed === text ? undefined : typed
}

function fromMessage(key: string, m: any, streaming: boolean): Msg {
  const hidden = hiddenCommand(m)
  if (hidden) return { key, role: 'command', command: hidden, content: '', streaming: false, timestamp: m.timestamp }
  const mark = messageMark(m)
  return {
    key,
    role: m?.role ?? 'unknown',
    // What a move says is for the model: its divider is all that shows.
    content: m?.role === 'user' ? promptContent(m.content) : mark?.kind === 'move' ? '' : cloneContent(m?.content),
    streaming,
    model: m?.model,
    provider: m?.provider,
    usage: m?.usage,
    duration: m?.duration,
    ttft: m?.ttft,
    stopReason: m?.stopReason,
    errorMessage: m?.errorMessage,
    timestamp: m?.timestamp,
    attribution: m?.attribution,
    customType: m?.customType,
    display: m?.display,
    files: Array.isArray(m?.files) ? m.files.map((f: any) => ({ path: String(f?.path ?? ''), skippedReason: f?.skippedReason })) : undefined,
    mentions: registeredMentions(m?.richText),
    mark,
    skill: m?.role === 'custom' && m.customType === 'skill-prompt' && typeof m.details?.name === 'string' ? m.details.name : undefined,
    advisor: advisorNotes(m),
    ...(scheduledOf(m) ? { scheduled: true } : {}),
    jobs: finishedJobs(m),
    ...(m?.role === 'bashExecution' ? { command: String(m.command ?? ''), shell: shellRun(m) } : {}),
  }
}

/** A bashExecution message, or the result of the bash command, as a run. */
export function shellRun(m: any, running = false): ShellRun {
  return {
    output: typeof m?.output === 'string' ? m.output : '',
    exitCode: typeof m?.exitCode === 'number' ? m.exitCode : undefined,
    cancelled: m?.cancelled === true,
    truncated: m?.truncated === true,
    excluded: m?.excludeFromContext === true,
    running,
  }
}

function upsert(t: Transcript, key: string, m: any, streaming: boolean) {
  const msg = fromMessage(key, m, streaming)
  const i = t.index[key] ?? t.messages.length
  if (msg.role === 'user') msg.keywords = appliedKeywords(t, i)
  const tan = tanOf(m)
  // One card for all that is told of a /tan: what another message shows does not show again.
  if (tan && noteTan(t, tan, key)) msg.display = false
  else if (tan) msg.tan = { ...t.messages[t.index[key]]?.tan, ...tan }
  if (i === t.messages.length) {
    t.index[key] = i
    t.messages.push(msg)
  } else {
    t.messages[i] = msg
  }
  notePlan(t, m)
}

/** omp's words for a plan the user did not approve; an approval's are others. */
const REFUSED_PLAN = /^(The user did not approve plan |Plan .+ was not approved, )/m

const wordsOf = (m: any): string => (Array.isArray(m.content) ? m.content.map((b: any) => b?.text ?? '').join('\n') : String(m.content ?? ''))

/** Notes what a message tells of the last plan: the result of its proposal, by a tool or a command of the shell, or an approval in a later review. */
function notePlan(t: Transcript, m: any) {
  if (m?.role === 'developer') {
    if (t.plan?.refused !== false && wordsOf(m).startsWith('Plan approved.')) t.plan = { call: t.plan?.call ?? '', refused: false }
    return
  }
  if (m?.role !== 'toolResult' || m.isError) return
  const d = m.toolName === 'propose' ? m.details : m.details?.toolCommands?.find?.((c: any) => c?.tool === 'propose')?.inner
  if (d?.planFilePath) t.plan = { call: m.toolCallId, refused: REFUSED_PLAN.test(wordsOf(m)) }
}

/**
 * Puts what is told of a /tan in its card: the one it has, or the command typed,
 * whose place it takes. False when there is neither: with key, the message of
 * that key is to be the card; without, one goes at the end.
 */
export function noteTan(t: Transcript, tan: TanRun, key?: string): boolean {
  const card = t.tans[tan.id]
  let i: number | undefined = card === undefined ? undefined : t.index[card]
  if (i !== undefined && card === key) return false
  if (i === undefined) {
    const typed = t.messages.findLastIndex((m) => m.role === 'command' && !!tan.work && tanWork(m.command ?? '') === tan.work.trim())
    if (typed >= 0) i = typed
  }
  if (i === undefined) {
    const own = key ?? `n${++t.seq}`
    t.tans[tan.id] = own
    if (key) return false
    t.index[own] = t.messages.length
    t.messages.push({ key: own, role: 'custom', content: tan.work, streaming: false, timestamp: Date.now(), tan })
    return true
  }
  const m = t.messages[i]
  t.tans[tan.id] = m.key
  // A note's output stays out: what omp says of a start that went well is dropped, and there is no other.
  t.messages[i] = { ...(m.tan ? m : { key: m.key, role: 'custom', content: tan.work, streaming: false, timestamp: m.timestamp }), tan: { ...m.tan, ...tan, work: tan.work || (m.tan?.work ?? '') } }
  return true
}

/** Takes the cards of the /tan that started during a reply, which omp records after it, to where they did. */
function placeTans(t: Transcript) {
  let moved = false
  for (const key of Object.values(t.tans)) {
    const at = t.messages.findIndex((m) => m.key === key)
    const { timestamp = 0 } = t.messages[at]
    let to = at
    while (to > 0 && t.messages[to - 1].role !== 'compactionSummary' && (t.messages[to - 1].timestamp ?? 0) > timestamp) to--
    if (to === at) continue
    t.messages.splice(to, 0, ...t.messages.splice(at, 1))
    moved = true
  }
  if (moved) t.messages.forEach((m, i) => (t.index[m.key] = i))
}

/** The text of the last reply that has any. */
export function lastSaid(t: Transcript): string {
  const text = (m: Msg) => (Array.isArray(m.content) ? m.content.flatMap((b: any) => (b?.type === 'text' && b.text ? [b.text] : [])).join('\n') : '')
  for (const m of t.messages.toReversed()) if (m.role === 'assistant' && text(m).trim()) return text(m)
  return ''
}

/** The keywords omp applied to the prompt at i: the notices among the hidden messages just ahead of it. */
function appliedKeywords(t: Transcript, i: number): string[] | undefined {
  const ids: string[] = []
  for (let j = i - 1; j >= 0 && t.messages[j].role === 'custom' && t.messages[j].display === false; j--) {
    const k = noticeKeyword(t.messages[j].customType)
    if (k) ids.unshift(k.id)
  }
  return ids.length ? ids : undefined
}

/** Records the tool calls of an assistant message so cards can show args before execution starts. */
function noteToolCalls(t: Transcript, m: any) {
  if (m?.role !== 'assistant' || !Array.isArray(m.content)) return
  for (const b of m.content) {
    if (b?.type === 'toolCall' && b.id && !t.tools[b.id]) {
      t.tools[b.id] = { id: b.id, name: b.name, args: b.arguments, intent: b.intent, status: 'pending' }
    }
  }
}

/**
 * How a call omp moved to the background goes on (its result says so, and later
 * updates of the call); undefined for any other, and for a task, whose agents show apart.
 */
function backgroundStatus(result: { details?: { async?: { state?: string; type?: string } } } | undefined): ToolRun['status'] | undefined {
  const job = result?.details?.async
  if (!job || job.type === 'task') return undefined
  return job.state === 'running' ? 'running' : job.state === 'completed' ? 'done' : 'error'
}

/** Whether a result is the last of a call in the background. */
function jobEnded(result: Parameters<typeof backgroundStatus>[0]): boolean {
  const status = backgroundStatus(result)
  return status === 'done' || status === 'error'
}

function applyToolResultMessage(t: Transcript, m: any, live = false) {
  const id = m?.toolCallId
  if (!id) return
  const run = t.tools[id] ?? { id, name: m.toolName, args: undefined, status: 'pending' as const }
  // omp holds this back until the calls before it end: the job it says is running may have ended since.
  if (jobEnded(run.result) && backgroundStatus(m) === 'running') return
  run.result = { content: m.content, details: m.details }
  run.status = m.isError ? 'error' : ((live && backgroundStatus(run.result)) || 'done')
  t.tools[id] = run
}

/** Applies one assistantMessageEvent delta (protocol `messageUpdates: "delta"`). */
function applyDelta(msg: Msg, ev: any) {
  if (!Array.isArray(msg.content)) msg.content = []
  const c = msg.content as any[]
  const i = ev.contentIndex ?? 0
  switch (ev.type) {
    case 'start':
      if (ev.message?.content) msg.content = cloneContent(ev.message.content)
      break
    case 'text_start':
    case 'thinking_start':
    case 'toolcall_start':
      c[i] = { ...ev.block }
      break
    case 'text_delta':
      c[i] = { type: 'text', ...c[i] }
      c[i].text = (c[i].text ?? '') + (ev.delta ?? '')
      break
    case 'thinking_delta':
      c[i] = { type: 'thinking', ...c[i] }
      c[i].thinking = (c[i].thinking ?? '') + (ev.delta ?? '')
      break
    case 'toolcall_delta':
      c[i] = { type: 'toolCall', ...c[i] }
      c[i].partialJson = (c[i].partialJson ?? '') + (ev.delta ?? '')
      break
    case 'text_end':
      c[i] = { ...(ev.block ?? c[i] ?? { type: 'text' }), text: ev.content ?? c[i]?.text ?? '' }
      break
    case 'thinking_end':
      c[i] = { ...(ev.block ?? c[i] ?? { type: 'thinking' }), thinking: ev.content ?? c[i]?.thinking ?? '' }
      break
    case 'toolcall_end':
      if (ev.toolCall) c[i] = { ...ev.toolCall }
      break
    case 'image_end':
      if (ev.content) c[i] = { ...ev.content }
      break
  }
}

/**
 * Applies a session event. `full` is true for streams whose message_update
 * frames carry complete snapshots without a messageId (subagent events).
 * Returns true when the event was a transcript event.
 */
export function applyEvent(t: Transcript, ev: any, full = false): boolean {
  switch (ev?.type) {
    case 'message_start': {
      const key = liveKey(t, ev.messageId) ?? `s${++t.seq}`
      t.current = key
      upsert(t, key, ev.message, ev.message?.role === 'assistant')
      if (ev.message?.role === 'toolResult') applyToolResultMessage(t, ev.message)
      return true
    }
    case 'message_update': {
      const key = liveKey(t, ev.messageId) ?? t.current
      if (!key) return true
      const i = t.index[key]
      if (i == null) {
        upsert(t, key, ev.message, true)
        return true
      }
      const msg = t.messages[i]
      if (!full && ev.assistantMessageEvent) {
        applyDelta(msg, ev.assistantMessageEvent)
      } else if (Array.isArray(ev.message?.content)) {
        msg.content = cloneContent(ev.message.content)
      }
      msg.streaming = true
      return true
    }
    case 'message_end': {
      const key = liveKey(t, ev.messageId) ?? t.current ?? `s${++t.seq}`
      upsert(t, key, ev.message, false)
      noteToolCalls(t, ev.message)
      if (ev.message?.role === 'toolResult') applyToolResultMessage(t, ev.message, true)
      if (t.current === key) t.current = null
      return true
    }
    case 'tool_execution_start': {
      const prev = t.tools[ev.toolCallId]
      t.tools[ev.toolCallId] = {
        id: ev.toolCallId,
        name: ev.toolName,
        args: ev.args ?? prev?.args,
        intent: ev.intent ?? prev?.intent,
        status: 'running',
        startedAt: Date.now(),
      }
      return true
    }
    case 'tool_execution_update': {
      const run = t.tools[ev.toolCallId]
      if (run) {
        // Past its end, a call in the background goes on: its output so far takes the place of the result.
        const status = run.result ? backgroundStatus(ev.partialResult) : undefined
        if (status) {
          run.result = ev.partialResult
          run.status = status
          run.endedAt = status === 'running' ? undefined : Date.now()
        } else run.partial = ev.partialResult
        if (ev.args) run.args = ev.args
      }
      return true
    }
    case 'tool_execution_end': {
      const run = t.tools[ev.toolCallId] ?? { id: ev.toolCallId, name: ev.toolName, args: undefined, status: 'running' as const }
      // A job can end before the call that started it does: its last update came first.
      const result = jobEnded(run.partial) && backgroundStatus(ev.result) === 'running' ? run.partial : ev.result
      run.result = result
      run.partial = undefined
      run.status = ev.isError ? 'error' : (backgroundStatus(result) ?? 'done')
      run.endedAt = run.status === 'running' ? undefined : Date.now()
      t.tools[ev.toolCallId] = run
      return true
    }
  }
  return false
}

/** An entry's whole text as a message, to show as the conversation does; a summary, which has no role, shows as a reply. */
export function entryMsg(e: { id: string; role?: string; customType?: string }, blocks: string[]): Msg {
  return { key: e.id, role: e.role || 'assistant', customType: e.customType, content: blocks.map((text) => ({ type: 'text', text })), streaming: false }
}

/** Builds a transcript from saved messages (get_messages). */
export function fromHistory(messages: any[]): Transcript {
  const t = newTranscript()
  for (const m of messages ?? []) {
    const key = `h${++t.seq}`
    upsert(t, key, m, false)
    noteToolCalls(t, m)
    if (m?.role === 'toolResult') applyToolResultMessage(t, m)
  }
  for (const run of Object.values(t.tools)) {
    if (run.status === 'pending') run.status = 'done'
  }
  placeTans(t)
  return t
}

/** A session entry as omp sends it, whole. */
export interface FullEntry {
  id: string
  type: string
  timestamp: string
  message?: any
  [field: string]: any
}

/** What an entry too large to send keeps that is safe to show: omp cuts texts, lists and objects anywhere. */
function cutMessage(m: any): any {
  const content = Array.isArray(m?.content)
    ? m.content.flatMap((b: any) => {
        if (b?.type === 'text' || b?.type === 'thinking') return [b]
        if (b?.type !== 'toolCall') return []
        return [{ ...b, arguments: Object.fromEntries(Object.entries(b.arguments ?? {}).filter(([, v]) => typeof v !== 'object')) }]
      })
    : typeof m?.content === 'string'
      ? m.content
      : []
  return { ...m, role: m?.role ?? 'unknown', content, details: undefined, richText: undefined }
}

/** The message get_messages would give for an entry, were it in the context; null for an entry that is none. */
export function entryMessage(e: FullEntry, cut = false): any {
  const timestamp = Date.parse(e.timestamp)
  const m =
    e.type === 'message'
      ? e.message
      : e.type === 'custom_message'
        ? { role: 'custom', customType: e.customType, content: e.content, display: e.display, details: e.details, attribution: e.attribution, timestamp }
        : e.type === 'compaction'
          ? { role: 'compactionSummary', method: e.method, tokensBefore: e.tokensBefore, tokensAfter: e.tokensAfter, timestamp }
          : null
  return cut && e.type !== 'compaction' ? cutMessage(m) : m
}

/** Whether the conversation shows anything of an entry: not of a tool's result, which its call's card has, nor of what omp hides. */
export function entryShows(e: FullEntry): boolean {
  if (e.type === 'message') return e.message?.role !== 'toolResult' && e.message?.role !== 'developer' && (e.message?.role !== 'assistant' || e.message.content?.length > 0)
  return e.type === 'custom_message' ? e.display !== false : e.type === 'compaction' || e.type === 'reset_boundary'
}

/**
 * Puts entries out of omp's context, oldest first, above the conversation;
 * cut has the ids of those that came cut. A call and its result may come
 * apart: the result, later in the session, is here already.
 */
export function prependEntries(t: Transcript, entries: FullEntry[], cut: ReadonlySet<string> = new Set()) {
  const old = newTranscript()
  // omp may have kept one from before the others in the context.
  const here = new Set(t.messages.filter((m) => !m.entry && m.timestamp !== undefined).map((m) => `${m.role} ${m.timestamp}`))
  entries.forEach((e, i) => {
    const key = `entry ${e.id}`
    if (e.type === 'reset_boundary') {
      old.index[key] = old.messages.length
      old.messages.push({ key, role: 'contextMark', content: '', streaming: false, timestamp: Date.parse(e.timestamp), mark: { kind: 'clear' } })
    }
    const m = entryMessage(e, cut.has(e.id))
    // omp makes one anew when its images do not fit: the same compaction.
    const next = entries[i + 1]
    if (e.method === 'snapcompact' && next?.method === 'snapcompact' && next.parentId === e.id && next.firstKeptEntryId === e.firstKeptEntryId) return
    if (!m || here.has(`${m.role} ${m.timestamp}`)) return
    upsert(old, key, m, false)
    noteToolCalls(old, m)
    if (m.role === 'toolResult') applyToolResultMessage(old, m)
  })
  placeTans(old)
  t.plan ??= old.plan
  for (const m of old.messages) {
    m.entry = m.key.slice('entry '.length)
    if (cut.has(m.entry)) m.cut = true
  }
  for (const [id, run] of Object.entries(old.tools)) {
    const known = t.tools[id]
    if (!known) t.tools[id] = run.status === 'pending' ? { ...run, status: 'done' } : run
    else if (known.args === undefined) t.tools[id] = { ...known, name: run.name, args: run.args, intent: run.intent }
  }
  // A /tan that started there and whose end is here already has its one card where it started.
  for (const [id, key] of Object.entries(old.tans)) {
    const later = t.messages[t.index[t.tans[id]]]
    const card = old.messages[old.index[key]] ?? old.messages.find((m) => m.key === key)
    if (later?.tan && card?.tan) {
      card.tan = { ...card.tan, ...later.tan, work: card.tan.work || later.tan.work }
      later.tan = undefined
      later.display = false
    }
    t.tans[id] = key
  }
  // omp's word on a compaction it made by itself comes after the compaction, whose divider says it.
  let before: Msg | undefined
  t.messages = [...old.messages, ...t.messages].filter((m) => {
    if (m.entry && m.customType === MARKER && m.mark?.kind === 'compact' && before?.role === 'compactionSummary') return false
    if (m.display !== false) before = m
    return true
  })
  t.index = {}
  t.messages.forEach((m, i) => (t.index[m.key] = i))
}

/** Takes out the messages of a transcript read from disk that are not older than one about to come live. */
export function cutFrom(t: Transcript, live: any) {
  if (live?.timestamp === undefined) return
  const at = t.messages.findIndex((m) => m.timestamp !== undefined && m.timestamp >= live.timestamp)
  if (at < 0) return
  t.messages.splice(at)
  for (const [key, i] of Object.entries(t.index)) if (i >= at) delete t.index[key]
}

/**
 * Adds to a reloaded conversation the end of the one on screen before, which
 * omp does not give back: get_messages leaves out a reply cut short, and an omp
 * that died may not have saved it. With nothing in common between the two, only
 * the last turn is added. Local notes stay out, as on any reload.
 */
export function keepTail(t: Transcript, shown: Transcript) {
  // What was loaded above is not of the end, and is in the session.
  const before = { ...shown, messages: shown.messages.filter((m) => !m.entry) }
  const local = new Set(['command', 'error', 'info', 'contextMark'])
  const id = (m: Msg) => (m.timestamp === undefined ? '' : `${m.role} ${m.timestamp}`)
  const saved = new Set(t.messages.map(id).filter(Boolean))
  const last = before.messages.findLastIndex((m) => saved.has(id(m)))
  const from = last >= 0 ? last + 1 : Math.max(0, before.messages.findLastIndex(startsTurn))
  for (const m of before.messages.slice(from)) {
    if (local.has(m.role) || (m.role === 'assistant' && !m.content?.length) || (m.tan && t.tans[m.tan.id])) continue
    const key = `h${++t.seq}`
    if (m.tan) t.tans[m.tan.id] = key
    t.index[key] = t.messages.length
    t.messages.push({ ...m, key, streaming: false })
    if (m.role !== 'assistant' || !Array.isArray(m.content)) continue
    for (const b of m.content) if (b?.type === 'toolCall' && before.tools[b.id]) t.tools[b.id] ??= before.tools[b.id]
  }
  // The cards omp never got to record, for it does so after the reply: each under what it was under.
  const lost = before.messages.flatMap((m, i) => (last >= 0 && i < from && m.tan && !t.tans[m.tan.id] ? [{ m, i }] : []))
  for (const { m, i } of lost) {
    const over = before.messages.slice(0, i).findLast((x) => saved.has(id(x)) || (x.tan && t.tans[x.tan.id]))
    const at = over ? t.messages.findIndex((x) => (over.tan ? x.key === t.tans[over.tan.id] : id(x) === id(over))) + 1 : 0
    const key = `h${++t.seq}`
    t.tans[m.tan!.id] = key
    t.messages.splice(at, 0, { ...m, key })
  }
  if (lost.length) t.messages.forEach((m, i) => (t.index[m.key] = i))
  // A call that was saved without its result: the output that had arrived.
  for (const [call, run] of Object.entries(before.tools)) {
    const now = t.tools[call]
    if (now && (!now.result || lostCall(now)) && (run.result || run.partial)) t.tools[call] = run
  }
}

/** A call whose omp ended before it did: its result is omp saying so. */
function lostCall(run: ToolRun): boolean {
  return !!run.result?.content?.[0]?.text?.startsWith?.('Previous OMP process exited before this tool returned')
}

/** The calls of the last batch that the end of omp left without an answer. */
export function lostCalls(t: Transcript): ToolRun[] {
  const calls = (m: Msg): any[] => (m.role === 'assistant' && Array.isArray(m.content) ? m.content.filter((b: any) => b?.type === 'toolCall') : [])
  const batch = t.messages.findLast((m) => calls(m).length)
  return batch ? calls(batch).flatMap((b) => (t.tools[b.id] && lostCall(t.tools[b.id]) ? [t.tools[b.id]] : [])) : []
}

/** Appends a local note (command output, errors) to the conversation. */
export function addNote(t: Transcript, role: 'command' | 'error' | 'info', text: string) {
  const key = `n${++t.seq}`
  t.index[key] = t.messages.length
  t.messages.push({ key, role, content: text, streaming: false, timestamp: Date.now() })
}

/** Appends a / command omp ran itself, with its output when it gave one; its key, for more output. */
export function addCommand(t: Transcript, command: string, output = ''): string {
  const key = `n${++t.seq}`
  t.index[key] = t.messages.length
  t.messages.push({ key, role: 'command', command, content: output, streaming: false, timestamp: Date.now() })
  return key
}

/** Appends the user's shell command, running: omp answers when it ends. Its key, to settle it. */
export function addShell(t: Transcript, command: string, excluded: boolean): string {
  const key = `n${++t.seq}`
  t.index[key] = t.messages.length
  t.messages.push({ key, role: 'bashExecution', command, content: '', shell: shellRun({ excludeFromContext: excluded }, true), streaming: false, timestamp: Date.now() })
  return key
}

/** Swaps a running shell command for what omp answered. */
export function settleShell(t: Transcript, key: string, result: any) {
  const i = t.index[key]
  const m = i == null ? undefined : t.messages[i]
  if (!m?.shell) return
  const shell = shellRun({ ...result, excludeFromContext: m.shell.excluded })
  if (result?.timedOut === true) shell.timedOut = true
  if (m.timestamp) shell.ms = Date.now() - m.timestamp
  t.messages[i] = { ...m, shell }
}

/** Takes a shell command off the conversation: omp refused it, so it never ran. */
export function dropShell(t: Transcript, key: string) {
  const i = t.index[key]
  if (i == null) return
  t.messages.splice(i, 1)
  delete t.index[key]
  for (const [k, at] of Object.entries(t.index)) if (at > i) t.index[k] = at - 1
}

/** Adds a later output of the same command under the ones before. */
export function appendOutput(t: Transcript, key: string, output: string) {
  const i = t.index[key]
  const m = i == null ? undefined : t.messages[i]
  if (!m) return
  t.messages[i] = { ...m, content: m.content ? `${m.content}\n\n${output}` : output }
}

/** Appends a divider for what a context action or a goal did. */
export function addMark(t: Transcript, mark: Mark) {
  const key = `n${++t.seq}`
  t.index[key] = t.messages.length
  t.messages.push({ key, role: 'contextMark', content: '', streaming: false, timestamp: Date.now(), mark })
}

/**
 * Puts dividers the session's entries record after the messages they follow:
 * marksAfter gives those of a message, oldest first; first, those before
 * every message.
 */
export function insertMarks(t: Transcript, marksAfter: (m: Msg) => Mark[] | undefined, first: Mark[] = []) {
  const divider = (mark: Mark, timestamp?: number): Msg => ({ key: `n${++t.seq}`, role: 'contextMark', content: '', streaming: false, timestamp, mark })
  const out: Msg[] = first.map((mark) => divider(mark, t.messages[0]?.timestamp))
  for (const m of t.messages) {
    out.push(m)
    for (const mark of marksAfter(m) ?? []) out.push(divider(mark, m.timestamp))
  }
  if (out.length === t.messages.length) return
  t.messages = out
  t.index = {}
  out.forEach((m, i) => (t.index[m.key] = i))
}

/** Marks messages still streaming as finished (after an abort or crash); jobsRun: calls in the background go on. */
export function settle(t: Transcript, jobsRun = false) {
  for (const m of t.messages) m.streaming = false
  for (const run of Object.values(t.tools)) {
    if (run.status === 'running' || run.status === 'pending') {
      if (!run.result) run.status = 'error'
      else if (!jobsRun) run.status = 'done'
    }
  }
}
