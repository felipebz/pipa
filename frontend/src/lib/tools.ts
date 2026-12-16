import { contentText, truncate } from './format'
import { highlight, highlightLines } from './markdown'
import type { ToolRun } from './transcript'
import { has, t, tn } from './i18n.svelte'

export function toolLabel(name: string): string {
  const key = `tool.${name}`
  return has(key) ? t(key) : name
}

export function parseArgs(run: ToolRun | undefined, block?: any): any {
  if (run?.args && typeof run.args === 'object') return run.args
  if (block?.arguments && Object.keys(block.arguments).length) return block.arguments
  if (block?.partialJson) {
    try {
      return JSON.parse(block.partialJson)
    } catch {
      return { _partial: block.partialJson }
    }
  }
  return {}
}

/** The one-line summary shown in a tool card header. */
export function toolSummary(name: string, args: any, status?: string): string {
  if (!args) return ''
  switch (name) {
    case 'bash':
      return args.command ?? ''
    case 'read':
    case 'write':
      return args.path ?? ''
    case 'edit': {
      const m = /@@:open\s+(\S+)/.exec(args.input ?? '')
      return m?.[1] ?? args.path ?? ''
    }
    case 'grep':
      return args.pattern && args.path ? t('tool.in', { pattern: args.pattern, path: args.path }) : (args.pattern ?? args.path ?? '')
    case 'glob':
    case 'find':
      return args.pattern ?? args.query ?? ''
    case 'task': {
      const n = Array.isArray(args.tasks) ? args.tasks.length : 0
      return n ? tn('tool.agents', n) : ''
    }
    case 'web_search':
      return args.query ?? ''
    case 'ask':
      return status === 'running' || status === 'pending' ? t('tool.askWaiting') : t('tool.askAnswered')
  }
  const first = Object.values(args).find((v) => typeof v === 'string') as string | undefined
  return first ? truncate(first.replace(/\s+/g, ' '), 120) : ''
}

export function resultText(r: any): string {
  if (!r) return ''
  if (typeof r === 'string') return r
  return contentText(r.content)
}

export interface DiffLine {
  kind: ' ' | '+' | '-' | '@'
  num: string
  text: string
}

/** Parses omp's edit diff (` N|text`, `-N|text`, `+N|text`). */
export function parseDiff(diff: string): DiffLine[] {
  return diff.split('\n').map((line) => {
    const kind = (line[0] === '+' || line[0] === '-' ? line[0] : ' ') as DiffLine['kind']
    const rest = line.slice(1)
    const bar = rest.indexOf('|')
    if (bar >= 0 && /^\s*\d*$/.test(rest.slice(0, bar))) {
      return { kind, num: rest.slice(0, bar).trim(), text: rest.slice(bar + 1) }
    }
    if (line.startsWith('@@')) return { kind: '@', num: '', text: line }
    return { kind, num: '', text: rest }
  })
}

/**
 * The highlighted HTML of each diff line. Removed lines are highlighted as
 * part of the old text and the others as part of the new one, so a string or
 * comment that an edit opens or closes colors the right lines.
 */
export function highlightDiff(lines: DiffLine[], lang?: string): string[] {
  const side = (keep: (kind: DiffLine['kind']) => boolean) => {
    const at: number[] = []
    lines.forEach((l, i) => keep(l.kind) && at.push(i))
    const html = at.length ? highlightLines(at.map((i) => lines[i].text).join('\n'), lang) : []
    return new Map(at.map((i, j) => [i, html[j]]))
  }
  const before = side((k) => k === '-' || k === ' ')
  const after = side((k) => k === '+' || k === ' ')
  return lines.map((l, i) => (l.kind === '@' ? highlight(l.text) : ((l.kind === '-' ? before : after).get(i) ?? '')))
}

export interface NumberedLine {
  num: string
  text: string
}

/**
 * Parses a read result: a `[path#hash]` line and then `N:text` lines. Lines
 * without a number (omp's notes) keep an empty one. Null when most lines are
 * not numbered, so other output stays plain.
 */
export function parseNumbered(text: string): { header: string; lines: NumberedLine[] } | null {
  const all = text.split('\n')
  const header = /^\[[^\]\n]+\]$/.test(all[0] ?? '') ? all.shift()! : ''
  if (all.at(-1) === '') all.pop()
  let numbered = 0
  const lines = all.map((l) => {
    const m = /^(\d+):(.*)$/.exec(l)
    if (!m) return { num: '', text: l }
    numbered++
    return { num: m[1], text: m[2] }
  })
  return numbered > 0 && numbered * 2 >= lines.length ? { header, lines } : null
}

export function diffStats(lines: DiffLine[]): { add: number; del: number } {
  let add = 0
  let del = 0
  for (const l of lines) {
    if (l.kind === '+') add++
    else if (l.kind === '-') del++
  }
  return { add, del }
}
