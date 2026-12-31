import { guidedGoalPrompt } from './guidedGoal'

// omp's /commit: the agent gets a draft of its own changes and commits them.
// omp makes a prompt of the command and records it in place of what was typed
// (prompts/commit-request.md in omp). Read by its opening and its headings
// alone; the Go side reads session files the same way (internal/agent/typedprompt.go).

export const COMMIT = '/commit'

const OPENING = '## Commit Request\n\nThe user ran `/commit`'
const WITH = ' with: '
const DRAFT = '\n\n### Draft\n'

/** The /commit a prompt of omp's was made of, with its instructions; null for any other text. */
function commitPrompt(text: string): string | null {
  if (!text.startsWith(OPENING)) return null
  // The last heading, and the last paragraph before it, are omp's: the instructions may hold the like.
  const draft = text.lastIndexOf(DRAFT)
  const end = draft < 0 ? -1 : text.lastIndexOf('\n\n', draft - 1)
  if (end < OPENING.length) return null
  const rest = text.slice(OPENING.length, end)
  if (!rest.trim()) return COMMIT
  return rest.startsWith(WITH) ? `${COMMIT} ${rest.slice(WITH.length).trim()}` : null
}

const SCHEDULED = '## Scheduled Run\n\npipa '
const REQUEST = '\n\n### Request\n\n'

/**
 * What pipa sent for a prompt the user had scheduled (ScheduledPrompt in
 * internal/agent/typedprompt.go); null for any other text. notifies: the agent
 * was told to notify what is worth it, and the end of the run says nothing.
 */
export function scheduledPrompt(text: string): { prompt: string; notifies: boolean } | null {
  const at = text.startsWith(SCHEDULED) ? text.indexOf(REQUEST) : -1
  return at < 0 ? null : { prompt: text.slice(at + REQUEST.length), notifies: text.slice(0, at).includes('`pipa_notify`') }
}

/** What the user typed for a prompt omp recorded: the command for one omp made of a command, any other as it is. */
export function typedPrompt(text: string): string {
  return guidedGoalPrompt(text) ?? commitPrompt(text) ?? scheduledPrompt(text)?.prompt ?? text
}
