#!/usr/bin/env node
// Copies a saved omp session into a test agent folder as a session of its
// own, for looking at a real conversation in a debug pipa.
//
//   node scripts/copy-session.mjs <session.jsonl> <agent dir> <cwd>
//
// omp leases a session by its id across the whole machine, whatever the
// agent folder: a plain copy keeps the id, and while the debug pipa has it
// open, the omp that has the original open moves it to a new file (a fork of
// the real conversation). The copy gets a new id, no link to the original,
// and <cwd> (a throwaway folder) as its folder. Subagent transcripts are not
// copied. Prints the new file.
import { createReadStream, createWriteStream, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

const [source, agentDir, cwd] = process.argv.slice(2)
if (!source || !agentDir || !cwd) {
  console.error('usage: copy-session.mjs <session.jsonl> <agent dir> <cwd>')
  process.exit(2)
}

const id = randomUUID()
const dir = join(agentDir, 'sessions', 'copies')
mkdirSync(dir, { recursive: true })
const target = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}_${id}.jsonl`)
const out = createWriteStream(target)
let header = false
for await (const line of createInterface({ input: createReadStream(source), crlfDelay: Infinity })) {
  let text = line
  if (!header && line.startsWith('{"type":"session"')) {
    const { parentSession, continuationOf, ...session } = JSON.parse(line)
    text = JSON.stringify({ ...session, id, cwd: resolve(cwd) })
    header = true
  }
  if (!out.write(text + '\n')) await once(out, 'drain')
}
out.end()
await once(out, 'finish')
if (!header) {
  console.error(`${source}: no session header`)
  process.exit(1)
}
console.log(target)
