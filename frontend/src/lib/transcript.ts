// Rebuilds the conversation from omp session events. The functions mutate
// plain objects so they work on Svelte $state proxies and in tests alike.

import { registeredMentions, type ModelMention } from './modelMentions'

export interface Msg {
  key: string
  role: string
  content: any
  streaming: boolean
  model?: string
  provider?: string
  usage?: any
  stopReason?: string
  errorMessage?: string
  timestamp?: number
  attribution?: string
  customType?: string
  display?: boolean
  /** fileMention: the files omp read for the @ mentions of the next prompt */
  files?: { path: string; skippedReason?: string }[]
  /** a prompt's ^ model mentions omp registered, from its richText */
  mentions?: ModelMention[]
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
  /** messageId (or synthetic key) -> index in messages */
  index: Record<string, number>
  /** key of the message a full-snapshot stream (subagents) is updating */
  current: string | null
  seq: number
}

export function newTranscript(): Transcript {
  return { messages: [], tools: {}, index: {}, current: null, seq: 0 }
}

function cloneContent(content: any): any {
  if (Array.isArray(content)) return content.map((b) => (b && typeof b === 'object' ? { ...b } : b))
  return content ?? []
}

function fromMessage(key: string, m: any, streaming: boolean): Msg {
  return {
    key,
    role: m?.role ?? 'unknown',
    content: cloneContent(m?.content),
    streaming,
    model: m?.model,
    provider: m?.provider,
    usage: m?.usage,
    stopReason: m?.stopReason,
    errorMessage: m?.errorMessage,
    timestamp: m?.timestamp,
    attribution: m?.attribution,
    customType: m?.customType,
    display: m?.display,
    files: Array.isArray(m?.files) ? m.files.map((f: any) => ({ path: String(f?.path ?? ''), skippedReason: f?.skippedReason })) : undefined,
    mentions: registeredMentions(m?.richText),
  }
}

function upsert(t: Transcript, key: string, m: any, streaming: boolean) {
  const msg = fromMessage(key, m, streaming)
  const i = t.index[key]
  if (i == null) {
    t.index[key] = t.messages.length
    t.messages.push(msg)
  } else {
    t.messages[i] = msg
  }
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

function applyToolResultMessage(t: Transcript, m: any) {
  const id = m?.toolCallId
  if (!id) return
  const run = t.tools[id] ?? { id, name: m.toolName, args: undefined, status: 'pending' as const }
  run.result = { content: m.content, details: m.details }
  run.status = m.isError ? 'error' : 'done'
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
      c[i] = { ...(ev.block ?? {}) }
      break
    case 'text_delta':
      c[i] = { type: 'text', ...(c[i] ?? {}) }
      c[i].text = (c[i].text ?? '') + (ev.delta ?? '')
      break
    case 'thinking_delta':
      c[i] = { type: 'thinking', ...(c[i] ?? {}) }
      c[i].thinking = (c[i].thinking ?? '') + (ev.delta ?? '')
      break
    case 'toolcall_delta':
      c[i] = { type: 'toolCall', ...(c[i] ?? {}) }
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
      const key = ev.messageId ?? `s${++t.seq}`
      t.current = key
      upsert(t, key, ev.message, ev.message?.role === 'assistant')
      if (ev.message?.role === 'toolResult') applyToolResultMessage(t, ev.message)
      return true
    }
    case 'message_update': {
      const key = ev.messageId ?? t.current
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
      const key = ev.messageId ?? t.current ?? `s${++t.seq}`
      upsert(t, key, ev.message, false)
      noteToolCalls(t, ev.message)
      if (ev.message?.role === 'toolResult') applyToolResultMessage(t, ev.message)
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
        run.partial = ev.partialResult
        if (ev.args) run.args = ev.args
      }
      return true
    }
    case 'tool_execution_end': {
      const run = t.tools[ev.toolCallId] ?? { id: ev.toolCallId, name: ev.toolName, args: undefined, status: 'running' as const }
      run.result = ev.result
      run.partial = undefined
      run.status = ev.isError ? 'error' : 'done'
      run.endedAt = Date.now()
      t.tools[ev.toolCallId] = run
      return true
    }
  }
  return false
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
  return t
}

/** Appends a local note (command output, errors) to the conversation. */
export function addNote(t: Transcript, role: 'command' | 'error' | 'info', text: string) {
  const key = `n${++t.seq}`
  t.index[key] = t.messages.length
  t.messages.push({ key, role, content: text, streaming: false, timestamp: Date.now() })
}

/** Marks messages still streaming as finished (after an abort or crash). */
export function settle(t: Transcript) {
  for (const m of t.messages) m.streaming = false
  for (const run of Object.values(t.tools)) {
    if (run.status === 'running' || run.status === 'pending') {
      if (!run.result) run.status = 'error'
    }
  }
}
