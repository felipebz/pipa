// ^ model mentions, by omp's rules (session/model-mention-syntax.ts and
// autocomplete/model-mention.ts). A `^provider/id` or `^provider/id:level`
// token, after whitespace and before whitespace or prose punctuation, tags a
// model for a subagent; omp resolves it in the prompt's text and keeps an
// unknown one as text. In the composer an accepted mention is a chip showing
// the model's name, sent as its token.

/** A row of omp's model picker (get_model_picker), as mentions use it. */
export interface PickerRow {
  provider: string
  id: string
  name?: string
  /** a quick role row of an `@` search; not a model to tag */
  role?: string
  /** the steps of the model's thinking slider: `auto`, `off`, then its efforts */
  thinking?: string[]
}

/** A model a mention tags: its selector and the name its chip shows. */
export interface ModelOption {
  selector: string
  name: string
}

/** A chip in the composer's text: the model's name at [start, end), sent as `^selector`. */
export interface ModelChip {
  start: number
  end: number
  selector: string
}

/** A model mention omp registered in a prompt (richText), or one in a mention tag. */
export interface ModelMention {
  name: string
  selector?: string
  agent?: string
}

/** Prose punctuation a token may end with (TOKEN_TRAILING_PUNCTUATION). */
const TRAILING = '.,;:!?)]}"\'`'
const MAX_OPTIONS = 20
const LEVEL_MODELS = 3

const selectorOf = (r: PickerRow) => `${r.provider}/${r.id}`

/** The name a chip shows for a model: its catalog name, or its id (modelMentionDisplayName). */
export function displayName(r: PickerRow): string {
  return (r.name?.trim() || r.id).replaceAll('"', '')
}

/** The efforts a mention can tag the model with: its thinking steps without `auto` and `off`. */
export function efforts(r: PickerRow): string[] {
  return (r.thinking ?? []).filter((l) => l !== 'auto' && l !== 'off')
}

/** The `^` token the caret is in: where its ^ is, how far it runs, and what was typed after the ^. */
export function modelTokenAt(text: string, caret: number): { start: number; end: number; query: string } | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  const m = /(?:^|\s)\^(\S*)$/.exec(text.slice(lineStart, caret))
  if (!m) return null
  let end = caret
  while (end < text.length && !/\s/.test(text[end])) end++
  return { start: caret - m[1].length - 1, end, query: m[1] }
}

/** `opus:hi` → base `opus`, level typed `hi`; null when the query does not end in a level being typed. */
export function splitLevel(query: string): { base: string; typed: string } | null {
  const colon = query.lastIndexOf(':')
  if (colon <= 0) return null
  const typed = query.slice(colon + 1)
  if (!/^[a-z]*$/i.test(typed)) return null
  return { base: query.slice(0, colon), typed: typed.toLowerCase() }
}

/**
 * The models to offer for the text after a ^, in the picker's order. After a
 * `:`, the levels of the three best models for the text before it, listed after
 * the models whose id holds the colon (`qwen3:8b`).
 */
export async function modelOptions(query: string, rows: (query: string) => Promise<PickerRow[]>): Promise<ModelOption[]> {
  const models = async (q: string) => (await rows(q)).filter((r) => !r.role)
  const option = (r: PickerRow): ModelOption => ({ selector: selectorOf(r), name: displayName(r) })
  const split = splitLevel(query)
  if (split) {
    const levels: ModelOption[] = []
    for (const r of (await models(split.base)).slice(0, LEVEL_MODELS)) {
      for (const e of efforts(r)) {
        if (e.startsWith(split.typed)) levels.push({ selector: `${selectorOf(r)}:${e}`, name: `${displayName(r)} · ${e}` })
      }
    }
    if (levels.length) {
      const lowered = query.toLowerCase()
      const literal = (await models(query)).filter((r) => selectorOf(r).toLowerCase().includes(lowered)).map(option)
      const seen = new Set(literal.map((o) => o.selector))
      return [...literal, ...levels.filter((o) => !seen.has(o.selector))].slice(0, MAX_OPTIONS)
    }
  }
  return (await models(query)).slice(0, MAX_OPTIONS).map(option)
}

/**
 * The model a selector tags among picker rows: `provider/id`, or with a level
 * the model has (`:hi` names `high`, `:auto` none), as omp registers them.
 */
export function resolveSelector(selector: string, rows: PickerRow[]): ModelOption | null {
  const exact = rows.find((r) => !r.role && selectorOf(r) === selector)
  if (exact) return { selector, name: displayName(exact) }
  const colon = selector.lastIndexOf(':')
  if (colon <= 0) return null
  const base = selector.slice(0, colon)
  const r = rows.find((r) => !r.role && selectorOf(r) === base)
  if (!r) return null
  const typed = selector.slice(colon + 1).toLowerCase()
  if (typed === 'auto') return { selector: base, name: displayName(r) }
  const all = efforts(r)
  // A level typed in part counts when only one starts that way.
  const meant = all.includes(typed) ? [typed] : all.filter((e) => e.startsWith(typed))
  const level = meant.length === 1 ? meant[0] : undefined
  return level ? { selector: `${base}:${level}`, name: `${displayName(r)} · ${level}` } : null
}

/** The ^ tokens of a text: where each starts, and its text without the ^. */
function tokens(text: string): { start: number; token: string }[] {
  const out: { start: number; token: string }[] = []
  for (const m of text.matchAll(/(^|\s)\^([^\s^]+)(?=\s|$)/g)) out.push({ start: m.index + m[1].length, token: m[2] })
  return out
}

/**
 * Text with the ^ tokens that tag a model as chips, for a draft omp gave back
 * (an edited prompt, a queued one). A token keeps the punctuation after it out
 * of its chip; one naming no model stays text.
 */
export async function draftFrom(
  text: string,
  lookup: (selector: string) => Promise<ModelOption | null>,
): Promise<{ text: string; chips: ModelChip[] }> {
  let out = ''
  let from = 0
  const chips: ModelChip[] = []
  for (const { start, token } of tokens(text)) {
    let found: ModelOption | null = null
    let end = token.length
    for (;;) {
      found = await lookup(token.slice(0, end))
      if (found || end === 0 || !TRAILING.includes(token[end - 1])) break
      end--
    }
    if (!found) continue
    out += text.slice(from, start)
    chips.push({ start: out.length, end: out.length + found.name.length, selector: found.selector })
    out += found.name
    from = start + 1 + end
  }
  return { text: out + text.slice(from), chips }
}

/** Text and caret after accepting option for the token: its chip and a space. */
export function insertChip(
  text: string,
  chips: ModelChip[],
  token: { start: number; end: number },
  option: ModelOption,
): { text: string; chips: ModelChip[]; caret: number } {
  const after = text.slice(token.end)
  const space = /^\s/.test(after) ? '' : ' '
  const delta = option.name.length + space.length - (token.end - token.start)
  const chip = { start: token.start, end: token.start + option.name.length, selector: option.selector }
  const moved = chips.map((c) => (c.start >= token.end ? { ...c, start: c.start + delta, end: c.end + delta } : c))
  return {
    text: text.slice(0, token.start) + option.name + space + after,
    chips: [...moved, chip].sort((a, b) => a.start - b.start),
    caret: chip.end + space.length,
  }
}

/**
 * The chips after the text changed from before to after with the caret at the
 * end of the change: the ones before and after it stay, the ones it touched go.
 */
export function rebase(chips: ModelChip[], before: string, after: string, caret: number): ModelChip[] {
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
export function snapSelection(chips: ModelChip[], start: number, end: number): [number, number] {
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

/**
 * The text sent for a draft: each chip as its token, with a space before it
 * and after it unless prose punctuation ends it, as omp reads tokens.
 */
export function serialize(text: string, chips: ModelChip[]): string {
  let out = ''
  let from = 0
  for (const c of chips) {
    out += text.slice(from, c.start)
    if (out && !/\s$/.test(out)) out += ' '
    out += `^${c.selector}`
    const rest = text.slice(c.end)
    const word = /^\S*/.exec(rest)![0]
    if (word && ![...word].every((ch) => TRAILING.includes(ch))) out += ' '
    from = c.end
  }
  return out + text.slice(from)
}

/** The model mentions omp registered in a message (its richText), in order. */
export function registeredMentions(richText: unknown): ModelMention[] | undefined {
  if (!Array.isArray(richText)) return undefined
  const out: ModelMention[] = []
  for (const s of richText as { type?: unknown; selector?: unknown; name?: unknown; agent?: unknown }[]) {
    if (s?.type === 'model' && typeof s.selector === 'string' && typeof s.name === 'string') {
      out.push({ selector: s.selector, name: s.name, agent: typeof s.agent === 'string' ? s.agent : undefined })
    }
  }
  return out.length ? out : undefined
}

/** omp's MODEL_MENTION_TAG_RE: a mention as the model reads it, `<MDL id="1" agent="m1" name="…"/>` or the older `<model agent=… name=…/>`. */
const TAG = /<(?:MDL|model)(?:\s+id="[1-9]\d*")?\s+agent="(m\d+)"\s+name="([^"]*)"\/>/g
const ENTITIES: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' }

export type MentionPart = { text: string; mention?: undefined } | { text: string; mention: ModelMention }

/**
 * A prompt's text in parts, its model mentions apart: each ^ token omp
 * registered (mentions, in order) and each mention tag.
 */
export function mentionParts(text: string, mentions: ModelMention[] | undefined): MentionPart[] {
  const found: { start: number; end: number; mention: ModelMention }[] = []
  if (mentions?.length) {
    let from = 0
    for (const m of mentions) {
      const token = `^${m.selector}`
      for (let i = text.indexOf(token, from); i >= 0; i = text.indexOf(token, i + 1)) {
        const next = text[i + token.length]
        if ((i === 0 || /\s/.test(text[i - 1])) && (next === undefined || /\s/.test(next) || TRAILING.includes(next))) {
          found.push({ start: i, end: i + token.length, mention: m })
          from = i + token.length
          break
        }
      }
    }
  }
  if (text.includes('<')) {
    for (const t of text.matchAll(TAG)) {
      const name = t[2].replace(/&(?:amp|quot|apos|lt|gt);/g, (e) => ENTITIES[e])
      found.push({ start: t.index, end: t.index + t[0].length, mention: { name, agent: t[1] } })
    }
    found.sort((a, b) => a.start - b.start)
  }
  if (!found.length) return [{ text }]
  const parts: MentionPart[] = []
  let at = 0
  for (const f of found) {
    if (f.start < at) continue
    if (f.start > at) parts.push({ text: text.slice(at, f.start) })
    parts.push({ text: f.mention.name, mention: f.mention })
    at = f.end
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}

/** A prompt's text with its model mentions as their names. */
export function mentionText(text: string, mentions: ModelMention[] | undefined): string {
  if (!mentions?.length && !text.includes('<')) return text
  return mentionParts(text, mentions)
    .map((p) => p.text)
    .join('')
}
