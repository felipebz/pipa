import type { ToolRun, Transcript } from './transcript'
import { changeRuns } from './fileChanges'
import { lineKind, parseDiff, type DiffLine } from './tools'

/** One changed file, as the backend's `Changes` lists it. */
export interface ChangedFile {
  /** relative to the repository root, forward slashes; in a repository beside the tab's own, after its `dir` */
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
  /** the key of the file's repository (`NestedRepo.dir`), which its path starts with; none for the tab's own */
  repo?: string
  /** an untracked folder that is a git repository of its own: git lists the folder, which has no diff here */
  nested?: boolean
}

/** A repository listed beside the tab's own, or in its absence, as the backend lists it. */
export interface NestedRepo {
  /** its key: its folder relative to the tab's, or its root when it is `outside`; forward slashes */
  dir: string
  /** it comes from a folder added to the conversation, out of the tab's: `dir` is absolute, and its patch is one of its own */
  outside?: boolean
  root: string
  branch: string
  /** relative to its root */
  files: ChangedFile[]
  /** what its own config has git run while reading it (`key=value`), held back until the user trusts it */
  untrusted?: string[] | null
  /** git's, when it could not read the repository */
  error?: string
}

export interface ChangeList {
  repo: boolean
  root: string
  /** the branch checked out, or a short commit hash */
  branch?: string
  /** the main folder of the repository, when the tab's is in a git worktree linked to it */
  main?: string
  /** the tab's folder inside the repository, "" at its top */
  prefix: string
  files: ChangedFile[]
  /** git could not run or read the folder (not the same as no repository): the error */
  gitError?: string
  /** what the repository's own config has git run while reading it (`key=value`), held back until the user trusts it */
  untrusted?: string[] | null
  /** the repositories under a folder that is not in one, then those of the folders added to the conversation; `mergeRepos` lists their files with the rest */
  repos?: NestedRepo[] | null
  /** folders reached through a link, with where each leads: git tells real paths, the agent may name either */
  links?: Record<string, string> | null
  /**
   * The tab's folder is in no repository, and others are listed: the paths are
   * as in one at the folder (`root` is the folder), each file with its `repo`.
   */
  nested?: boolean
}

export interface FileGroup<T extends ChangedFile = ChangedFile> {
  /** the folder, "" for the top */
  dir: string
  files: T[]
}

/**
 * Tools whose runs change files the agent names. resolve applies a change an
 * edit or ast_edit staged as a preview, and carries that tool's details.
 */
const FILE_TOOLS: Record<string, true> = { edit: true, write: true, ast_edit: true, apply_patch: true, resolve: true }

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
  return p.replaceAll('\\', '/').replace(/(?<!\/)\/+$/, '')
}

/** omp's own places (local://, proc://, xd://…): not files in the folder. */
export const INTERNAL = /^[A-Za-z][A-Za-z0-9+.-]+:\/\//
/** Where local:// is on disk, under the session's own folder: a result names a plan written there by this path. */
const ARTIFACT = /\/\d{4}-\d\d-\d\dT[\d-]+Z_[0-9a-f-]{36}\/local\//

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

/**
 * The files a file tool run changed, each with its diff when the run has one:
 * what its result reports, else what its call names. A path is absolute when
 * it says so, else relative to cwd.
 */
function runFiles(run: ToolRun): { path: string; diff?: string }[] {
  let d = run.result?.details
  if (run.name === 'resolve') d = d?.action === 'apply' ? d.sourceResultDetails : undefined
  const out: { path: string; diff?: string }[] = []
  const add = (path: unknown, diff?: unknown) => {
    if (typeof path === 'string' && path && !INTERNAL.test(path) && !ARTIFACT.test(slashes(path))) out.push({ path, diff: typeof diff === 'string' ? diff : undefined })
  }
  if (Array.isArray(d?.perFileResults)) {
    // An edit of several files reports each, and no path of its own; a move names its source too.
    for (const f of d.perFileResults) {
      if (f?.isError || f?.rejected) continue
      add(f?.path, f?.diff)
      add(f?.sourcePath)
    }
  } else if (d?.path || d?.resolvedPath) {
    add(d.path, d.diff)
    if (d.resolvedPath !== d.path) add(d.resolvedPath, d.path ? undefined : d.diff)
    add(d.sourcePath)
  } else if (d?.applied && Array.isArray(d.files)) {
    // ast_edit: the files it changed, relative to the folder it ran in.
    for (const f of d.files) add(typeof d.cwd === 'string' && typeof f === 'string' && !absolute(slashes(f)) ? `${d.cwd}/${f}` : f)
  }
  if (out.length || run.name === 'resolve' || run.name === 'ast_edit') return out
  // No paths in the result: what the call names, each file section of its input included.
  add(run.args?.path)
  const input = String(run.args?.input ?? run.args?.patch ?? '')
  for (const m of input.matchAll(/^\[([^\]\n]+)#[0-9A-Za-z]{4}\]\s*$/gm)) add(m[1].trim())
  for (const m of input.matchAll(/^@@:open\s+(.+)$/gm)) add(m[1].trim())
  for (const m of input.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) add(m[1].trim())
  return out
}

/** A folder the conversation left for another (/wt, /move), and when. */
export interface Left {
  dir: string
  at: number
}

/** The folders a conversation left, oldest first. */
export function foldersLeft(tr: Transcript | undefined): Left[] {
  return (tr?.messages ?? []).flatMap((m) => (m.mark?.kind === 'move' ? [{ dir: slashes(m.mark.from), at: m.timestamp ?? 0 }] : []))
}

/** Tells the folder a run was made in, when the conversation left it since: by the time of the message that called it. */
function leftSince(tr: Transcript, left: Left[]): (run: ToolRun) => string | undefined {
  if (!left.length) return () => undefined
  const at = new Map<string, number>()
  for (const m of tr.messages) {
    if (m.role !== 'assistant' || !Array.isArray(m.content) || m.timestamp === undefined) continue
    for (const b of m.content) if (b?.type === 'toolCall') at.set(b.id, m.timestamp)
  }
  return (run) => {
    const called = at.get(run.id)
    return called === undefined ? undefined : left.find((l) => l.at > called)?.dir
  }
}

/** What a finished edit or write run of the agent's names: the file's absolute path, and the folder it was made in if the conversation left it since. */
interface Edit {
  run: ToolRun
  path: string
  diff?: string
  left?: string
}

/** commands: with the files omp says the shell commands and evals changed, one that failed included. */
function edits(transcripts: Transcript[], cwd: string, left: Left[], commands: boolean): Edit[] {
  const base = slashes(cwd)
  return transcripts.flatMap((tr) => {
    const since = leftSince(tr, left)
    return Object.values(tr.tools)
      .flatMap((run) => {
        const made = FILE_TOOLS[run.name] ? (run.status === 'done' ? [run] : []) : commands ? changeRuns(run) : []
        if (!made.length) return []
        const was = since(run)
        return made.flatMap(runFiles).map((f) => {
          const s = slashes(f.path)
          return { run, path: normalize(absolute(s) ? s : `${was ?? base}/${s}`), diff: f.diff, left: was }
        })
      })
  })
}

/**
 * The files the agent changed in these transcripts, as absolute paths with
 * forward slashes: what its finished edit and write runs name, and what omp
 * lists of its shell commands and evals: up to 32 files each, none in a
 * temporary folder.
 */
export function touchedPaths(transcripts: Transcript[], cwd: string, left: Left[] = []): Set<string> {
  return new Set(edits(transcripts, cwd, left, true).map((e) => e.path))
}

/**
 * The listed files that the agent changed in a folder the conversation left:
 * /wt carries the uncommitted changes to a worktree, where each file has the
 * path in the repository it had before. Which folder was the top of that one is
 * not known: the outermost that gives a file of the list.
 */
export function carriedPaths(transcripts: Transcript[], cwd: string, left: Left[], files: ChangedFile[]): string[] {
  if (!left.length) return []
  const own = new Set(files.filter((f) => !f.repo).map((f) => f.path))
  return edits(transcripts, cwd, left, true).flatMap((e) => {
    if (e.left === undefined) return []
    for (let at = e.path.indexOf('/'); at >= 0 && at <= e.left.length; at = e.path.indexOf('/', at + 1)) {
      if (key(e.path.slice(0, at)) !== key(e.left.slice(0, at))) return []
      if (own.has(e.path.slice(at + 1))) return [e.path.slice(at + 1)]
    }
    return []
  })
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

/** A tool's start event reaches the tab a moment after the tool began, which a fast edit outruns. */
const START_SLACK_MS = 2000

/**
 * Whether a file with this stamp (`size:mtime in ns`) changed at or after a
 * time in ms, near enough. A file gone has no time left: it counts.
 */
export function changedSince(stamp: string | undefined, at: number): boolean {
  if (!stamp) return true
  const ns = Number(stamp.slice(stamp.indexOf(':') + 1))
  return !Number.isFinite(ns) || ns / 1e6 >= at - START_SLACK_MS
}

/** Files grouped by folder, folders and files in path order. */
export function groupByFolder<T extends ChangedFile>(files: T[]): FileGroup<T>[] {
  const groups = new Map<string, T[]>()
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const cut = f.path.lastIndexOf('/')
    const dir = cut < 0 ? '' : f.path.slice(0, cut)
    let g = groups.get(dir)
    if (!g) {
      g = []
      groups.set(dir, g)
    }
    g.push(f)
  }
  return [...groups].map(([dir, files]) => ({ dir, files })).sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0))
}

/**
 * The repositories listed beside the tab's own (or in its absence) as one
 * list with it: each one's files by the path of their repository's `dir` and
 * their own in it. In a folder that is in no repository, `root` is the folder.
 * Repositories that git could not read keep their error in `repos`.
 */
export function mergeRepos(list: ChangeList, cwd: string): ChangeList {
  if (!list.repos?.length) return list
  const theirs = list.repos.flatMap((r) =>
    r.files.map((f) => ({ ...f, repo: r.dir, path: `${r.dir}/${f.path}`, ...(f.oldPath ? { oldPath: `${r.dir}/${f.oldPath}` } : {}) })),
  )
  const files = [...list.files, ...theirs].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return list.repo ? { ...list, files } : { ...list, repo: true, nested: true, root: cwd, prefix: '', files }
}

/** A listed file's repository ("" for the tab's own) and its path in it, as the backend's git calls take them. */
export function inRepo(f: Pick<ChangedFile, 'path' | 'repo'>): { repo: string; path: string } {
  return f.repo ? { repo: f.repo, path: f.path.slice(f.repo.length + 1) } : { repo: '', path: f.path }
}

/**
 * Tells where a file of the agent's (an absolute path) is in a list: the path
 * the list has it by, or null when it is in none of its repositories. A
 * folder is known by the path it was opened with and by its real one, which
 * is what git tells; of two that hold the file, the inner one has it.
 */
export function listedPath(list: Pick<ChangeList, 'root' | 'prefix' | 'nested' | 'repos' | 'links'>, cwd: string): (abs: string) => string | null {
  const base = slashes(cwd)
  const dirs: [dir: string, to: string][] = []
  const add = (dir: string, to: string) => dirs.push([key(slashes(dir)) + '/', to && to + '/'])
  if (!list.nested) {
    add(base, list.prefix)
    add(list.root, '')
  }
  for (const r of list.repos ?? []) {
    add(r.root, r.dir)
    if (!r.outside) add(`${base}/${r.dir}`, r.dir)
  }
  dirs.sort((a, b) => b[0].length - a[0].length)
  const links = Object.entries(list.links ?? {}).map(([from, to]) => [key(slashes(from)) + '/', slashes(to) + '/'])
  return (abs) => {
    const link = links.find(([from]) => key(abs).startsWith(from))
    const p = link ? link[1] + abs.slice(link[0].length) : abs
    const k = key(p)
    const at = dirs.find(([dir]) => k.startsWith(dir))
    return at ? at[1] + p.slice(at[0].length) : null
  }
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
    const kind = lineKind(row)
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
 * path), each edit's diff in order, a write as its whole content added. only
 * chooses the files: the diffs of the others are not read. What was changed in
 * a folder before the conversation left it is not of the tab's folder.
 */
export function agentDiffs(transcripts: Transcript[], cwd: string, only?: (abs: string) => boolean, left: Left[] = []): Map<string, DiffLine[]> {
  const base = key(slashes(cwd)) + '/'
  const out = new Map<string, DiffLine[]>()
  for (const { run, path, diff, left: was } of edits(transcripts, cwd, left, false).sort((a, b) => (a.run.endedAt ?? 0) - (b.run.endedAt ?? 0))) {
    if ((only && !only(path)) || (was !== undefined && !key(path).startsWith(base))) continue
    let lines: DiffLine[] | null = null
    if (diff !== undefined) lines = parseDiff(diff)
    else if (run.name === 'write' && typeof run.args?.content === 'string') {
      const rows = run.args.content.split('\n')
      if (rows.at(-1) === '') rows.pop()
      lines = rows.map((text: string, i: number) => ({ kind: '+' as const, num: String(i + 1), text }))
    }
    if (!lines) continue
    const all = out.get(path) ?? []
    all.push({ kind: '@', num: '', text: run.name }, ...lines)
    out.set(path, all)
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
