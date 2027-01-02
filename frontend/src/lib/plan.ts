/** Plan mode turned on or off: a divider in the conversation. */
export interface PlanMark {
  kind: 'plan'
  on: boolean
}

/**
 * The plan mode dividers a session's entries record along a path, oldest
 * first, each with the index of the entry it belongs after. omp writes a
 * mode_change "plan" on entering plan mode (and again when the plan file
 * changes) and another mode on leaving it: approval, /plan off, a reopen.
 * Off and on again, or on and off, with no message between is no change: so a
 * restart, which pipa turns it on again after, leaves nothing, nor does a
 * review of the plan with plan mode on only for it.
 */
export function planMarks(path: readonly { type: string; mode?: string }[]): { at: number; mark: PlanMark }[] {
  const out: { at: number; mark: PlanMark }[] = []
  let planning = false
  path.forEach((e, i) => {
    if (e.type !== 'mode_change' || (e.mode === 'plan') === planning) return
    planning = !planning
    const last = out.at(-1)
    if (last && !path.slice(last.at, i).some((x) => x.type === 'message')) out.pop()
    else out.push({ at: i, mark: { kind: 'plan', on: planning } })
  })
  return out
}

/** The name omp gave a plan: the quoted title of its approval request, else the plan file's, without "-plan.md". */
export function planSlug(title: string | undefined, planFilePath: string | undefined): string {
  const quoted = /^Approve plan "(.+?)" and start implementation\?/.exec(title ?? '')?.[1]
  if (quoted) return quoted
  const file = (planFilePath ?? '').split(/[\\/]/).pop() ?? ''
  return file.replace(/(-plan)?\.md$/i, '') || 'PLAN'
}

/** The plan's opening lines omp puts in its approval request, after its question. */
export function planPreview(title: string | undefined): string {
  const t = title ?? ''
  const at = t.indexOf('\n\n')
  return at < 0 ? '' : t.slice(at + 2)
}
