#!/usr/bin/env node
// Writes a long, realistic omp session for measuring how pipa handles big
// conversations: each exchange is a prompt, a bash run with long output, an
// edit with its diff and an answer with markdown and a large code block;
// some answers draw a Mermaid diagram or show an image, some exchanges run
// subagents, whose own long transcripts are written next to the session.
//
//   node scripts/long-session.mjs <agent dir> <cwd> [exchanges=500]
//
// Prints the session file. The content is deterministic.
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const [agentDir, cwd, count = '500'] = process.argv.slice(2)
if (!agentDir || !cwd) {
  console.error('usage: long-session.mjs <agent dir> <cwd> [exchanges]')
  process.exit(2)
}
const exchanges = Number(count)

// omp names a folder's sessions after its path, home-relative, slashes as
// dashes. SESSION_HOME sets the home of another machine (C:\Users\me).
const home = process.env.SESSION_HOME ?? homedir()
const rel = cwd.startsWith(home) && /^[\\/]/.test(cwd.slice(home.length)) ? cwd.slice(home.length) : cwd
const dirName = rel.replace(/[\\/:]+/g, '-')
const sessionId = '0190a000-0000-7000-8000-000000000001'
const sessionDir = join(agentDir, 'sessions', dirName)
const file = join(sessionDir, `2026-01-01T00-00-00-000Z_${sessionId}.jsonl`)
const artifacts = file.slice(0, -'.jsonl'.length)
mkdirSync(artifacts, { recursive: true })

let clock = Date.parse('2026-01-01T00:00:00Z')
let seq = 0
const hex = (n) => n.toString(16).padStart(8, '0')

/** Session entries: each message chained to the previous one. */
function writer() {
  const lines = []
  let parent = null
  return {
    lines,
    header(extra) {
      lines.push(JSON.stringify({ type: 'session', version: 3, id: sessionId, timestamp: new Date(clock).toISOString(), cwd, ...extra }))
    },
    message(message) {
      clock += 1500
      const id = hex(++seq)
      lines.push(JSON.stringify({ type: 'message', id, parentId: parent, timestamp: new Date(clock).toISOString(), message: { timestamp: clock, ...message } }))
      parent = id
    },
  }
}

// A deterministic pseudo-random source, so every run writes the same session.
let state = 42
const rand = (n) => {
  state = (state * 1103515245 + 12345) & 0x7fffffff
  return state % n
}
const words = 'parser token stream buffer channel render layout frame cache index session branch commit worker queue event handler config module'.split(' ')
const phrase = (n) => Array.from({ length: n }, () => words[rand(words.length)]).join(' ')

// The fake model of tools/fakemodel: a reopened session restores its model, which must exist.
const assistantBase = { role: 'assistant', api: 'openai-completions', provider: 'fake', model: 'fake-model' }
const usage = () => ({ input: 4, output: 200 + rand(800), cacheRead: 30000, cacheWrite: 500, totalTokens: 31000, cost: { input: 0, output: 0.02, cacheRead: 0.006, cacheWrite: 0.003, total: 0.029 } })

function bashOutput(i) {
  const out = []
  for (let l = 0; l < 120; l++) out.push(`ok   github.com/example/proj/pkg/${words[(i + l) % words.length]}\t0.${(l * 7) % 100}s  ${phrase(6)}`)
  return out.join('\n')
}

function code(i) {
  const lang = ['ts', 'go', 'python', 'rust', 'sql'][i % 5]
  const lines = []
  for (let l = 0; l < 60; l++) {
    switch (lang) {
      case 'ts':
        lines.push(`  const ${words[l % words.length]}${l} = await load("${phrase(2)}", { retries: ${l % 4}, timeout: ${l * 10} }) // ${phrase(3)}`)
        break
      case 'go':
        lines.push(`\tif err := s.${words[l % words.length]}(ctx, "${phrase(2)}", ${l}); err != nil { return fmt.Errorf("step ${l}: %w", err) }`)
        break
      case 'python':
        lines.push(`    ${words[l % words.length]}_${l} = [x * ${l} for x in range(${l + 3}) if x % 2]  # ${phrase(3)}`)
        break
      case 'rust':
        lines.push(`    let ${words[l % words.length]}_${l}: Vec<u32> = items.iter().map(|x| x * ${l}).collect(); // ${phrase(2)}`)
        break
      default:
        lines.push(`  SELECT id, name, ${words[l % words.length]} FROM t_${l} WHERE status = '${words[(l + 3) % words.length]}' AND n > ${l};`)
    }
  }
  return '```' + lang + '\n' + lines.join('\n') + '\n```'
}

const mermaid = (i) =>
  '```mermaid\nflowchart LR\n' + Array.from({ length: 8 }, (_, k) => `  n${i}_${k}[${words[(i + k) % words.length]}] --> n${i}_${k + 1}[${words[(i + k + 1) % words.length]}]`).join('\n') + '\n```'

// A small PNG, as a reply or a tool shows it: a colour gradient.
function png(seed) {
  const w = 96
  const h = 64
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3
      raw[o] = (x * 2 + seed * 37) & 255
      raw[o + 1] = (y * 4 + seed * 11) & 255
      raw[o + 2] = 160
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

function editDiff(i) {
  const out = []
  for (let l = 1; l <= 18; l++) {
    if (l % 6 === 3) {
      out.push(`-${l + i}|\treturn ${words[l % words.length]}(${l})`)
      out.push(`+${l + i}|\treturn ${words[(l + 1) % words.length]}(${l}, opts)`)
    } else out.push(` ${l + i}|\t${phrase(4)}`)
  }
  return out.join('\n')
}

/** A subagent's own transcript: many short steps. */
function subagentSession(id, steps) {
  const w = writer()
  w.message({ role: 'user', content: [{ type: 'text', text: `Investigate ${phrase(4)}.` }] })
  for (let s = 0; s < steps; s++) {
    const call = `sub-${id}-${s}`
    w.message({ ...assistantBase, content: [{ type: 'text', text: `Step ${s}: ${phrase(12)}.` }, { type: 'toolCall', id: call, name: 'bash', arguments: { command: `grep -rn ${words[s % words.length]} src` } }], stopReason: 'toolUse', usage: usage() })
    w.message({ role: 'toolResult', toolCallId: call, toolName: 'bash', isError: false, content: [{ type: 'text', text: bashOutput(s).split('\n').slice(0, 30).join('\n') }] })
  }
  w.message({ ...assistantBase, content: [{ type: 'text', text: `## Findings\n\n${phrase(40)}.\n\n${code(steps)}` }], stopReason: 'stop', usage: usage() })
  return w.lines.join('\n') + '\n'
}

const w = writer()
w.header({ title: `Long conversation (${exchanges} exchanges)`, titleSource: 'user' })
for (let i = 0; i < exchanges; i++) {
  w.message({ role: 'user', content: [{ type: 'text', text: `Exchange ${i}: look at the ${phrase(3)} and fix the ${phrase(2)}.` }] })

  const bash = `bash-${i}`
  w.message({
    ...assistantBase,
    content: [
      { type: 'thinking', thinking: `${phrase(30)}. ${phrase(20)}.` },
      { type: 'text', text: `I'll run the tests for ${phrase(2)} first.` },
      { type: 'toolCall', id: bash, name: 'bash', arguments: { command: `go test ./... -run ${words[i % words.length]}` } },
    ],
    stopReason: 'toolUse',
    usage: usage(),
  })
  w.message({ role: 'toolResult', toolCallId: bash, toolName: 'bash', isError: false, content: [{ type: 'text', text: bashOutput(i) }] })

  const edit = `edit-${i}`
  const path = `${cwd}/pkg/${words[i % words.length]}/${words[(i + 5) % words.length]}.go`
  w.message({ ...assistantBase, content: [{ type: 'toolCall', id: edit, name: 'edit', arguments: { input: `@@:open pkg/${words[i % words.length]}/${words[(i + 5) % words.length]}.go\n@@:find\n\treturn x\n@@:rep\n\treturn y\n` } }], stopReason: 'toolUse', usage: usage() })
  w.message({ role: 'toolResult', toolCallId: edit, toolName: 'edit', isError: false, content: [{ type: 'text', text: 'Edited.' }], details: { diff: editDiff(i), path, op: 'update', firstChangedLine: 3 } })

  if (i % 40 === 7) {
    const task = `task-${i}`
    const ids = [`${i}-0-Explore`, `${i}-1-Check`]
    w.message({ ...assistantBase, content: [{ type: 'toolCall', id: task, name: 'task', arguments: { context: 'ctx', tasks: ids.map((id) => ({ name: id, task: `Look into ${phrase(3)}` })) } }], stopReason: 'toolUse', usage: usage() })
    const progress = ids.map((id, index) => ({ id, agent: 'task', index, status: 'completed', task: `Look into ${phrase(3)}`, durationMs: 40000, cost: 0.4 }))
    const results = ids.map((id, index) => ({ id, agent: 'task', index, exitCode: 0, output: `Found ${phrase(6)}.`, durationMs: 40000 }))
    w.message({ role: 'toolResult', toolCallId: task, toolName: 'task', isError: false, content: [{ type: 'text', text: ids.map((id) => `<task-result id="${id}" status="completed">Found ${phrase(6)}.</task-result>`).join('\n') }], details: { progress, results, totalDurationMs: 40000 } })
    for (const id of ids) writeFileSync(join(artifacts, `${id}.jsonl`), subagentSession(id, 150))
  }

  if (i % 30 === 11) {
    const read = `read-${i}`
    w.message({ ...assistantBase, content: [{ type: 'toolCall', id: read, name: 'read', arguments: { path: `docs/shot-${i}.png` } }], stopReason: 'toolUse', usage: usage() })
    w.message({ role: 'toolResult', toolCallId: read, toolName: 'read', isError: false, content: [{ type: 'text', text: `Read image docs/shot-${i}.png` }, { type: 'image', mimeType: 'image/png', data: png(i) }] })
  }

  const parts = [
    `## ${phrase(3)}`,
    `${phrase(25)}. The **${phrase(2)}** now ${phrase(10)}, and \`${words[i % words.length]}()\` ${phrase(8)}.`,
    `- ${phrase(8)}\n- ${phrase(9)}\n- ${phrase(7)}`,
    `| step | state |\n|---|---|\n| ${phrase(2)} | done |\n| ${phrase(2)} | in progress |`,
    code(i),
  ]
  if (i % 25 === 3) parts.push(mermaid(i))
  if (i % 30 === 17) parts.push(`![chart ${i}](data:image/png;base64,${png(i)})`)
  parts.push(`${phrase(20)}.`)
  w.message({ ...assistantBase, content: [{ type: 'text', text: parts.join('\n\n') }], stopReason: 'stop', usage: usage() })
}

mkdirSync(sessionDir, { recursive: true })
writeFileSync(file, w.lines.join('\n') + '\n')
console.log(file)
