import { contentText, truncate } from './format'
import { goalLine } from './context'
import { basename } from './paths'
import { BATCH, changeCards, changesOmitted } from './fileChanges'
import { phasesFrom, progress } from './todos'
import { highlight, highlightLines } from './markdown'
import { SUGGEST, suggestionOf } from './suggestions'
import { NOTIFY } from './notices'
import { callWhen, SCHEDULE } from './schedule'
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
    const args = parsePartialJson(block.partialJson)
    return args && typeof args === 'object' ? args : {}
  }
  return {}
}

/**
 * Parses JSON the model is still writing: closes the strings, objects and
 * arrays it left open and drops an object member whose value has not begun
 * (or a number or literal cut short). Undefined when even that fails.
 */
export function parsePartialJson(text: string): unknown {
  // Each open container, where its last member began, and for an object
  // whether that member is at its key, just past it, or at its value.
  const stack: { close: '}' | ']'; member: number; at: 'key' | 'colon' | 'value' }[] = []
  let str: 'key' | 'value' | null = null
  let escape = -1
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const top = stack.at(-1)
    if (str) {
      if (c === '\\') {
        if (i + 1 >= text.length || (text[i + 1] === 'u' && i + 5 >= text.length)) escape = i
        i++
      } else if (c === '"') {
        if (str === 'key' && top) top.at = 'colon'
        str = null
      }
      continue
    }
    if (c === '"') str = top?.close === '}' && top.at === 'key' ? 'key' : 'value'
    else if (c === '{' || c === '[') stack.push({ close: c === '{' ? '}' : ']', member: i + 1, at: 'key' })
    else if (c === '}' || c === ']') stack.pop()
    else if (c === ',' && top) {
      top.member = i
      top.at = 'key'
    } else if (c === ':' && top) top.at = 'value'
  }

  const closers = stack.map((f) => f.close).reverse().join('')
  const top = stack.at(-1)
  const member = top?.close === '}' ? text.slice(0, top.member) + closers : undefined
  let body = text
  if (str === 'value') body = text.slice(0, escape >= 0 ? escape : text.length) + '"'
  const pending = str === 'key' || top?.at === 'colon' || (!str && top?.at === 'value' && /:\s*$/.test(text))
  for (const candidate of [pending ? member : body.replace(/,\s*$/, '') + closers, member]) {
    if (candidate === undefined) continue
    try {
      return JSON.parse(candidate)
    } catch {
      // try the next one
    }
  }
  return undefined
}

/** The lines that name a file in an edit's input, one form each. */
const FILE_HEADERS = [/^@@:open[ \t]+(\S+)/, /^\[([^\]]+?)#[0-9A-Fa-f]{4}\][ \t]*$/, /^\*\*\* (?:Update|Add|Delete) File:(.+)$/]

/**
 * The files an edit call names, in the order it names them, from whichever
 * form omp's edit mode takes: a path argument, `@@:open <path>`, a hashline
 * header `[<path>#<tag>]` or an apply_patch `*** Update File: <path>`.
 */
export function editPaths(args: any): string[] {
  const out: string[] = []
  const add = (p: string | undefined) => {
    const path = p?.trim()
    if (path && !out.includes(path)) out.push(path)
  }
  if (typeof args?.path === 'string') add(args.path)
  const input = typeof args?.input === 'string' ? args.input : ''
  for (const line of input.split(/[\r\n]/)) for (const header of FILE_HEADERS) add(header.exec(line)?.[1])
  return out
}

/** How a question to the user ended, by what omp's ask tool returned. */
export type AskOutcome = 'waiting' | 'answered' | 'timedOut' | 'timedOutSent' | 'canceled' | 'interrupted' | 'byMessage' | 'byMessagePartly' | 'failed'

export function askOutcome(run: Pick<ToolRun, 'status' | 'result'>): AskOutcome {
  if (run.status === 'running' || run.status === 'pending') return 'waiting'
  // The reply was stopped, or omp ended, with the question on screen.
  if (!run.result) return 'interrupted'
  const text = resultText(run.result)
  const details = run.result.details
  if (run.status === 'error') {
    if (text.startsWith('Ask interrupted by message. Answers')) return 'byMessagePartly'
    if (text.startsWith('Ask interrupted by message')) return 'byMessage'
    if (text.startsWith('Ask tool was cancelled by the user')) return 'canceled'
    return text.startsWith('Ask input was cancelled') || /\baborted\b/i.test(text) ? 'interrupted' : 'failed'
  }
  // omp sends what the form held when the time is up, unless a required answer is missing.
  if (details?.timedOut) return details.answers?.length === 0 ? 'timedOut' : 'timedOutSent'
  // A form omp could not show comes back as a result, not as an error.
  return details?.answers?.length === 0 && text.startsWith('Error:') ? 'failed' : 'answered'
}

/** The one-line summary shown in a tool card header. run: the call, for what its card says of how it went. */
export function toolSummary(name: string, args: any, run?: Pick<ToolRun, 'status' | 'result'>): string {
  if (!args) return ''
  switch (name) {
    case 'bash':
      return args.command ?? ''
    case 'read':
    case 'write':
      return args.path ?? ''
    case 'edit':
      return editPaths(args)[0] ?? ''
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
    case SUGGEST:
      return args.title ?? ''
    case NOTIFY:
      return typeof args.message === 'string' ? args.message.trim() : ''
    case SCHEDULE:
      return [callWhen(args, run?.status === 'done' ? run.result?.details?.next : undefined), typeof args.prompt === 'string' && args.prompt.trim().replace(/\s+/g, ' ')].filter(Boolean).join(' · ')
    case 'eval': {
      if (typeof args.title === 'string' && args.title) return args.title
      const first = typeof args.code === 'string' ? args.code.split('\n').find((l: string) => l.trim()) : undefined
      return first ? truncate(first.trim(), 120) : (args.language ?? '')
    }
    case 'ask':
      return run ? t(`tool.ask.${askOutcome(run)}`) : ''
    case 'goal':
      if (typeof args.objective === 'string') return truncate(goalLine(args.objective).replace(/\s+/g, ' '), 120)
      break
  }
  const first = Object.values(args).find((v) => typeof v === 'string') as string | undefined
  return first ? truncate(first.replace(/\s+/g, ' '), 120) : ''
}

/** A command that spans lines (a heredoc, a loop) on one: its first, and a mark that there is more. */
const firstLine = (s: string) => (s.includes('\n') ? `${s.slice(0, s.indexOf('\n')).trimEnd()} …` : s)

/** What a tool card's header shows beside its name; steps: a command's, when it was split. */
export function cardSummary(name: string, args: any, run?: Pick<ToolRun, 'status' | 'result' | 'partial'>, steps?: ShellStep[] | null): string {
  if (name === 'todo') {
    const phases = (run?.result?.details ?? run?.partial?.details)?.phases
    if (Array.isArray(phases)) {
      const { done, total } = progress(phasesFrom(phases))
      return t('todo.updated', { done, total })
    }
  }
  if (name === 'edit') {
    const files = editPaths(args)
    if (typeof args?.rename === 'string' && files.length === 1) return `${files[0]} → ${args.rename}`
    return files.length > 1 ? `${files[0]} +${files.length - 1}` : (files[0] ?? '')
  }
  if (name === 'bash') return steps && steps.length > 1 ? `${firstLine(steps[0].text)} ${tn('tool.moreCommands', steps.length - 1)}` : firstLine(args?.command ?? '')
  return toolSummary(name, args, run ?? { status: 'pending', result: undefined })
}

/** The media files an eval made, as omp lists them while it runs and at its end: whole paths, without the images its result has. */
export function mediaPaths(run: ToolRun | undefined): string[] {
  const paths = run?.name === 'eval' && (run.result ?? run.partial)?.details?.mediaPaths
  return Array.isArray(paths) ? paths : []
}

/**
 * A tool card's text while it is closed, which search looks in: its header, a command whole, the names of the files an eval made.
 * The cards of the files a command changed are with it; cwd: the conversation's folder, which their paths are shown from.
 */
export function cardText(run: ToolRun | undefined, block?: any, cwd?: string): string {
  const name = run?.name ?? block?.name ?? 'tool'
  const args = parseArgs(run, block)
  if (name === BATCH) return `${tn('tool.changed', args.changes.length)} ${changesText(args.changes)}`
  const suggestion = suggestionOf(run, block)
  if (suggestion) return `${toolLabel(name)} ${suggestion.title} ${suggestion.prompt}`
  const omitted = changesOmitted(run)
  return [
    toolLabel(name),
    name === 'bash' ? (args.command ?? '') : cardSummary(name, args, run),
    ...mediaPaths(run).map(basename),
    ...changeCards(run, cwd).map((c) => cardText(c)),
    ...(omitted ? [tn('tool.changesOmitted', omitted)] : []),
  ].join(' ')
}

/** The text of the cards of the files a command changed. */
export function changesText(changes: ToolRun[]): string {
  return changes.map((c) => cardText(c)).join(' ')
}

/** The lines the files a command changed gained and lost, a new file's all added; null without any, or when omp gives no diff of some. */
export function changeStats(changes: ToolRun[]): { add: number; del: number } | null {
  if (changes.some((c) => c.result?.details?.diffOmitted)) return null
  const sum = { add: 0, del: 0 }
  for (const { args, result } of changes) {
    const { add, del } = result?.details?.diff ? diffStats(parseDiff(result.details.diff)) : { add: 0, del: 0 }
    sum.add += add + (args?.content ? args.content.replace(/\n$/, '').split('\n').length : 0)
    sum.del += del
  }
  return sum.add || sum.del ? sum : null
}

/** The arguments each tool's header summary shows. */
const SUMMARY_KEYS: Record<string, string[]> = {
  bash: ['command'],
  read: ['path'],
  write: ['path'],
  edit: ['input', 'path', 'rename'],
  grep: ['pattern', 'path'],
  glob: ['pattern', 'query'],
  find: ['pattern', 'query'],
  web_search: ['query'],
  eval: ['title', 'code', 'language'],
  // its header shows the plan's progress, from the result
  todo: [],
}

export interface ToolArg {
  key: string
  /** '' for a flag that is on; a list for a list of strings */
  value: string | string[]
}

/**
 * The arguments worth showing below a tool card's header: not what the
 * header shows already, nor what is unset (null, false, empty).
 */
export function toolArgs(name: string, args: Record<string, unknown>): ToolArg[] {
  let skip = SUMMARY_KEYS[name]
  if (!skip) {
    const first = Object.entries(args).find(([, v]) => typeof v === 'string')
    skip = first ? [first[0]] : []
  }
  const out: ToolArg[] = []
  for (const [key, v] of Object.entries(args)) {
    if (skip.includes(key) || v == null || v === false || v === '' || (Array.isArray(v) && !v.length)) continue
    if (v === true) out.push({ key, value: '' })
    else if (typeof v === 'string' || typeof v === 'number') out.push({ key, value: String(v) })
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out.push({ key, value: v })
    else out.push({ key, value: JSON.stringify(v, null, 2) })
  }
  return out
}

/** A path without the line selector read takes (`a.cs:10-20,40`, `a.cs:raw`, `a.cs:raw:10-20`). */
export function withoutSelector(path: string): string {
  return path.replace(/:(?:raw(?::[-+\d,]+)?|[-+\d,]+(?::raw)?)$/, '')
}

/**
 * The web page an address names, without the line selector read takes; undefined
 * when it is not one. A number right after the host is its port, not a line.
 * omp takes `https:/host` for `https://host`, and so does this.
 */
export function webPage(address: string): string | undefined {
  const m = /^(https?):\/\/?((?:\[[^\]]*\]|[^/?#:[])+(?::\d+(?![-+,\d]))?)(.*)$/is.exec(address)
  return m ? `${m[1].toLowerCase()}://${m[2]}${withoutSelector(m[3])}` : undefined
}

/** The first line a read's selector starts at (`a.cs:50-60` reads from 50); undefined without one or for the last lines (`:-60`). */
export function selectorLine(path: string): number | undefined {
  const m = /:(\d+)(?!\d)[-+,\d]*(?::raw)?$/.exec(path)
  return m ? Number(m[1]) : undefined
}

/**
 * The line in the new file a diff line stands for: its own number for a
 * kept or added line; a removed line is where the next kept or added line
 * now is. Undefined where the diff gives no numbers.
 */
export function newLineAt(lines: DiffLine[], i: number): number | undefined {
  for (let j = i; j < lines.length; j++) {
    const l = lines[j]
    if (l.kind === '@') break
    if (l.kind !== '-' && l.num) return Number(l.num)
  }
  // removed at the end: just after the last line before them
  for (let j = i - 1; j >= 0; j--) {
    const l = lines[j]
    if (l.kind === '@') break
    if (l.kind !== '-' && l.num) return Number(l.num) + 1
  }
  return lines[i]?.kind === '-' && lines[i].num ? Number(lines[i].num) : undefined
}

/** Where an edit's diff first changes the file, in the new file. */
export function firstChange(lines: DiffLine[] | null): number | undefined {
  const i = lines?.findIndex((l) => l.kind === '+' || l.kind === '-') ?? -1
  return i >= 0 ? newLineAt(lines!, i) : undefined
}

export function resultText(r: any): string {
  if (!r) return ''
  if (typeof r === 'string') return r
  return contentText(r.content)
}

export interface EvalCell {
  code: string
  language: string
  title?: string
  output: string
  failed: boolean
  running: boolean
  ms?: number
}

/** A cell in the details of an eval result. */
interface EvalResultCell {
  code?: string
  language?: string
  title?: string
  output?: string
  /** running, complete, error */
  status?: string
  exitCode?: number
  durationMs?: number
}

/**
 * The cells an eval call ran: from its details, with each cell's output,
 * status and duration, or from its arguments while omp has not reported yet.
 */
export function evalCells(
  args: { code?: unknown; language?: unknown; title?: unknown },
  details: { cells?: EvalResultCell[] } | undefined,
  output: string,
): EvalCell[] {
  const cells = details?.cells
  if (Array.isArray(cells) && cells.length) {
    return cells.map((c) => ({
      code: c.code ?? '',
      language: c.language ?? '',
      title: c.title || undefined,
      output: c.output ?? '',
      failed: c.status === 'error' || (typeof c.exitCode === 'number' && c.exitCode !== 0),
      running: c.status === 'running',
      ms: c.durationMs,
    }))
  }
  return [
    {
      code: typeof args.code === 'string' ? args.code : '',
      language: typeof args.language === 'string' ? args.language : '',
      title: typeof args.title === 'string' && args.title ? args.title : undefined,
      output,
      failed: false,
      running: false,
    },
  ]
}

interface FindDetailsHit {
  rel?: string
  contentScore?: number
  ranges?: { start?: number; end?: number; p?: number; snippet?: string }[]
  linesSeen?: number
  truncated?: boolean
}

/** The details of a find result, as omp records them. */
export interface FindDetails {
  hits?: FindDetailsHit[]
  lexicalFallback?: { rel?: string; line?: number; snippet?: string }[]
  /** complete, partial, unavailable */
  coverage?: string
  timeout?: { verified?: number; passages?: number }
  scopePath?: string
  cwd?: string
  stats?: {
    listed?: number
    judged?: number
    filesRead?: number
    filesVerified?: number
    windowsJudged?: number
    requests?: number
    failed?: number
    expired?: number
    inputTokens?: number
    outputTokens?: number
    cost?: number
    apiMs?: number
  }
  elapsedMs?: number
}

/** A path to show: the folder inside the one searched, and the file's name. */
export interface FindPath {
  /** as omp gives it: relative to cwd, or absolute outside it */
  path: string
  /** ends in a slash; empty for a file right in the searched folder */
  dir: string
  file: string
}

export interface FindHit extends FindPath {
  score: number
  ranges: { start?: number; lines: string; snippet: string }[]
  /** lines omp judged */
  seen: number
  /** omp judged only part of the file */
  partial: boolean
}

export interface FindResult {
  cwd?: string
  scope?: string
  hits: FindHit[]
  literal: (FindPath & { line: number; snippet: string })[]
  /** why the search may have missed files: a timeout, failed requests, files left unverified */
  incomplete?: { kind: 'timeout'; verified: number; passages: number } | { kind: 'requests' } | { kind: 'unverified'; verified: number; listed: number }
  listed: number
  read: number
  requests: number
  tokens: number
  cost: number
  apiMs?: number
}

/**
 * A find result to show as a list of files. Undefined when omp found
 * nothing to judge (no eligible files, the judge unavailable, a timeout
 * before any passage): its text tells why, and is shown as it is.
 */
export function findResult(d: FindDetails | undefined): FindResult | undefined {
  const s = d?.stats
  if (!d || !s || !Array.isArray(d.hits) || !s.listed || d.coverage === 'unavailable' || d.timeout?.verified === 0) return undefined
  const scope = d.scopePath || undefined
  const place = (path: string): FindPath => {
    const shown = scope && path.startsWith(scope) && path.length > scope.length ? path.slice(scope.length) : path
    const cut = shown.lastIndexOf('/') + 1
    return { path, dir: shown.slice(0, cut), file: shown.slice(cut) }
  }
  const hits = d.hits.map((h) => ({
    ...place(h.rel ?? ''),
    score: h.contentScore ?? 0,
    ranges: (h.ranges ?? []).map((r) => ({ start: r.start, lines: r.start === r.end ? `${r.start}` : `${r.start}-${r.end}`, snippet: r.snippet ?? '' })),
    seen: h.linesSeen ?? 0,
    partial: !!h.truncated,
  }))
  let incomplete: FindResult['incomplete']
  if (d.timeout?.verified) incomplete = { kind: 'timeout', verified: d.timeout.verified, passages: d.timeout.passages ?? 0 }
  else if (d.coverage === 'partial') incomplete = { kind: 'requests' }
  else if (!hits.length && (s.filesVerified ?? 0) < s.listed) incomplete = { kind: 'unverified', verified: s.filesVerified ?? 0, listed: s.listed }
  return {
    cwd: d.cwd,
    scope,
    hits,
    literal: (d.lexicalFallback ?? []).map((l) => ({ ...place(l.rel ?? ''), line: l.line ?? 0, snippet: l.snippet ?? '' })),
    incomplete,
    listed: s.listed,
    read: s.filesRead ?? 0,
    requests: s.requests ?? 0,
    tokens: (s.inputTokens ?? 0) + (s.outputTokens ?? 0),
    cost: s.cost ?? 0,
    apiMs: s.apiMs,
  }
}

export interface ListedLine {
  num: string
  text: string
  /** a matching line; the others are context */
  match: boolean
}

export interface ListedFile extends FindPath {
  /** null where omp left lines out */
  lines: (ListedLine | null)[]
}

export interface PathListing {
  /** the files under each top folder omp named, relative to it */
  groups: { root: string; files: ListedFile[] }[]
  /** what omp says after the files: truncation, paging, limits */
  notes: string[]
}

/**
 * The files a grep or glob listed, read from its text: headings name folders
 * (`# D:/src/`, `## sub/`) and files (`### a.cs`), a file's matching lines
 * follow (`*31|text`, context `30|text`, `...` for a gap), and a glob lists
 * file names under a folder heading. Undefined for a text with no files
 * (nothing found, an error), shown as it is.
 */
export function pathListing(text: string): PathListing | undefined {
  const groups: PathListing['groups'] = []
  const notes: string[] = []
  const dirs: string[] = []
  let file: ListedFile | undefined
  let afterBlank = false
  const add = (rel: string) => {
    const cut = rel.lastIndexOf('/') + 1
    file = { path: dirs[0] + rel, dir: rel.slice(0, cut), file: rel.slice(cut), lines: [] }
    groups.at(-1)!.files.push(file)
  }
  for (const line of text.split('\n')) {
    const heading = /^(#+)\s+(\S.*)$/.exec(line)
    if (heading) {
      afterBlank = false
      const level = heading[1].length
      const name = heading[2].trim()
      if (level === 1 || !groups.length) {
        dirs.length = 0
        groups.push({ root: name.endsWith('/') ? name : '', files: [] })
        if (!name.endsWith('/')) {
          dirs.push('')
          add(name)
          continue
        }
      }
      if (name.endsWith('/')) {
        dirs.length = level - 1
        dirs[level - 1] = name
        file = undefined
      } else {
        dirs.length = level - 1
        add(dirs.slice(1).join('') + name)
      }
      continue
    }
    const row = /^\s*(?:(\*)\s*)?(\d+)\s*[|│](.*)$/.exec(line)
    if (row && file && !afterBlank) {
      file.lines.push({ num: row[2], text: row[3], match: row[1] === '*' })
      continue
    }
    if (/^\s*(?:[|│]\s*)?(?:\.\.\.|…)\s*$/.test(line) && file && !afterBlank) {
      if (file.lines.length && file.lines.at(-1) !== null) file.lines.push(null)
      continue
    }
    if (!line.trim()) {
      afterBlank = true
      continue
    }
    // a glob's file, right under its folder
    if (!afterBlank && !file && groups.length && dirs.length) {
      add(dirs.slice(1).join('') + line.trim())
      file = undefined
      continue
    }
    notes.push(line.trim())
  }
  for (const f of groups.flatMap((g) => g.files)) if (f.lines.at(-1) === null) f.lines.pop()
  return groups.some((g) => g.files.length) ? { groups: groups.filter((g) => g.files.length), notes } : undefined
}

export interface ImageBlock {
  type: 'image'
  mimeType: string
  /** base64 */
  data: string
}

/** The images in a tool result: an image file it read, a screenshot it took. */
export function resultImages(r: { content?: unknown } | undefined): ImageBlock[] {
  const content = r?.content
  if (!Array.isArray(content)) return []
  return content.filter(
    (b): b is ImageBlock => b?.type === 'image' && typeof b.data === 'string' && b.data !== '' && typeof b.mimeType === 'string',
  )
}

export interface DiffLine {
  kind: ' ' | '+' | '-' | '@'
  num: string
  text: string
}

const EDIT_KINDS: Record<string, DiffLine['kind']> = { find: '-', rep: '+', repn: '+', before: '+', after: '+' }

/**
 * The lines of an edit omp has not applied yet, read from its input: each
 * file it opens as a header, what `@@:find` matches as removed and what
 * replaces it as added. A find that anchors `@@:before`/`@@:after` stays as
 * context, with the new lines on that side of it.
 */
export function editPreview(input: string): DiffLine[] {
  const out: DiffLine[] = []
  let kind: DiffLine['kind'] | null = null
  // The lines of the last find, and where lines go when they go before it.
  let found: DiffLine[] = []
  let insert = -1
  const rows = input.split('\n')
  if (rows.at(-1) === '') rows.pop()
  for (const row of rows) {
    const op = /^@@:(\w+)\b\s*(?!\s)(.*)$/.exec(row)
    if (op) {
      if (op[1] === 'before' || op[1] === 'after') for (const l of found) l.kind = ' '
      insert = op[1] === 'before' && found.length ? out.indexOf(found[0]) : -1
      found = []
      if (op[1] === 'open') out.push({ kind: '@', num: '', text: op[2] })
      kind = EDIT_KINDS[op[1]] ?? null
      continue
    }
    if (!kind) continue
    const text = row.replace(/^\\(?=\\*@@:)/, '')
    const line: DiffLine = { kind: text.trim() === '…' ? ' ' : kind, num: '', text }
    if (insert >= 0) out.splice(insert++, 0, line)
    else out.push(line)
    if (kind === '-') found.push(line)
  }
  return out
}

/** What a diff's line is, by its first character: anything but + and - is context. */
export function lineKind(line: string): '+' | '-' | ' ' {
  if (line.startsWith('+')) return '+'
  return line.startsWith('-') ? '-' : ' '
}

/** Parses omp's edit diff (` N|text`, `-N|text`, `+N|text`). */
export function parseDiff(diff: string): DiffLine[] {
  return diff.split('\n').map((line) => {
    const kind = lineKind(line)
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
  return lines.map((l, i) => {
    if (l.kind === '@') return highlight(l.text)
    return (l.kind === '-' ? before : after).get(i) ?? ''
  })
}

export interface ShellStep {
  /** the command as the script wrote it */
  text: string
  /** `&&`, `||`, `|` or `&` joining it to the next one; empty after `;` or a line break */
  joiner: string
  state: 'ok' | 'fail' | 'skipped' | 'running' | 'pending'
  /** exit status of a failed command */
  code?: number
  ms?: number
}

/** One node of a unit in omp's bash execution trace: a command, pipeline, word… */
export interface TraceNode {
  /** kind: simple, pipeline, and_or, subshell, word… */
  k: string
  /** its UTF-8 byte range in the unit */
  lo?: number
  hi?: number
  /** ok, fail, skipped, pending, running */
  state?: string
  /** exit status */
  st?: number | null
  /** start and end, in ns from the start of the call */
  at?: number | null
  end_ns?: number | null
}

/** A top-level unit of the script; at and bytes locate it in UTF-8 bytes. */
export interface TraceUnit {
  at?: number | null
  bytes?: number
  nodes?: TraceNode[]
}

/** details.trace of a bash result: the script and how its units ran. */
export interface ShellTrace {
  script?: string
  status?: number
  units?: TraceUnit[]
}

function unitState(nodes: TraceNode[], running: boolean): ShellStep['state'] {
  if (nodes.some((n) => n.state === 'fail')) return 'fail'
  if (nodes.length && nodes.every((n) => n.state === 'skipped')) return 'skipped'
  // A finished call may leave a node marked running; commands it never reached are skipped.
  if (nodes.some((n) => n.state === 'running')) return running ? 'running' : 'ok'
  if (nodes.some((n) => n.state === 'pending')) return running ? 'pending' : 'skipped'
  return 'ok'
}

type Ranged = TraceNode & { lo: number; hi: number }

/** Whether a lies inside b and is smaller: nested in it rather than the same construct. */
function within(a: Ranged, b: Ranged): boolean {
  return b.lo <= a.lo && a.hi <= b.hi && b.hi - b.lo > a.hi - a.lo
}

/**
 * How many bytes past a command are the bodies of the heredocs it opens, up to
 * and with the last closing line, when the command ends its line: `rest` is
 * what follows it in its unit. 0 when it opens none, goes on after its line
 * (the bodies are then not its own to show) or never closes them.
 */
function heredocBytes(command: string, rest: string): number {
  const opens = [...command.matchAll(/(?<!<)<<(?!<)(-?)\s*(?:'([^']+)'|"([^"]+)"|\\?([A-Za-z_]\w*))/g)]
  if (!opens.length) return 0
  const eol = rest.indexOf('\n')
  if (eol < 0 || rest.slice(0, eol).trim()) return 0
  let pos = eol + 1
  let end = 0
  for (const m of opens) {
    const tag = m[2] ?? m[3] ?? m[4]
    let closed = false
    while (pos <= rest.length && !closed) {
      const nl = rest.indexOf('\n', pos)
      const lineEnd = nl < 0 ? rest.length : nl
      const line = rest.slice(pos, lineEnd).replace(/\r$/, '')
      closed = (m[1] ? line.replace(/^\t+/, '') : line) === tag
      if (closed) end = lineEnd
      pos = nl < 0 ? rest.length + 1 : nl + 1
    }
    if (!closed) return 0
  }
  return new TextEncoder().encode(rest.slice(0, end)).length
}

/**
 * The commands of a bash call as omp ran them, from the execution trace in
 * its details, with how each ended and how long it took. A command is a
 * pipeline of a top-level list: `a && b; c | d` gives `a`, `b` and `c | d`;
 * loops and other compound commands stay whole. Null without a trace (older
 * omp) or before omp parsed the script. `running` says the call has not ended.
 */
export function shellSteps(trace: ShellTrace | undefined, running: boolean): ShellStep[] | null {
  const script = trace?.script
  if (typeof script !== 'string') return null
  const bytes = new TextEncoder().encode(script)
  const decoder = new TextDecoder()
  const slice = (lo: number, hi: number) => decoder.decode(bytes.subarray(lo, hi))

  // Byte ranges in the script, each with the nodes that ran in it.
  const parts: { lo: number; hi: number; end: number; nodes: Ranged[] }[] = []
  for (const u of trace?.units ?? []) {
    // A unit without an offset runs code that is not in the script (a function body, eval).
    if (typeof u.at !== 'number' || typeof u.bytes !== 'number') continue
    const at = u.at
    const nodes = (u.nodes ?? []).filter((n): n is Ranged => n.k !== 'word' && typeof n.lo === 'number' && typeof n.hi === 'number' && n.hi > n.lo)
    const lists = nodes.filter((n) => n.k === 'and_or' && !nodes.some((o) => within(n, o)))
    const contains = (a: Ranged, b: Ranged) => a.lo <= b.lo && b.hi <= a.hi
    // A list's own pipelines, not those of a list nested in it (a loop body).
    const pipelines = lists.flatMap((list) =>
      nodes.filter(
        (p) => p.k === 'pipeline' && contains(list, p) && !nodes.some((a) => a.k === 'and_or' && within(a, list) && contains(a, p)),
      ),
    )
    const ranges = pipelines.length ? pipelines : [{ lo: 0, hi: u.bytes }]
    for (const r of ranges) {
      parts.push({ lo: at + r.lo, hi: at + r.hi, end: at + u.bytes, nodes: nodes.filter((n) => r.lo <= n.lo && n.hi <= r.hi) })
    }
  }
  if (!parts.length) return null
  parts.sort((a, b) => a.lo - b.lo)

  return parts.map((part, i) => {
    // The trace ranges end where the command's line does: the body of a heredoc it opens comes after, in the same unit.
    const hi = part.hi + heredocBytes(slice(part.lo, part.hi), slice(part.hi, part.end))
    const between = slice(hi, parts[i + 1]?.lo ?? hi).replace(/\\\r?\n/g, ' ').trim()
    const step: ShellStep = {
      text: slice(part.lo, hi),
      joiner: ['&&', '||', '|'].includes(between) ? between : '',
      state: unitState(part.nodes, running),
    }
    const code = part.nodes.find((n) => n.state === 'fail' && typeof n.st === 'number')?.st
    if (typeof code === 'number') step.code = code
    const timed = part.nodes.filter((n) => typeof n.at === 'number' && typeof n.end_ns === 'number')
    if (timed.length) step.ms = (Math.max(...timed.map((n) => n.end_ns!)) - Math.min(...timed.map((n) => n.at!))) / 1e6
    return step
  })
}

const OPENERS: Record<string, true> = { if: true, for: true, while: true, until: true, case: true, select: true, '{': true }
const CLOSERS: Record<string, true> = { fi: true, done: true, esac: true, '}': true }
/** Reserved words a command follows. */
const LEADERS: Record<string, true> = { if: true, while: true, until: true, '{': true, then: true, do: true, else: true, elif: true, '!': true, time: true }

/**
 * The commands of a script split as shellSteps splits a trace, for a call
 * without one (omp may send none for a call it moved to the background): at
 * `;`, `&&`, `||`, `&` and line breaks outside quotes, substitutions,
 * heredocs and compound commands. Pipelines and compound commands stay whole;
 * comments at the top level are left out. Null when there is only one command.
 */
export function splitCommand(script: string): ShellStep[] | null {
  const steps: ShellStep[] = []
  const n = script.length
  // What closes each construct we are in: a quote, `)`, `}` or a backtick.
  const nest: string[] = []
  const heredocs: { tag: string; strip: boolean }[] = []
  let start = 0
  let depth = 0
  let cmdStart = true
  const end = (at: number, joiner: string, next: number) => {
    if (depth) return
    const text = script.slice(start, at).trim()
    if (text) steps.push({ text, joiner, state: 'ok' })
    start = next
  }

  for (let i = 0; i < n; ) {
    const c = script[i]
    const top = nest.at(-1)
    if (top === "'") {
      if (c === "'") nest.pop()
      i++
      continue
    }
    if (c === '\\') {
      i += 2
      continue
    }
    if (top === '"') {
      if (c === '"') nest.pop()
      else if (c === '`') nest.push('`')
      else if (c === '$' && (script[i + 1] === '(' || script[i + 1] === '{')) nest.push(script[++i] === '(' ? ')' : '}')
      i++
      continue
    }
    if (c === "'" || c === '"') {
      nest.push(c)
      cmdStart = false
      i++
      continue
    }
    if (c === '`') {
      if (top === '`') nest.pop()
      else nest.push('`')
      cmdStart = false
      i++
      continue
    }
    if (c === '$' && (script[i + 1] === '(' || script[i + 1] === '{')) {
      nest.push(script[i + 1] === '(' ? ')' : '}')
      cmdStart = false
      i += 2
      continue
    }
    if (c === '(') {
      nest.push(')')
      i++
      continue
    }
    if (top && c === top) {
      nest.pop()
      i++
      continue
    }
    if (nest.length) {
      i++
      continue
    }

    if (c === '#' && (i === 0 || /[\s;&|]/.test(script[i - 1]))) {
      let j = script.indexOf('\n', i)
      if (j < 0) j = n
      end(i, '', j)
      i = j
      continue
    }
    if (c === '\n') {
      // A heredoc's lines belong to the command that opened it.
      let j = i + 1
      for (const doc of heredocs) {
        while (j < n) {
          let k = script.indexOf('\n', j)
          if (k < 0) k = n
          const line = script.slice(j, k).replace(/\r$/, '')
          j = k + 1
          if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.tag) break
        }
      }
      heredocs.length = 0
      i = Math.min(j - 1, n)
      end(i, '', i + 1)
      cmdStart = true
      i++
      continue
    }
    if (script.startsWith('<<', i) && script[i + 2] !== '<') {
      let j = i + 2
      const strip = script[j] === '-'
      if (strip) j++
      while (script[j] === ' ' || script[j] === '\t') j++
      const word = /^[^\s;&|<>()]+/.exec(script.slice(j))?.[0] ?? ''
      heredocs.push({ tag: word.replace(/["'\\]/g, ''), strip })
      i = j + word.length
      cmdStart = false
      continue
    }
    const op = /^(&&|\|\||\|&|;;|[|;&])/.exec(script.slice(i, i + 2))?.[1]
    // `&>`, `>&` and `<&` redirect rather than run in the background.
    if (op && !(op === '&' && (script[i + 1] === '>' || script[i - 1] === '>' || script[i - 1] === '<'))) {
      if (op === ';') end(i, '', i + 1)
      else if (op === '&&' || op === '||' || op === '&') end(i, op, i + op.length)
      cmdStart = true
      i += op.length
      continue
    }
    if (/\s/.test(c)) {
      i++
      continue
    }
    const word = /^[^\s;&|<>()'"`$\\]+/.exec(script.slice(i, i + 64))?.[0]
    if (!word) {
      cmdStart = false
      i++
      continue
    }
    if (cmdStart && Object.hasOwn(OPENERS, word)) depth++
    else if (cmdStart && Object.hasOwn(CLOSERS, word)) depth = Math.max(0, depth - 1)
    cmdStart = cmdStart && Object.hasOwn(LEADERS, word)
    i += word.length
  }
  end(n, '', n)
  return steps.length > 1 ? steps : null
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
