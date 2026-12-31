// What omp gives a subagent of a `workpool()`: the items of a batch, in a template of its own
// (prompts/tools/workpool-batch.md), whose instructions may change with omp.

export interface Workpool {
  pool: string
  batch: string
  /** omp's instructions to the subagent, before the items */
  rules: string
  items: string[]
}

const OPEN = /^<workpool pool="([^"\n]*)" batch="([^"\n]*)">(?=\n)/
const CLOSE = '\n</workpool>'

/**
 * A batch, when the whole text is one; null for any other text. An item starts
 * at the heading with the next number only, so that one like it inside an
 * item's own text does not cut it.
 */
export function readWorkpool(text: string): Workpool | null {
  const whole = text.trim()
  const open = OPEN.exec(whole)
  if (!open || !whole.endsWith(CLOSE)) return null
  // From the line break after the opening tag to the one before the closing one.
  const body = whole.slice(open[0].length, 1 - CLOSE.length)
  const items: string[] = []
  let rules = ''
  let from = 0
  for (let n = 1; ; n++) {
    const heading = `\n## Item ${n}\n`
    // A heading's line break may be the one that the next heading starts with.
    const at = body.indexOf(heading, from && from - 1)
    const before = body.slice(from, at < 0 ? undefined : Math.max(at, from)).trimEnd()
    if (n === 1) rules = before.trim()
    else items.push(before)
    if (at < 0) return items.length ? { pool: open[1], batch: open[2], rules, items } : null
    from = at + heading.length
  }
}

/** The batch of a subagent's first message, which has omp's words for any task before it. */
export function firstWorkpool(text: string): Workpool | null {
  const at = text.indexOf('<workpool ')
  return at < 0 ? null : readWorkpool(text.slice(at))
}

/** A batch's id without the subagent's, which it starts with: "fix-1-b2" is "b2" in fix-1. */
export function batchName(batch: string, agent: string | undefined): string {
  return agent && batch.startsWith(`${agent}-`) ? batch.slice(agent.length + 1) || batch : batch
}
