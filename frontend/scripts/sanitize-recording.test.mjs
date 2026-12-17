import fs from 'node:fs'
import os from 'node:os'
import { describe, expect, test } from 'vitest'
import { leaks, sanitize } from './sanitize-recording.mjs'

const run = (records, opts = {}) =>
  sanitize(
    records.map((r) => JSON.stringify(r)),
    { home: '/nonexistent', user: 'ana.silva', host: 'ANA-LAPTOP', ...opts },
  )
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))

describe('sanitize', () => {
  test('Windows paths, user and host', () => {
    const [start, frame] = run(
      [
        { pipa: 'start', cwd: 'C:\\Users\\ana.silva\\src\\proj', agentDir: 'C:\\Users\\ana.silva\\.omp\\agent' },
        {
          type: 'x',
          a: 'C:\\Users\\ana.silva\\src\\proj\\cmd\\main.go',
          b: 'c:/users/ANA.SILVA/src/proj/x.go',
          c: 'C:\\Users\\ana.silva\\.omp\\agent\\sessions\\-src-proj\\f.jsonl',
          d: 'C:\\Users\\ana.silva\\Desktop\\notes.txt',
          e: 'built on ANA-LAPTOP by ana.silva',
        },
      ],
      { home: 'C:\\Users\\ana.silva' },
    )
    expect(start).toEqual({ pipa: 'start', cwd: '/work/proj', agentDir: '/home/user/.omp/agent' })
    expect(frame).toEqual({
      type: 'x',
      a: '/work/proj/cmd/main.go',
      b: '/work/proj/x.go',
      c: '/home/user/.omp/agent/sessions/-work-proj/f.jsonl',
      d: '/home/user/Desktop/notes.txt',
      e: 'built on host by user',
    })
  })

  test('POSIX paths stay case-sensitive', () => {
    const [, frame] = run(
      [
        { pipa: 'start', cwd: '/home/ana/proj', agentDir: '/home/ana/.omp/agent' },
        { a: '/home/ana/proj/a.go', b: '/home/ana/Proj/a.go', c: '/home/ana/.omp/agent/sessions/-home-ana-proj/s.jsonl' },
      ],
      { home: '/home/ana', user: 'ana' },
    )
    expect(frame).toEqual({ a: '/work/proj/a.go', b: '/home/user/Proj/a.go', c: '/home/user/.omp/agent/sessions/-work-proj/s.jsonl' })
  })

  test('named profiles lose their names, in paths and in text', () => {
    const [start, frame] = run(
      [
        {
          pipa: 'start',
          cwd: '/home/ana/proj',
          agentDir: '/home/ana/.omp/profiles/acme-corp/agent',
          profile: 'acme-corp',
          profiles: { '': '/home/ana/.omp/agent', 'acme-corp': '/home/ana/.omp/profiles/acme-corp/agent', personal: '/home/ana/.omp/profiles/personal/agent' },
        },
        {
          a: '/home/ana/.omp/profiles/acme-corp/agent/sessions/-home-ana-proj/s.jsonl',
          b: '/home/ana/.omp/profiles/personal/cache/x',
          c: '/home/ana/.omp/agent/models.yml',
          d: 'π-acme-corp in profile acme-corp; acme-corporate stays',
          profile: 'personal',
        },
      ],
      { home: '/home/ana', user: 'ana' },
    )
    expect(start).toEqual({
      pipa: 'start',
      cwd: '/work/proj',
      agentDir: '/home/user/.omp/profiles/profile-1/agent',
      profile: 'profile-1',
      profiles: { '': '/home/user/.omp/agent', 'profile-1': '/home/user/.omp/profiles/profile-1/agent', 'profile-2': '/home/user/.omp/profiles/profile-2/agent' },
    })
    expect(frame).toEqual({
      a: '/home/user/.omp/profiles/profile-1/agent/sessions/-work-proj/s.jsonl',
      b: '/home/user/.omp/profiles/profile-2/cache/x',
      c: '/home/user/.omp/agent/models.yml',
      d: 'π-profile-1 in profile profile-1; acme-corporate stays',
      profile: 'profile-2',
    })
  })

  test('drops the system prompt, environment and personal commands', () => {
    const [, resp, cmds] = run([
      { pipa: 'start', cwd: '/p', agentDir: '/a' },
      { pipa: 'response', command: 'get_state', data: { systemPrompt: 'secret', dumpTools: [1], model: { env: { PATH: '/x' }, id: 'm' } } },
      { type: 'available_commands_update', commands: [{ name: 'model', source: 'builtin' }, { name: 'skill:mine', source: 'skill' }] },
    ])
    expect(resp.data).toEqual({ model: { id: 'm' } })
    expect(cmds.commands).toEqual([{ name: 'model', source: 'builtin' }])
  })

  test('shifts timestamps and renumbers random IDs consistently', () => {
    const t0 = Date.UTC(2026, 11, 15, 18, 0, 0)
    const uuid = '01a27af6-3250-7450-9ef1-5aea77efe60d'
    const out = run([
      { pipa: 'start', cwd: '/p', agentDir: '/a' },
      { type: 'message_start', messageId: 'msg-1', message: { id: '46941576', timestamp: t0 + 500 } },
      { type: 'x', timestamp: '2026-12-15T18:00:01.000Z', sessionFile: `/a/sessions/-p/2026-12-15T18-00-00-000Z_${uuid}.jsonl`, sessionId: uuid },
      { type: 'extension_ui_request', id: '15f60ab7e0fd9a58' },
      { pipa: 'sent', command: 'extension_ui_response', params: { id: '15f60ab7e0fd9a58' } },
      { type: 'toolcall', id: 'call_bash_1797359995825123', parentId: '46941576' },
    ])
    expect(out[1].message.timestamp).toBe(Date.UTC(2026, 0, 1) + 500)
    expect(out[1].messageId).toBe('msg-1')
    expect(out[2].timestamp).toBe('2026-01-01T00:00:01.000Z')
    expect(out[2].sessionFile).toBe(`/home/user/.omp/agent/sessions/-work-proj/2026-01-01T00-00-00-000Z_${out[2].sessionId}.jsonl`)
    expect(out[2].sessionId).toMatch(/^00000000-0000-7000-8000-\d{12}$/)
    expect(out[3].id).not.toBe('15f60ab7e0fd9a58')
    expect(out[4].params.id).toBe(out[3].id)
    expect(out[5].id).toMatch(/^call_bash_\d+$/)
    expect(out[5].id).not.toContain('1797359995825123')
    expect(out[5].parentId).toBe(out[1].message.id)
  })

  test('image bytes are left alone', () => {
    const data = 'iVBORw0KGgoFelipeAAANSUhEUg=='
    const [, frame] = run(
      [
        { pipa: 'start', cwd: '/p', agentDir: '/a' },
        { type: 'message_start', message: { content: [{ type: 'text', text: 'from Felipe' }, { type: 'image', mimeType: 'image/png', data }] } },
      ],
      { user: 'felipe' },
    )
    expect(frame.message.content).toEqual([
      { type: 'text', text: 'from user' },
      { type: 'image', mimeType: 'image/png', data },
    ])
  })
})

describe('leaks', () => {
  const start = { pipa: 'start', cwd: '/work/proj' }
  const names = { user: 'ana', host: 'ana-laptop' }

  test('a sanitized recording has none', () => {
    expect(leaks([start, { type: 'x', path: '/home/user/.omp/agent', text: 'built on host by user', image: { type: 'image', data: 'xAnAx' } }], names)).toEqual([])
  })

  test('names what could identify the person who recorded it', () => {
    expect(
      leaks(
        [
          { pipa: 'start', cwd: '/home/ana/proj' },
          { a: '/home/bob/x', b: 'C:\\Users\\bob\\x', c: '/Users/bob/x', d: 'from ANA-LAPTOP', env: {}, commands: [{ name: 'deploy', source: 'skill' }] },
        ],
        names,
      ).sort(),
    ).toEqual(
      [
        'start cwd is /home/ana/proj, not /work/proj',
        'personal folder /home/ana',
        'personal folder /home/bob',
        'personal folder C:\\Users\\',
        'personal folder /Users/bob',
        'user or host name ana',
        'user or host name ana-laptop',
        'field env',
        'skill command deploy',
      ].sort(),
    )
  })
})

// Every committed fixture went through the sanitizer and nothing personal is left,
// for this machine's user and host too.
const fixtures = new URL('../src/lib/__fixtures__/', import.meta.url)
test.each(fs.readdirSync(fixtures).filter((f) => f.endsWith('.ndjson')))('fixture %s is safe to publish', (file) => {
  const records = fs
    .readFileSync(new URL(file, fixtures), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
  expect(leaks(records, { user: os.userInfo().username, host: os.hostname() })).toEqual([])
})
