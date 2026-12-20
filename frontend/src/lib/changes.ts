import type { ToolRun, Transcript } from './transcript'
import { parseDiff, type DiffLine } from './tools'

/** One changed file, as the backend's `Changes` lists it. */
export interface ChangedFile {
  /** relative to the repository root, forward slashes; under a folder of several repositories, relative to the folder */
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
  /** under a folder of several repositories: the folder of the file's (`NestedRepo.dir`) */
  repo?: string
  /** an untracked folder that is a git repository of its own: git lists the folder, which has no diff here */
  nested?: boolean
}

/** A repository under a tab's folder that is not in one, as the backend lists it. */
export interface NestedRepo {
  /** its folder relative to the tab's, forward slashes */
  dir: string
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
  /** the tab's folder inside the repository, "" at its top */
  prefix: string
  files: ChangedFile[]
  /** git could not run or read the folder (not the same as no repository): the error */
  gitError?: string
  /** what the repository's own config has git run while reading it (`key=value`), held back until the user trusts it */
  untrusted?: string[] | null
  /** the repositories under a folder that is not in one; `nested` lists them as one */
  repos?: NestedRepo[] | null
  /**
   * The folder holds repositories: their files are listed as one repository's
   * at the folder (`root` is the folder), each with its `repo`.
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
  return p.replace(/\\/g, '/').replace(/\/+$/, '')
}

/** omp's own places (local://, proc://, xd://…): not files in the folder. */
const INTERNAL = /^[A-Za-z][A-Za-z0-9+.-]+:\/\//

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
    if (typeof path === 'string' && path && !INTERNAL.test(path)) out.push({ path, diff: typeof diff === 'string' ? diff : undefined })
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
      for (const f of runFiles(run)) {
        const s = slashes(f.path)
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
    if (!g) groups.set(dir, (g = []))
    g.push(f)
  }
  return [...groups].map(([dir, files]) => ({ dir, files })).sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0))
}

/**
 * A folder holding repositories, as one list: each repository's files with
 * paths relative to the folder, and `root` the folder. Repositories that git
 * could not read keep their error in `repos`.
 */
export function nestedList(list: ChangeList, cwd: string): ChangeList {
  const files = (list.repos ?? []).flatMap((r) =>
    r.files.map((f) => ({ ...f, repo: r.dir, path: `${r.dir}/${f.path}`, ...(f.oldPath ? { oldPath: `${r.dir}/${f.oldPath}` } : {}) })),
  )
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { ...list, repo: true, nested: true, root: cwd, prefix: '', files }
}

/** A listed file's repository ("" for the tab's own) and its path in it, as the backend's git calls take them. */
export function inRepo(f: Pick<ChangedFile, 'path' | 'repo'>): { repo: string; path: string } {
  return f.repo ? { repo: f.repo, path: f.path.slice(f.repo.length + 1) } : { repo: '', path: f.path }
}

/**
 * The agent's own diffs of the files in no repository under the folder: with
 * repositories under it, what is inside one is git's to tell.
 */
export function outsideRepos(diffs: Map<string, DiffLine[]>, repos: NestedRepo[], cwd: string): Map<string, DiffLine[]> {
  if (!repos.length) return diffs
  const base = slashes(cwd)
  const dirs = repos.flatMap((r) => [key(`${base}/${r.dir}`) + '/', key(slashes(r.root)) + '/'])
  return new Map([...diffs].filter(([abs]) => !dirs.some((d) => key(abs).startsWith(d))))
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
    for (const f of runFiles(run)) {
      const s = slashes(f.path)
      const abs = normalize(absolute(s) ? s : `${base}/${s}`)
      let lines: DiffLine[] | null = null
      if (f.diff !== undefined) lines = parseDiff(f.diff)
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
