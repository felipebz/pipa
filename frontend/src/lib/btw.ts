// omp's side questions (/btw): a turn about the conversation that never
// enters it. omp keeps them in the session's /btw history as topics, each a
// first question with its follow-ups.

export type BtwStatus = 'running' | 'complete' | 'cancelled' | 'error' | 'interrupted'

/** One question and its answer. */
export interface BtwTurn {
  question: string
  answer: string
  status: BtwStatus
  createdAt: number
  updatedAt: number
  error?: string | null
}

/** A topic: its first turn, then the follow-ups; the latest turn is the last follow-up. */
export interface BtwTopic extends BtwTurn {
  id: string
  followUps?: BtwTurn[]
}

function isTopic(v: unknown): v is BtwTopic {
  const r = v as BtwTopic | null
  return !!r && typeof r.id === 'string' && typeof r.question === 'string' && typeof r.answer === 'string' && typeof r.status === 'string'
}

/** A topic's turns, first to latest. */
export function turnsOf(r: BtwTopic): BtwTurn[] {
  return [r, ...(r.followUps ?? [])]
}

/** A topic's latest turn. */
export function latestTurn(r: BtwTopic): BtwTurn {
  return r.followUps?.at(-1) ?? r
}

/** The topic whose question is running: omp runs one at a time per session. */
export function runningTopic(topics: readonly BtwTopic[]): BtwTopic | undefined {
  return topics.find((r) => latestTurn(r).status === 'running')
}

/** get_btw_history's topics, newest first. */
export function topicsFrom(v: unknown): BtwTopic[] {
  return Array.isArray(v) ? v.filter(isTopic) : []
}

/** Puts a topic in the list, over its older copy: newest first. */
export function withTopic(topics: readonly BtwTopic[], topic: BtwTopic): BtwTopic[] {
  return [topic, ...topics.filter((r) => r.id !== topic.id)].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

/**
 * The topics after a btw frame, or null for any other frame. btw_record
 * carries the whole topic at each change of its question (the last one
 * wins); btw_delta adds text to the running answer.
 */
export function btwFrame(topics: readonly BtwTopic[], frame: { type?: string; record?: unknown; recordId?: string; delta?: string }): BtwTopic[] | null {
  if (frame.type === 'btw_record') return isTopic(frame.record) ? withTopic(topics, frame.record) : [...topics]
  if (frame.type !== 'btw_delta') return null
  return topics.map((r) => {
    if (r.id !== frame.recordId) return r
    const last = latestTurn(r)
    if (last.status !== 'running') return r
    const answer = last.answer + (frame.delta ?? '')
    return r.followUps?.length ? { ...r, followUps: [...r.followUps.slice(0, -1), { ...last, answer }] } : { ...r, answer }
  })
}

const OPEN = '<inject>'
const CLOSE = '</inject>'

/**
 * An answer around its <inject> block, the prompt it drafted for the main
 * conversation, as omp reads it: the last closed block, else one still being
 * written. null without one.
 */
export function injectParts(answer: string): { before: string; inject: string; after: string; closed: boolean } | null {
  const end = answer.lastIndexOf(CLOSE)
  const start = end === -1 ? -1 : answer.lastIndexOf(OPEN, end - OPEN.length)
  if (start !== -1) {
    const close = answer.indexOf(CLOSE, start + OPEN.length)
    return { before: answer.slice(0, start), inject: answer.slice(start + OPEN.length, close), after: answer.slice(close + CLOSE.length), closed: true }
  }
  const open = answer.lastIndexOf(OPEN)
  if (open === -1) return null
  return { before: answer.slice(0, open), inject: answer.slice(open + OPEN.length), after: '', closed: false }
}

/** The prompt a finished turn drafted for the main conversation, as omp sends it. */
export function injectOf(turn: BtwTurn): string | undefined {
  if (turn.status !== 'complete') return undefined
  const p = injectParts(turn.answer)
  return (p?.closed && p.inject.trim()) || undefined
}
