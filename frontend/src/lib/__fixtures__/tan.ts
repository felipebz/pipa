// A /tan as omp 19.9.2 tells of it: its frames over RPC and the messages it leaves.

const about = (id: string, work: string) => ({ jobId: `job-${id}`, agentId: id, work })
const custom = (customType: string, display: boolean, content: string, details: object, timestamp: number) => ({ role: 'custom', customType, content, display, attribution: 'agent', details, timestamp })

export const dispatched = (id: string, work: string, at = 1000) => custom('background-tan-dispatch', true, work, { ...about(id, work), sessionFile: `/s/a/${id}.jsonl` }, at)
/** Cancelled, or with its model failing, it is this too, with "(no output)". */
export const ended = (id: string, work: string, report: string, at = 5000, more: object = {}) => custom('tan-result', true, work, { ...about(id, work), failed: false, durationMs: 4000, report, ...more }, at)
/** The one for the model. */
export const recorded = (id: string, work: string, at = 5000) => custom('tan-result', false, `<system-notice>\nRecord only: the user's side agent \`${id}\` finished\n</system-notice>`, { ...about(id, work), failed: false, durationMs: 4000 }, at)

let seq = 0
export const frames = (message: object) => {
  const messageId = `tan-msg-${++seq}`
  return [{ type: 'message_start', messageId, message }, { type: 'message_end', messageId, message }]
}
export const output = (id: string) => ({ type: 'command_output', text: `Dispatched background tan ${id}` })
export const lifecycle = (id: string, status: string) => ({ type: 'subagent_lifecycle', payload: { id, agent: 'tan', agentSource: 'user', detached: true, status, index: 0, sessionFile: `/s/a/${id}.jsonl` } })
export const progress = (id: string, work: string) => ({ type: 'subagent_progress', payload: { index: 0, agent: 'tan', task: work, assignment: work, detached: true, progress: { id, agent: 'tan', status: 'running', durationMs: 10, recentTools: [], recentOutput: [] } } })
export const says = (id: string, text: string, more: object = {}) =>
  ['message_start', 'message_end'].map((type) => ({ type: 'subagent_event', payload: { id, event: { type, message: { role: 'assistant', content: text ? [{ type: 'text', text }] : [], timestamp: 3000, stopReason: 'stop', ...more } } } }))
