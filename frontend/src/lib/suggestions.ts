// The conversations the agent suggests with pipa's own tool: the call, which is
// in the conversation as any other, is all there is of a suggestion.
import type { ToolRun } from './transcript'

/** The tool's name (internal/agent/suggest.go). */
export const SUGGEST = 'pipa_suggest_conversation'

export interface Suggestion {
  /** the tool call it was made with */
  id: string
  title: string
  prompt: string
}

/** What a call suggests, once pipa told the agent that it shows; null for any other call. */
export function suggestionOf(run: ToolRun | undefined, block?: any): Suggestion | null {
  if (run?.name !== SUGGEST || run.status !== 'done') return null
  const { title, prompt } = run.args ?? block?.arguments ?? {}
  return typeof title === 'string' && typeof prompt === 'string' ? { id: run.id, title: title.trim(), prompt: prompt.trim() } : null
}

/** The prompt too: some servers give the calls of every reply the same ids. */
export const sameSuggestion = (a: Suggestion | null, b: Suggestion) => a?.id === b.id && a.prompt === b.prompt

/** Context key for what a suggestion's card does; the tabs are named by their ids. */
export const suggestionOpener = Symbol('suggestionOpener')
export interface SuggestionOpener {
  /** a tab is being opened */
  readonly busy: boolean
  /** the conversation in this tab can have one opened in a worktree */
  worktreeOffered(from: string): boolean
  /** the tab opened with it, while there is one */
  tabOf(s: Suggestion): string | undefined
  /** Opens it from this tab, its prompt in the composer: the user sends it. */
  open(s: Suggestion, from: string, worktree: boolean): void
  show(tab: string): void
  /** Puts its prompt in the composer of the conversation in this tab, after what is typed there. */
  here(s: Suggestion, tab: string): void
}
