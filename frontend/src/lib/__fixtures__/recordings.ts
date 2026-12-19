// Recordings made with PIPA_RECORD and cleaned by scripts/sanitize-recording.mjs.
// Lines with a `pipa` field are what the UI sent and got back; the rest are
// omp frames in the order the UI received them.

const files = import.meta.glob('./*.ndjson', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

export interface Line {
  /** set on lines the UI side wrote: start, sent, response, crash, restarting, restart_failed, restarted, stopped, closed */
  pipa?: string
  command?: string
  params?: Record<string, unknown>
  data?: unknown
  error?: string
  type?: string
  messageId?: string
  message?: { role?: string; content?: unknown; customType?: string }
  assistantMessageEvent?: { type: string; contentIndex?: number }
  /** subagent_event: the subagent's id and its own session event */
  payload?: { id: string; event?: Line; [key: string]: unknown }
  [key: string]: unknown
}

export const names = Object.keys(files)
  .map((f) => f.slice(2, -'.ndjson'.length))
  .sort()

export function recording(name: string): Line[] {
  const raw = files[`./${name}.ndjson`]
  if (raw == null) throw new Error(`no fixture ${name}`)
  return raw
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
}

export function frames(name: string): Line[] {
  return recording(name).filter((l) => !l.pipa)
}

/** Data of the first `get_messages` response, for the reopen scenarios. */
export function history(name: string): unknown[] {
  const r = recording(name).find((l) => l.pipa === 'response' && l.command === 'get_messages')
  if (!r || !Array.isArray(r.data)) throw new Error(`${name} has no get_messages response`)
  return r.data
}

// Entries cut from omp session files (.jsonl), with their paths moved under /work/proj.
const sessions = import.meta.glob('./*.jsonl', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/** The messages of a session file's entries, as `get_messages` gives them. */
export function sessionMessages(name: string): unknown[] {
  const raw = sessions[`./${name}.jsonl`]
  if (raw == null) throw new Error(`no session fixture ${name}`)
  return raw
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .filter((e) => e.type === 'message')
    .map((e) => e.message)
}
