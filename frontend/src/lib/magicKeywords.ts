// omp's magic keywords: a standalone lowercase word in a prompt that makes omp
// add a hidden notice for that turn (a custom message `<id>-notice`, display
// false, ahead of the prompt). The table follows omp's
// modes/magic-keywords.ts; the rule, session/magic-keywords.ts and
// modes/view-model/prompt/markdown-prose.ts.

import type { Key } from './locales/en'

export interface MagicKeyword {
  /** omp's id: `magicKeywords.<id>` in its config, `<id>-notice` for the notice */
  id: string
  /** the word that turns it on */
  word: string
  /** what it does, in one line */
  hint: Key
}

export const MAGIC_KEYWORDS: readonly MagicKeyword[] = [
  { id: 'ultrathink', word: 'ultrathink', hint: 'magic.ultrathink' },
  { id: 'chillax', word: 'chillax', hint: 'magic.chillax' },
  { id: 'orchestrate', word: 'orchestrate', hint: 'magic.orchestrate' },
  { id: 'workflow', word: 'workflowz', hint: 'magic.workflow' },
  { id: 'jevify', word: 'jevify', hint: 'magic.jevify' },
]

/** The keyword whose notice a custom message of this type is. */
export function noticeKeyword(customType: string | undefined): MagicKeyword | undefined {
  return customType?.endsWith('-notice') ? MAGIC_KEYWORDS.find((k) => `${k.id}-notice` === customType) : undefined
}

// Letters, digits, _, ., /, \ and - before it, or ::, bind the word into an
// identifier or a path; after it, the same (a dot only before a file
// extension) or a call's (. Sentence punctuation and quotes may touch it.
const LEFT = String.raw`(?<![\p{L}\p{N}_./\\-])(?<!::)`
const RIGHT = String.raw`(?![\p{L}\p{N}_/\\-])(?!\.[\p{L}\p{N}_-])(?!\()`
const matchers = new Map<string, RegExp>()

function matcher(word: string): RegExp {
  let re = matchers.get(word)
  if (!re) {
    re = new RegExp(`${LEFT}${word}${RIGHT}`, 'gu')
    matchers.set(word, re)
  }
  return re
}

export interface KeywordRange {
  from: number
  to: number
  keyword: MagicKeyword
}

/** Where the keywords stand as prose in text, in text order: never in code, `code` or an HTML/XML tag. */
export function keywordRanges(text: string, keywords: readonly MagicKeyword[] = MAGIC_KEYWORDS): KeywordRange[] {
  const out: KeywordRange[] = []
  let prose: string | undefined
  for (const keyword of keywords) {
    if (!text.includes(keyword.word)) continue
    prose ??= maskNonProse(text)
    for (const m of prose.matchAll(matcher(keyword.word))) out.push({ from: m.index, to: m.index + m[0].length, keyword })
  }
  return out.sort((a, b) => a.from - b.from)
}

/** text in parts, the keywords' apart. */
export function keywordParts(text: string, keywords: readonly MagicKeyword[] = MAGIC_KEYWORDS): { text: string; keyword?: MagicKeyword }[] {
  const ranges = keywordRanges(text, keywords)
  if (!ranges.length) return [{ text }]
  const parts: { text: string; keyword?: MagicKeyword }[] = []
  let at = 0
  for (const r of ranges) {
    if (r.from > at) parts.push({ text: text.slice(at, r.from) })
    parts.push({ text: text.slice(r.from, r.to), keyword: r.keyword })
    at = r.to
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}

const FENCE = /^( {0,3})([`~]{3,})/
const TAG_NAME = /[A-Za-z][A-Za-z0-9-]*/y

function openingFence(line: string): { char: string; len: number } | undefined {
  const open = FENCE.exec(line)
  if (!open) return undefined
  const char = open[2][0]
  if (char === '`' && line.slice(open[1].length + open[2].length).includes('`')) return undefined
  return { char, len: open[2].length }
}

function closesFence(line: string, char: string, len: number): boolean {
  const close = FENCE.exec(line)
  return close !== null && close[2].startsWith(char) && close[2].length >= len && line.slice(close[1].length + close[2].length).trim() === ''
}

function backtickRunEnd(text: string, i: number): number {
  while (i < text.length && text[i] === '`') i++
  return i
}

/** Just past the run of backticks as long as the one that opened, or -1: an unmatched run is text. */
function backtickClose(text: string, from: number, len: number, masked: Uint8Array): number {
  for (let k = from; k < text.length; ) {
    if (masked[k]) k++
    else if (text[k] === '`') {
      const e = backtickRunEnd(text, k)
      if (e - k === len) return e
      k = e
    } else k++
  }
  return -1
}

/** The `>` closing a tag whose attributes start at j, quotes honored; -1 when malformed. */
function tagEnd(text: string, j: number): number {
  let quote = ''
  for (let k = j; k < text.length; k++) {
    const ch = text[k]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '>') return k
    else if (ch === '<') return -1
  }
  return -1
}

/** Just past the `</name>` balancing an opening tag, nested ones counted; -1 when never closed. */
function matchingClose(text: string, start: number, name: string, masked: Uint8Array): number {
  const lname = name.toLowerCase()
  let depth = 1
  for (let k = start; k < text.length; ) {
    if (masked[k] || text[k] !== '<') {
      k++
      continue
    }
    let m = k + 1
    const closing = text[m] === '/'
    if (closing) m++
    TAG_NAME.lastIndex = m
    const nm = TAG_NAME.exec(text)
    const gt = nm ? tagEnd(text, TAG_NAME.lastIndex) : -1
    if (gt < 0) {
      k++
      continue
    }
    if (nm![0].toLowerCase() === lname) {
      if (closing) {
        if (--depth === 0) return gt + 1
      } else if (text[gt - 1] !== '/') depth++
    }
    k = gt + 1
  }
  return -1
}

/** Masks the comment or tag at `<` (an opening tag with all it encloses); just past it, or i when it is no tag. */
function maskTag(text: string, i: number, masked: Uint8Array): number {
  if (text.startsWith('<!--', i)) {
    const end = text.indexOf('-->', i + 4)
    const stop = end < 0 ? text.length : end + 3
    masked.fill(1, i, stop)
    return stop
  }
  let j = i + 1
  const closing = text[j] === '/'
  if (closing) j++
  TAG_NAME.lastIndex = j
  const nm = TAG_NAME.exec(text)
  if (!nm) return i
  const gt = tagEnd(text, TAG_NAME.lastIndex)
  if (gt < 0) return i
  masked.fill(1, i, gt + 1)
  if (closing || text[gt - 1] === '/') return gt + 1
  const close = matchingClose(text, gt + 1, nm[0], masked)
  if (close < 0) return gt + 1
  masked.fill(1, gt + 1, close)
  return close
}

/** text with fenced code, `code` and HTML/XML blanked to spaces, newlines kept: the same length, so indices match. */
export function maskNonProse(text: string): string {
  if (!text.includes('`') && !text.includes('<') && !text.includes('~~~')) return text
  const n = text.length
  const masked = new Uint8Array(n)
  let fence: { char: string; len: number } | undefined
  for (let start = 0; start <= n; ) {
    let nl = text.indexOf('\n', start)
    if (nl < 0) nl = n
    const line = text.slice(start, nl)
    if (fence) {
      masked.fill(1, start, nl)
      if (closesFence(line, fence.char, fence.len)) fence = undefined
    } else if ((fence = openingFence(line))) masked.fill(1, start, nl)
    start = nl + 1
  }
  for (let i = 0; i < n; ) {
    if (masked[i]) i++
    else if (text[i] === '`') {
      const run = backtickRunEnd(text, i)
      const close = backtickClose(text, run, run - i, masked)
      if (close >= 0) {
        masked.fill(1, i, close)
        i = close
      } else i = run
    } else if (text[i] === '<') {
      const end = maskTag(text, i, masked)
      i = end > i ? end : i + 1
    } else i++
  }
  let out = ''
  for (let p = 0; p < n; p++) out += masked[p] && text[p] !== '\n' ? ' ' : text[p]
  return out
}
