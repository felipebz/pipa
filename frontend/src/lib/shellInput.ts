// The ! prefix of the composer: a shell command of the user's, run by omp, as in its TUI.

/** A draft that runs a command instead of going to the agent. */
export interface ShellInput {
  command: string
  /** !!: the output stays out of the model's context */
  excluded: boolean
}

/**
 * The command a submitted draft holds, as omp reads it: a text that starts
 * with ! (or !!) and has something after it. A text that starts with something
 * pasted is a message: a pasted "!" is Markdown or a copied prompt, not a command.
 */
export function shellInput(text: string, pasted = false): ShellInput | null {
  if (pasted || !text.startsWith('!')) return null
  const excluded = text.startsWith('!!')
  const command = text.slice(excluded ? 2 : 1).trim()
  return command ? { command, excluded } : null
}

/** What the composer becomes while the text leads with !, the command still to come or not: it does not talk to the agent. */
export function shellMode(text: string, pasted = false): 'shell' | 'excluded' | null {
  const lead = text.trimStart()
  if (pasted || !lead.startsWith('!')) return null
  return lead.startsWith('!!') ? 'excluded' : 'shell'
}

/** The draft with its output kept from the model (!!) or shown to it (!): the same command after the sigil. */
export function withExcluded(text: string, excluded: boolean): string {
  const [, lead, , command] = /^(\s*)(!{1,2})([\s\S]*)$/.exec(text) ?? []
  if (command === undefined) return text
  // A command that starts with a ! of its own is kept apart from a single sigil.
  return lead + (excluded ? '!!' : command.startsWith('!') ? '! ' : '!') + command
}
