/** A batch as omp 19.9.1 sends it to a subagent. */
export function workpoolText(batch: string, ...items: string[]): string {
  return poolText('review', batch, ...items)
}

export function poolText(pool: string, batch: string, ...items: string[]): string {
  return `<workpool pool="${pool}" batch="${batch}">
You are a worker in pool \`${pool}\`. Complete every item below in order.
After EACH item, call \`yield\` once as \`{ key, data }\` or \`{ key, error }\`:
- \`key\`: the item's 1-based number.
- \`data\`: its self-contained outcome/evidence value.

The tool tells you which keys remain; the final key ends the turn automatically.
NEVER combine several items into one yield.
${items.map((text, i) => `## Item ${i + 1}\n${text}`).join('\n')}
</workpool>`
}

/** omp's words before the task in a subagent's first message */
export const ASSIGNED = 'Complete assignment thoroughly:\n\n'
