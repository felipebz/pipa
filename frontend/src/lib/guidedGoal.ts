// omp's /guided-goal: the agent interviews the user in the conversation, then
// sets the goal itself. omp makes a prompt of the command, its instructions
// for the interview with the user's idea in them, and records that prompt in
// place of what was typed (goals/guided-interview.ts in omp). pipa shows the
// command and the idea; the Go side reads session files the same way
// (internal/agent/guidedgoal.go).

export const GUIDED_GOAL = '/guided-goal'

/** The command that starts the interview, with the user's rough idea, if any. */
export const guidedGoalCommand = (idea = ''): string => `${GUIDED_GOAL} ${idea.trim()}`.trimEnd()

/** The prompt is omp's own when it opens with the command's name and tells the agent how to set the goal. */
const OPENING = '`/guided-goal`:'
const CREATE = '`op: "create"`'
/** The idea, up to the last closing tag: it may hold one itself. */
const IDEA = /<rough-goal>\n([\s\S]*)\n<\/rough-goal>/

/** The /guided-goal a prompt of omp's was made of, with its idea; null for any other text. */
export function guidedGoalPrompt(text: string): string | null {
  if (!text.startsWith(OPENING) || !text.includes(CREATE)) return null
  return guidedGoalCommand(IDEA.exec(text)?.[1])
}
