// Chips in the composer's text: a mention of a model (^) or of a conversation
// (@) shows as a name in the text and is sent as the token omp reads,
// `^provider/id` or an address such as `session://<id>`.
import { ADDRESS } from './conversations.svelte'

/** A chip in the composer's text: the name at [start, end), sent as its token. */
export interface Chip {
  start: number
  end: number
  token: string
}

/** What a chip is made of: the name it shows and the token it is sent as. */
export interface ChipOption {
  token: string
  name: string
}

/** Prose punctuation a token may end with (omp's TOKEN_TRAILING_PUNCTUATION). */
export const TRAILING = '.,;:!?)]}"\'`'
/** What an address may follow besides white space, and what ends one besides it (omp's MENTION_URL_RE). */
export const OPENS = '"\'`(<='
export const CLOSES = '"\'`()<>'

/** The tokens of a text that may be mentions: where each starts, and its text. */
function tokens(text: string): { start: number; token: string }[] {
  const out: { start: number; token: string }[] = []
  for (const m of text.matchAll(/(^|\s)(\^[^\s^]+)(?=\s|$)/g)) out.push({ start: m.index + m[1].length, token: m[2] })
  for (const m of text.matchAll(ADDRESS)) out.push({ start: m.index, token: m[0] })
  return out.sort((a, b) => a.start - b.start)
}

/**
 * Text with the tokens that mention something as chips, for a draft omp gave
 * back (an edited prompt, a queued one). A token keeps the punctuation after it
 * out of its chip; one that lookup does not know stays text.
 */
export async function draftFrom(text: string, lookup: (token: string) => Promise<ChipOption | null>): Promise<{ text: string; chips: Chip[] }> {
  let out = ''
  let from = 0
  const chips: Chip[] = []
  for (const { start, token } of tokens(text)) {
    let found: ChipOption | null = null
    let end = token.length
    for (;;) {
      found = await lookup(token.slice(0, end))
      if (found || end === 1 || !TRAILING.includes(token[end - 1])) break
      end--
    }
    if (!found) continue
    out += text.slice(from, start)
    chips.push({ start: out.length, end: out.length + found.name.length, token: found.token })
    out += found.name
    from = start + end
  }
  return { text: out + text.slice(from), chips }
}

/** Text and caret after accepting option at the place typed: its chip and a space. */
export function insertChip(
  text: string,
  chips: Chip[],
  at: { start: number; end: number },
  option: ChipOption,
): { text: string; chips: Chip[]; caret: number } {
  const after = text.slice(at.end)
  const space = /^\s/.test(after) ? '' : ' '
  const delta = option.name.length + space.length - (at.end - at.start)
  const chip = { start: at.start, end: at.start + option.name.length, token: option.token }
  const moved = chips.map((c) => (c.start >= at.end ? { ...c, start: c.start + delta, end: c.end + delta } : c))
  return {
    text: text.slice(0, at.start) + option.name + space + after,
    chips: [...moved, chip].sort((a, b) => a.start - b.start),
    caret: chip.end + space.length,
  }
}

/**
 * The chips after the text changed from before to after with the caret at the
 * end of the change: the ones before and after it stay, the ones it touched go.
 */
export function rebase(chips: Chip[], before: string, after: string, caret: number): Chip[] {
  if (!chips.length) return chips
  let tail = after.length - caret
  if (tail < 0 || tail > before.length || before.slice(before.length - tail) !== after.slice(caret)) {
    tail = 0
    while (tail < before.length && tail < after.length && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  }
  const limit = Math.min(before.length, after.length) - tail
  let head = 0
  while (head < limit && before[head] === after[head]) head++
  const oldEnd = before.length - tail
  const delta = after.length - before.length
  return chips.flatMap((c) => {
    if (c.end <= head) return [c]
    if (c.start >= oldEnd) return [{ ...c, start: c.start + delta, end: c.end + delta }]
    return []
  })
}

/** A selection with no chip cut: a caret inside one goes to its nearer edge, a range grows over the ones it cuts. */
export function snapSelection(chips: Chip[], start: number, end: number): [number, number] {
  for (const c of chips) {
    if (start === end) {
      if (c.start < start && start < c.end) return start - c.start <= c.end - start ? [c.start, c.start] : [c.end, c.end]
      continue
    }
    if (c.start < start && start < c.end) start = c.start
    if (c.start < end && end < c.end) end = c.end
  }
  return [start, end]
}

/** Whether a chip starts the text: the text is a message then, whatever the chip's name starts with. */
export const leads = (chips: Chip[]) => chips.some((c) => c.start === 0)

/**
 * The text sent for a draft: each chip as its token, with a space before it
 * and after it unless what is there may be next to it, as omp reads tokens.
 */
export function serialize(text: string, chips: Chip[]): string {
  let out = ''
  let from = 0
  for (const c of chips) {
    const address = !c.token.startsWith('^')
    out += text.slice(from, c.start)
    if (out && !/\s$/.test(out) && !(address && OPENS.includes(out.at(-1)!))) out += ' '
    out += c.token
    const rest = text.slice(c.end)
    const word = /^\S*/.exec(rest)![0]
    if (word && ![...word].every((ch) => TRAILING.includes(ch)) && !(address && CLOSES.includes(word[0]))) out += ' '
    from = c.end
  }
  return out + text.slice(from)
}
