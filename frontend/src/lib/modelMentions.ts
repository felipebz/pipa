// ^ model mentions, by omp's rules (session/model-mention-syntax.ts and
// autocomplete/model-mention.ts). A `^provider/id` or `^provider/id:level`
// token, after whitespace and before whitespace or prose punctuation, tags a
// model for a subagent; omp resolves it in the prompt's text and keeps an
// unknown one as text. In the composer an accepted mention is a chip
// (lib/chips.ts) showing the model's name, sent as its token. A sent prompt's
// mentions, by address too, are read here and shown by lib/promptMentions.ts.
import { isAddress } from './addresses'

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

/** A mention omp registered in a prompt (richText), or a model's in a mention tag. */
export interface Mention {
  /** the model's name, or omp's label for the address: a conversation's title cut short, or the start of its id */
  name: string
  /** the address (lib/addresses.ts); none for a model */
  url?: string
  selector?: string
  agent?: string
}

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

/** The mentions omp registered in a message (its richText), in order. */
export function registeredMentions(richText: unknown): Mention[] | undefined {
  if (!Array.isArray(richText)) return undefined
  const out: Mention[] = []
  for (const s of richText as Record<string, unknown>[]) {
    if (s?.type === 'model' && typeof s.selector === 'string' && typeof s.name === 'string') {
      out.push({ selector: s.selector, name: s.name, agent: typeof s.agent === 'string' ? s.agent : undefined })
    } else if (s?.type === 'mention' && typeof s.url === 'string' && isAddress(s.url) && typeof s.label === 'string') {
      out.push({ url: s.url, name: s.label })
    }
  }
  return out.length ? out : undefined
}
