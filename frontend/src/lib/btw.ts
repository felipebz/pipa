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
const EMPTY = /<inject\s*\/>/g
const TAGS = /<inject\s*\/>|<\/?inject>/g
/** A tag cut at the end of an answer still being written. */
const CUT_TAG = /<(?:\/?(?:i(?:n(?:j(?:e(?:ct?)?)?)?)?)?|inject\s*\/?)$/

/** An answer around the instruction it drafted for the main conversation. */
export interface InjectParts {
  before: string
  /** the instruction, or '' without one */
  text: string
  after: string
  /** its block is closed: until then the model is still writing it */
  closed: boolean
}

/**
 * Splits a turn's answer at its last closed inject block, as omp does, else at
 * one still being written. An empty block (<inject/> or <inject></inject>)
 * stands for the turn's own question. No tag is left in the text around it.
 */
export function injectParts(turn: BtwTurn): InjectParts {
  const answer = turn.status === 'complete' ? turn.answer : turn.answer.replace(CUT_TAG, '')
  const parts = (start: number, from: number, to: number, end: number, closed: boolean): InjectParts => ({
    before: answer.slice(0, start).replace(TAGS, ''),
    text: answer.slice(from, to).trim() || (closed ? turn.question.trim() : ''),
    after: answer.slice(end).replace(TAGS, ''),
    closed,
  })
  const lastClose = answer.lastIndexOf(CLOSE)
  const open = lastClose < OPEN.length ? -1 : answer.lastIndexOf(OPEN, lastClose - OPEN.length)
  const empty = [...answer.matchAll(EMPTY)].at(-1)
  if (empty && empty.index > open) {
    const end = empty.index + empty[0].length
    return parts(empty.index, end, end, end, true)
  }
  if (open !== -1) {
    const close = answer.indexOf(CLOSE, open)
    return parts(open, open + OPEN.length, close, close + CLOSE.length, true)
  }
  const writing = answer.lastIndexOf(OPEN)
  if (writing !== -1) return parts(writing, writing + OPEN.length, answer.length, answer.length, false)
  return { before: answer.replace(TAGS, ''), text: '', after: '', closed: false }
}

/** The instruction a finished turn drafted for the main conversation, as omp sends it. */
export function injectOf(turn: BtwTurn): string | undefined {
  if (turn.status !== 'complete') return undefined
  const { text, closed } = injectParts(turn)
  return (closed && text) || undefined
}
