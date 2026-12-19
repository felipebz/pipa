import type { ToolRun, Transcript } from './transcript'
import { parseDiff, type DiffLine } from './tools'

/** One changed file, as the backend's `Changes` lists it. */
export interface ChangedFile {
  /** relative to the repository root, forward slashes */
  path: string
  oldPath?: string
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
  staged: boolean
  unstaged: boolean
  added: number
  deleted: number
  binary: boolean
  /** the file's size and modification time, "" when it is missing */
  stamp: string
}

export interface ChangeList {
  repo: boolean
  root: string
  /** the tab's folder inside the repository, "" at its top */
  prefix: string
  files: ChangedFile[]
  /** git could not run or read the folder (not the same as no repository): the error */
  gitError?: string
}

export interface FileGroup {
  /** the folder, "" for the top */
  dir: string
  files: ChangedFile[]
}

/** Tools whose runs change files the agent names. */
const FILE_TOOLS: Record<string, true> = { edit: true, write: true, ast_edit: true, apply_patch: true }

/**
 * Tools that only read: a file that changes while one of them runs is not
 * put down to it. task is here as its subagents' own runs are watched.
 */
export const READ_ONLY_TOOLS: Record<string, true> = {
  read: true,
  grep: true,
  find: true,
  glob: true,
  ast_grep: true,
  lsp: true,
  web_search: true,
  fetch: true,
  ask: true,
  todo_write: true,
  task: true,
  await: true,
  inspect_image: true,
  checkpoint: true,
}

/** A path with forward slashes, without a trailing one. */
function slashes(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '')
}

function absolute(p: string): boolean {
  return p.startsWith('/') || /^[A-Za-z]:\//.test(p) || p.startsWith('//')
}

/** Windows paths compare without case; drive letters say which kind a path is. */
function key(p: string): string {
  return /^[A-Za-z]:\//.test(p) || p.startsWith('//') ? p.toLowerCase() : p
}

/** `a/./b/../c` → `a/c`; keeps a leading `/`, a drive or `//`. */
function normalize(p: string): string {
  const head = /^([A-Za-z]:\/|\/\/|\/)/.exec(p)?.[0] ?? ''
  const out: string[] = []
  for (const part of p.slice(head.length).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return head + out.join('/')
}

/** The paths a file tool run names, absolute when it says so, else relative to cwd. */
function runPaths(run: ToolRun): string[] {
  const out: string[] = []
  const d = run.result?.details
  for (const p of [d?.path, d?.resolvedPath, run.args?.path]) if (typeof p === 'string' && p) out.push(p)
  for (const m of String(run.args?.input ?? '').matchAll(/^@@:open\s+(.+)$/gm)) out.push(m[1].trim())
  for (const m of String(run.args?.input ?? run.args?.patch ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) out.push(m[1].trim())
  return out
}

/**
 * The files the agent changed in these transcripts, as absolute paths with
 * forward slashes: what its finished edit and write runs name. Shell commands
 * are left out, as nothing says what they touched.
 */
export function touchedPaths(transcripts: Transcript[], cwd: string): Set<string> {
  const base = slashes(cwd)
  const out = new Set<string>()
  for (const tr of transcripts) {
    for (const run of Object.values(tr.tools)) {
      if (!FILE_TOOLS[run.name] || run.status !== 'done') continue
      for (const p of runPaths(run)) {
        const s = slashes(p)
        out.add(normalize(absolute(s) ? s : `${base}/${s}`))
      }
    }
  }
  return out
}

/**
 * The repository paths (as `ChangeList.files` has them) of absolute paths
 * under the tab's folder or the repository root. The folder is checked first:
 * the root is its real path, which a link in the folder's path would hide.
 */
export function repoPaths(abs: Set<string>, list: Pick<ChangeList, 'root' | 'prefix'>, cwd: string): Set<string> {
  const out = new Set<string>()
  const dirs: [string, string][] = [
    [key(slashes(cwd)) + '/', list.prefix ? list.prefix + '/' : ''],
    [key(slashes(list.root)) + '/', ''],
  ]
  for (const p of abs) {
    const k = key(p)
    for (const [dir, prefix] of dirs) {
      if (!k.startsWith(dir)) continue
      out.add(prefix + p.slice(dir.length))
      break
    }
  }
  return out
}

/**
 * The files written between two reads of the repository: new in the list,
 * or with another state or stamp. A file that went back to HEAD leaves the
 * list and is not counted: nothing is left to show for it.
 */
export function writtenBetween(before: ChangedFile[], after: ChangedFile[]): string[] {
  const was = new Map(before.map((f) => [f.path, `${f.status} ${f.staged} ${f.unstaged} ${f.stamp}`]))
  return after.filter((f) => was.get(f.path) !== `${f.status} ${f.staged} ${f.unstaged} ${f.stamp}`).map((f) => f.path)
}

/** Files grouped by folder, folders and files in path order. */
export function groupByFolder(files: ChangedFile[]): FileGroup[] {
  const groups = new Map<string, ChangedFile[]>()
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const cut = f.path.lastIndexOf('/')
    const dir = cut < 0 ? '' : f.path.slice(0, cut)
    let g = groups.get(dir)
    if (!g) groups.set(dir, (g = []))
    g.push(f)
  }
  return [...groups].map(([dir, files]) => ({ dir, files })).sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0))
}

/**
 * Parses a unified diff (git's) into lines: hunk headers as `@`, each line
 * numbered as in the file it is in (removed ones by the old file). File
 * headers are left out, a rename shown as `@`; a carriage return ending a
 * line is dropped, as are git's "No newline" markers.
 */
export function parseUnified(text: string): DiffLine[] {
  const out: DiffLine[] = []
  let oldNo = 0
  let newNo = 0
  let inHunk = false
  const rows = text.split('\n')
  if (rows.at(-1) === '') rows.pop()
  for (const raw of rows) {
    const row = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(row)
    if (h) {
      oldNo = +h[1]
      newNo = +h[2]
      inHunk = true
      out.push({ kind: '@', num: '', text: row })
      continue
    }
    if (!inHunk) {
      if (row.startsWith('rename from ') || row.startsWith('rename to ')) out.push({ kind: '@', num: '', text: row })
      continue
    }
    if (row.startsWith('\\')) continue
    if (row.startsWith('diff --git ')) {
      inHunk = false
      continue
    }
    const kind = row[0] === '+' || row[0] === '-' ? row[0] : ' '
    const textPart = row.slice(1)
    if (kind === '-') out.push({ kind, num: String(oldNo++), text: textPart })
    else {
      out.push({ kind, num: String(newNo++), text: textPart })
      if (kind === ' ') oldNo++
    }
  }
  return out
}

/**
 * Without git, the changes are what the agent's runs say: per file (absolute
 * path), each edit's diff in order, a write as its whole content added.
 */
export function agentDiffs(transcripts: Transcript[], cwd: string): Map<string, DiffLine[]> {
  const base = slashes(cwd)
  const out = new Map<string, DiffLine[]>()
  const runs = transcripts
    .flatMap((t) => Object.values(t.tools))
    .filter((r) => FILE_TOOLS[r.name] && r.status === 'done')
    .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))
  for (const run of runs) {
    const d = run.result?.details
    const p = runPaths(run)[0]
    if (!p) continue
    const s = slashes(p)
    const abs = normalize(absolute(s) ? s : `${base}/${s}`)
    let lines: DiffLine[] | null = null
    if (typeof d?.diff === 'string') lines = parseDiff(d.diff)
    else if (run.name === 'write' && typeof run.args?.content === 'string') {
      const rows = run.args.content.split('\n')
      if (rows.at(-1) === '') rows.pop()
      lines = rows.map((text: string, i: number) => ({ kind: '+' as const, num: String(i + 1), text }))
    }
    if (!lines) continue
    const all = out.get(abs) ?? []
    all.push({ kind: '@', num: '', text: run.name }, ...lines)
    out.set(abs, all)
  }
  return out
}

/** Line counts of a diff. */
export function counts(lines: DiffLine[]): { added: number; deleted: number } {
  let added = 0
  let deleted = 0
  for (const l of lines) {
    if (l.kind === '+') added++
    else if (l.kind === '-') deleted++
  }
  return { added, deleted }
}
