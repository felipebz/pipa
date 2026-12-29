#!/usr/bin/env node
// Turns a PIPA_RECORD recording into a test fixture that is safe to publish.
//
//   node scripts/sanitize-recording.mjs <recording.ndjson> <name> [options]
//
// writes src/lib/__fixtures__/<name>.ndjson. The project folder, omp's agent
// folder and the home folder become /work/proj, /home/user/.omp/agent and
// /home/user; the user and host names become "user" and "host". Named omp
// profiles, which may carry a company or client name, become profile-1,
// profile-2… in their folders (/home/user/.omp/profiles/profile-1) and
// wherever else their names appear. The system
// prompt, the tool dump, environment fields and commands that come from the
// user's own skills, extensions or files are dropped. Timestamps are shifted
// to start at 2026-01-01 and random IDs become sequential, so re-recording a
// scenario gives a small diff.
//
// Options (defaults: the recording's start line, then this machine):
//   --project <dir>  --agent-dir <dir>  --home <dir>  --user <name>  --host <name>

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PROJECT = '/work/proj'
const HOME = '/home/user'
const AGENT_DIR = '/home/user/.omp/agent'
const PROFILES = '/home/user/.omp/profiles'
// Profile names that are words of the placeholders are left alone in text.
const PLACEHOLDER_WORDS = new Set(['work', 'proj', 'home', 'user', 'host', 'omp', 'agent', 'profiles', 'sessions'])
const ORIGIN = Date.UTC(2026, 0, 1)

function parseArgs(argv) {
  const opts = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) opts[a.slice(2)] = argv[++i]
    else rest.push(a)
  }
  return { opts, rest }
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Matches `dir` written with either separator, followed by any path below it. */
function pathReplacer(dir, to) {
  const windows = /^[A-Za-z]:/.test(dir) || dir.includes('\\')
  const parts = dir.split(/[\\/]+/).filter(Boolean).map(escape)
  const head = /^[\\/]/.test(dir) ? String.raw`[\\/]` : ''
  // (?![\w.-]): /work/proj must not match /work/project.
  const re = new RegExp(head + parts.join(String.raw`[\\/]+`) + String.raw`(?![\w.-])((?:[\\/][^\\/\s"'<>|*?]*)*)`, windows ? 'gi' : 'g')
  return (s) => s.replace(re, (_, tail) => to + tail.replaceAll('\\', '/'))
}

const ISO = /\b(\d{4}-\d\d-\d\dT\d\d):(\d\d):(\d\d(?:\.\d+)?)Z\b/g
const FILE_TS = /\b(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/g
const isEpochMs = (n) => Number.isInteger(n) && n > 1.5e12 && n < 2.5e12

// Session file names put an underscore before the UUID, so no \b.
const UUID = /(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/g
const CALL = /\bcall_([a-z_]+?)_(\d{10,})\b/g
const HEX16 = /^[0-9a-f]{16}$/
const HEX8 = /^[0-9a-f]{8}$/
const ID_KEYS = new Set(['id', 'parentId', 'messageId', 'toolCallId', 'targetId', 'sessionId', 'branchOf'])
const DROP_KEYS = new Set(['systemPrompt', 'dumpTools', 'env', 'environment'])

export function sanitize(lines, o) {
  const records = lines.filter((l) => l.trim()).map((l) => JSON.parse(l))
  const start = records.find((r) => r.pipa === 'start') ?? {}
  const project = o.project ?? start.cwd
  const agentDir = o['agent-dir'] ?? start.agentDir
  const home = o.home ?? os.homedir()
  const user = o.user ?? os.userInfo().username
  const host = o.host ?? os.hostname()
  if (!project || !agentDir) throw new Error('no start line: pass --project and --agent-dir')

  // The start line lists every profile's agent folder; the default one is "".
  const profileDirs = start.profiles ?? {}
  const names = Object.keys(profileDirs).filter(Boolean).sort()
  const placeholder = new Map(names.map((n, i) => [n, `profile-${i + 1}`]))
  const profileName = (n) => (n ? (placeholder.get(n) ?? n) : n)
  const dirs = [
    [project, PROJECT],
    [home, HOME],
  ]
  if (o['agent-dir'] || !start.profiles) dirs.push([agentDir, AGENT_DIR])
  if (profileDirs['']) dirs.push([profileDirs[''], AGENT_DIR])
  // A named profile's whole folder, so its cache and logs are covered too.
  for (const n of names) dirs.push([profileDirs[n].replace(/[\\/]+agent[\\/]*$/, ''), `${PROFILES}/${placeholder.get(n)}`])
  const nameWords = names.filter((n) => !PLACEHOLDER_WORDS.has(n))
  // Whole names: omp shows π-<name>, but acme-corporate is not acme-corp.
  const nameRe = nameWords.length ? new RegExp(String.raw`(?<!\w)(?:${nameWords.map(escape).join('|')})(?!-?\w)`, 'g') : null

  // Longest first: the project and agent folders usually live under home.
  const replacers = dirs
    .toSorted((a, b) => b[0].length - a[0].length)
    .map(([from, to]) => pathReplacer(from, to))
  const words = [user, host].filter((w) => w && w.length > 2)
  const wordRe = words.length ? new RegExp(words.map(escape).join('|'), 'gi') : null

  // First pass: the earliest timestamp and the volatile IDs, in order of appearance.
  let first = Infinity
  const ids = new Map()
  let seq = 0
  const nextId = (kind, tool) => {
    seq++
    const n = String(seq)
    if (kind === 'uuid') return `00000000-0000-7000-8000-${n.padStart(12, '0')}`
    if (kind === 'call') return `call_${tool}_${n}`
    if (kind === 'hex16') return `f${n.padStart(15, '0')}`
    return `e${n.padStart(7, '0')}`
  }
  const scan = (v, key) => {
    if (typeof v === 'number') {
      if (isEpochMs(v)) first = Math.min(first, v)
    } else if (typeof v === 'string') {
      for (const m of v.matchAll(ISO)) first = Math.min(first, Date.parse(`${m[1]}:${m[2]}:${m[3]}Z`))
      for (const m of v.matchAll(FILE_TS)) first = Math.min(first, Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`))
      for (const m of v.matchAll(UUID)) if (!ids.has(m[0])) ids.set(m[0], nextId('uuid'))
      for (const m of v.matchAll(CALL)) if (!ids.has(m[0])) ids.set(m[0], nextId('call', m[1]))
      if (ID_KEYS.has(key) && !ids.has(v)) {
        if (HEX16.test(v)) ids.set(v, nextId('hex16'))
        else if (HEX8.test(v)) ids.set(v, nextId('hex8'))
      }
    } else if (Array.isArray(v)) {
      for (const x of v) scan(x, key)
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) scan(x, k)
    }
  }
  for (const r of records) scan(r)
  const shift = Number.isFinite(first) ? ORIGIN - first : 0
  const iso = (ms) => new Date(ms + shift).toISOString()

  const fixString = (s) => {
    for (const r of replacers) s = r(s)
    s = s.replace(/(\/\.omp\/(?:profiles\/[^/"\s]+\/)?agent\/sessions\/)[^/"\s]+/g, '$1-work-proj')
    if (nameRe) s = s.replace(nameRe, (m) => placeholder.get(m))
    s = s.replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://127.0.0.1:8080')
    if (wordRe) s = s.replace(wordRe, (m) => (m.toLowerCase() === user.toLowerCase() ? 'user' : 'host'))
    s = s.replace(ISO, (_, a, b, c) => iso(Date.parse(`${a}:${b}:${c}Z`)))
    s = s.replace(FILE_TS, (_, d, h, m, sec, ms) => iso(Date.parse(`${d}T${h}:${m}:${sec}.${ms}Z`)).replaceAll(':', '-').replace('.', '-'))
    s = s.replace(UUID, (m) => ids.get(m) ?? m)
    s = s.replace(CALL, (m) => ids.get(m) ?? m)
    return ids.get(s) ?? s
  }
  const fix = (v) => {
    if (typeof v === 'number') return isEpochMs(v) ? v + shift : v
    if (typeof v === 'string') return fixString(v)
    if (Array.isArray(v)) return v.map(fix)
    if (v && typeof v === 'object') {
      const out = {}
      for (const [k, x] of Object.entries(v)) {
        if (DROP_KEYS.has(k)) continue
        // Image bytes are not text: a user or host name could match inside the base64.
        if (k === 'data' && v.type === 'image' && typeof x === 'string') {
          out[k] = x
          continue
        }
        if (k === 'commands' && Array.isArray(x)) {
          out[k] = x.filter((c) => !c?.source || c.source === 'builtin').map(fix)
          continue
        }
        if (k === 'profiles' && v.pipa === 'start' && x && typeof x === 'object') {
          out[k] = Object.fromEntries(Object.entries(x).map(([n, d]) => [profileName(n), fix(d)]))
          continue
        }
        out[k] = fix(x)
      }
      return out
    }
    return v
  }
  return records.map((r) => JSON.stringify(fix(r))).join('\n') + '\n'
}

const OTHER_HOME = /\/home\/(?!user(?![\w.-]))[^/\\\s"'<>]+|[A-Za-z]:[\\/]Users[\\/]|\bAppData\b|(?<![\w.])\/Users\/[^/\\\s"'<>]+/gi

/**
 * What in sanitized records could still identify the person who recorded them:
 * one message per problem, empty when the fixture is safe to publish.
 */
export function leaks(records, { user, host }) {
  const found = new Set()
  const start = records.find((r) => r.pipa === 'start')
  if (!start) found.add('no start line')
  else if (start.cwd !== PROJECT) found.add(`start cwd is ${start.cwd}, not ${PROJECT}`)
  const words = [user, host].filter((w) => w && w.length > 2).map((w) => w.toLowerCase())
  const walk = (v) => {
    if (typeof v === 'string') {
      for (const m of v.matchAll(OTHER_HOME)) found.add(`personal folder ${m[0]}`)
      const lower = v.toLowerCase()
      for (const w of words) if (lower.includes(w)) found.add(`user or host name ${w}`)
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x)
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (DROP_KEYS.has(k)) found.add(`field ${k}`)
        else if (k === 'data' && v.type === 'image') continue
        else if (k === 'commands' && Array.isArray(x)) {
          for (const c of x) if (c?.source && c.source !== 'builtin') found.add(`${c.source} command ${c.name}`)
          walk(x)
        } else walk(x)
      }
    }
  }
  walk(records)
  return [...found]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { opts, rest } = parseArgs(process.argv.slice(2))
  if (rest.length !== 2) {
    console.error('usage: node scripts/sanitize-recording.mjs <recording.ndjson> <name> [--project dir] [--agent-dir dir] [--home dir] [--user name] [--host name]')
    process.exit(2)
  }
  const [input, name] = rest
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', '__fixtures__', `${name}.ndjson`)
  const text = sanitize(fs.readFileSync(input, 'utf8').split('\n'), opts)
  const problems = leaks(
    text.split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    { user: opts.user ?? os.userInfo().username, host: opts.host ?? os.hostname() },
  )
  if (problems.length) {
    console.error(`not written, the sanitized recording still has:\n  ${problems.join('\n  ')}`)
    process.exit(1)
  }
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, text)
  console.log(out)
}
