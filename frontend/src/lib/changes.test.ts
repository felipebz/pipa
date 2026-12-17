import { describe, expect, it, vi } from 'vitest'
import { agentDiffs, groupByFolder, parseUnified, repoPaths, touchedPaths, type ChangedFile } from './changes'
import { applyEvent, fromHistory, newTranscript, type Transcript } from './transcript'
import { history, recording } from './__fixtures__/recordings'

vi.mock('./i18n.svelte', () => ({ t: (key: string) => key }))

function replay(name: string): Transcript {
  const t = newTranscript()
  for (const l of recording(name)) if (!l.pipa) applyEvent(t, l)
  return t
}

const file = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  status: 'modified',
  staged: false,
  unstaged: true,
  added: 1,
  deleted: 0,
  binary: false,
  stamp: '',
  ...more,
})

function run(name: string, args: Record<string, unknown>, details?: Record<string, unknown>, status: 'done' | 'error' = 'done'): Transcript {
  const t = newTranscript()
  t.tools.x = { id: 'x', name, args, status, result: details ? { details } : undefined }
  return t
}

describe('files the agent touched', () => {
  it('come from the write and edit of a recording, live and reopened', () => {
    expect([...touchedPaths([replay('write-edit')], '/work/proj')]).toEqual(['/work/proj/hello.go'])
    expect([...touchedPaths([fromHistory(history('reopen-edit'))], '/work/proj')]).toEqual(['/work/proj/hello.go'])
    // The recording's bash run changed nothing the panel can name.
    expect(touchedPaths([replay('bash')], '/work/proj').size).toBe(0)
  })

  it('map to repository paths through the folder or the root, Windows paths without case', () => {
    const abs = touchedPaths(
      [
        run('edit', { input: '@@:open sub\\a.ts\n@@:find\nx\n' }),
        run('write', { path: 'C:\\Repo\\App\\b.ts' }),
        run('write', { path: '../other/c.ts' }),
        run('write', { path: 'C:\\Elsewhere\\d.ts' }),
        run('edit', { path: 'failed.ts' }, undefined, 'error'),
      ],
      'C:\\repo\\app',
    )
    expect([...abs]).toEqual(['C:/repo/app/sub/a.ts', 'C:/Repo/App/b.ts', 'C:/repo/other/c.ts', 'C:/Elsewhere/d.ts'])
    expect([...repoPaths(abs, { root: 'C:\\repo', prefix: 'app' }, 'C:\\repo\\app')]).toEqual(['app/sub/a.ts', 'app/b.ts', 'other/c.ts'])
  })

  it('reach the root through its real path when the folder is a link', () => {
    const abs = new Set(['/real/repo/x.ts', '/link/y.ts'])
    expect([...repoPaths(abs, { root: '/real/repo', prefix: '' }, '/link')]).toEqual(['x.ts', 'y.ts'])
  })
})

describe('changes', () => {
  it('group by folder, in path order', () => {
    const groups = groupByFolder([file('src/b.ts'), file('README.md'), file('src/a.ts'), file('src/lib/c.ts')])
    expect(groups.map((g) => [g.dir, g.files.map((f) => f.path)])).toEqual([
      ['', ['README.md']],
      ['src', ['src/a.ts', 'src/b.ts']],
      ['src/lib', ['src/lib/c.ts']],
    ])
  })

  it('parse a unified diff with numbers, renames, CRLF and no final newline', () => {
    const diff = [
      'diff --git a/old.txt b/new.txt',
      'similarity index 80%',
      'rename from old.txt',
      'rename to new.txt',
      'index 1..2 100644',
      '--- a/old.txt',
      '+++ b/new.txt',
      '@@ -3,3 +3,3 @@ func x() {',
      ' keep\r',
      '-was\r',
      '+is\r',
      ' end',
      '\\ No newline at end of file',
      '',
    ].join('\n')
    expect(parseUnified(diff)).toEqual([
      { kind: '@', num: '', text: 'rename from old.txt' },
      { kind: '@', num: '', text: 'rename to new.txt' },
      { kind: '@', num: '', text: '@@ -3,3 +3,3 @@ func x() {' },
      { kind: ' ', num: '3', text: 'keep' },
      { kind: '-', num: '4', text: 'was' },
      { kind: '+', num: '4', text: 'is' },
      { kind: ' ', num: '5', text: 'end' },
    ])
  })

  it('without git, add up the cards: the write, then the edit', () => {
    const diffs = agentDiffs([replay('write-edit')], '/work/proj')
    const lines = diffs.get('/work/proj/hello.go')!
    expect(lines.filter((l) => l.kind === '@').map((l) => l.text)).toEqual(['write', 'edit'])
    expect(lines.filter((l) => l.kind === '-').map((l) => l.text)).toEqual(['\treturn "hello"'])
    expect(lines.filter((l) => l.kind === '+').map((l) => l.text)).toContain('\treturn "hello, world"')
  })
})
