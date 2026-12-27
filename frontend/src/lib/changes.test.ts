import { describe, expect, it, vi } from 'vitest'
import { agentDiffs, carriedPaths, foldersLeft, groupByFolder, inRepo, listedPath, mergeRepos, parseUnified, touchedPaths, type ChangedFile, type NestedRepo } from './changes'
import { applyEvent, fromHistory, newTranscript, type Transcript } from './transcript'
import { history, recording, sessionMessages } from './__fixtures__/recordings'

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

describe('a conversation that left a folder', () => {
  const write = (id: string, path: string, timestamp: number) => [
    { role: 'assistant', timestamp, content: [{ type: 'toolCall', id, name: 'write', arguments: { path, content: 'x\n' } }] },
    { role: 'toolResult', timestamp: timestamp + 1, toolCallId: id, toolName: 'write', content: [], details: {} },
  ]
  const move = (fromCwd: string, cwd: string, timestamp: number) => ({ role: 'custom', customType: 'session-move', timestamp, details: { fromCwd, cwd } })

  it('has what the agent did there in the worktree it went to, wherever in the repository it was', () => {
    // From a folder inside the repository: omp goes to the top of the worktree.
    const t = fromHistory([...write('a', 'b.ts', 1), ...write('b', '/repo/top.ts', 3), ...write('c', '/tmp/out.ts', 5), move('/repo/sub', '/wt', 7), ...write('d', 'new.ts', 8), ...write('e', '/repo/sub/again.ts', 10)])
    const left = foldersLeft(t)
    expect([...touchedPaths([t], '/wt', left)]).toEqual(['/repo/sub/b.ts', '/repo/top.ts', '/tmp/out.ts', '/wt/new.ts', '/repo/sub/again.ts'])
    const files = ['sub/b.ts', 'top.ts', 'new.ts', 'sub/again.ts', 'out.ts'].map((p) => file(p))
    // Written in the folder left after leaving it: not carried.
    expect(carriedPaths([t], '/wt', left, files)).toEqual(['sub/b.ts', 'top.ts'])
    // And it is not listed as made out of the repository, unlike what was since.
    const at = listedPath({ root: '/wt', prefix: '' }, '/wt')
    expect([...agentDiffs([t], '/wt', (abs) => at(abs) === null, left).keys()]).toEqual(['/repo/sub/again.ts'])
  })

  it('keeps what is still in its folder', () => {
    const t = fromHistory([...write('a', 'b.ts', 1), move('/work/sub', '/work', 3)])
    expect([...agentDiffs([t], '/work', undefined, foldersLeft(t)).keys()]).toEqual(['/work/sub/b.ts'])
  })
})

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
    expect([...abs].map(listedPath({ root: 'C:\\repo', prefix: 'app' }, 'C:\\repo\\app'))).toEqual(['app/sub/a.ts', 'app/b.ts', 'other/c.ts', null])
  })

  // The call as omp wrote it to a session (paths moved under /work/proj): an edit of
  // three files, whose result names each in perFileResults and has no path of its own.
  it('come from each file of an edit of several files, reopened and live', () => {
    const want = [
      '/work/proj/frontend/src/lib/locales/en.ts',
      '/work/proj/frontend/src/lib/locales/pt-BR.ts',
      '/work/proj/frontend/src/components/ApprovalMenu.svelte',
    ]
    const messages = sessionMessages('multi-file-edit') as any[]
    expect([...touchedPaths([fromHistory(messages)], '/work/proj')]).toEqual(want)

    const call = messages[0].content[0]
    const result = messages[1]
    const live = newTranscript()
    applyEvent(live, { type: 'tool_execution_start', toolCallId: call.id, toolName: call.name, args: call.arguments })
    applyEvent(live, { type: 'tool_execution_end', toolCallId: call.id, toolName: call.name, result: { content: result.content, details: result.details } })
    expect([...touchedPaths([live], '/work/proj')]).toEqual(want)

    // A result without paths: the call's file sections name them.
    expect([...touchedPaths([run('edit', call.arguments, {})], '/work/proj')]).toEqual(want)
  })

  it('come from the other tools that write: a write, a move, an applied ast_edit, a resolved preview; not a discarded or failed one', () => {
    const abs = touchedPaths(
      [
        run('write', { path: 'w.ts', content: '' }, { resolvedPath: '/work/proj/w.ts' }),
        run('edit', { input: '' }, { path: '/work/proj/new.ts', sourcePath: '/work/proj/old.ts', move: '/work/proj/new.ts' }),
        run('ast_edit', { ops: [] }, { applied: true, files: ['src/a.ts'], cwd: '/work/proj' }),
        run('ast_edit', { ops: [] }, { applied: false, files: ['src/staged.ts'], cwd: '/work/proj' }),
        run('resolve', { action: 'apply' }, { action: 'apply', sourceToolName: 'ast_edit', sourceResultDetails: { applied: true, files: ['src/b.ts'] } }),
        run('resolve', { action: 'discard' }, { action: 'discard', sourceToolName: 'ast_edit' }),
        run('edit', { input: '[x.ts#AAAA]\n[bad.ts#BBBB]\n' }, { perFileResults: [{ path: '/work/proj/x.ts', diff: '' }, { path: '/work/proj/bad.ts', isError: true }] }),
      ],
      '/work/proj',
    )
    expect([...abs]).toEqual(['/work/proj/w.ts', '/work/proj/new.ts', '/work/proj/old.ts', '/work/proj/src/a.ts', '/work/proj/src/b.ts', '/work/proj/x.ts'])
  })

  it('reach the root through its real path when the folder is a link', () => {
    expect(['/real/repo/x.ts', '/link/y.ts', '/linked.ts'].map(listedPath({ root: '/real/repo', prefix: '' }, '/link'))).toEqual(['x.ts', 'y.ts', null])
    // Opened at a folder of it, through a link above the repository: the backend says where that leads.
    const deep = listedPath({ root: '/real/repo', prefix: 'web', links: { '/link/repo': '/real/repo' } }, '/link/repo/web')
    expect(['/link/repo/web/a.ts', '/link/repo/b.ts', '/real/repo/web/c.ts', '/link/other/d.ts'].map(deep)).toEqual(['web/a.ts', 'b.ts', 'web/c.ts', null])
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

  it('without git, an edit of several files gives each file its own diff', () => {
    const diffs = agentDiffs([fromHistory(sessionMessages('multi-file-edit'))], '/work/proj')
    expect([...diffs.keys()]).toEqual([
      '/work/proj/frontend/src/lib/locales/en.ts',
      '/work/proj/frontend/src/lib/locales/pt-BR.ts',
      '/work/proj/frontend/src/components/ApprovalMenu.svelte',
    ])
    for (const lines of diffs.values()) expect(lines.filter((l) => l.kind !== '@').map((l) => l.kind + l.text)).toEqual(['-  old', '+  // changed'])
  })
})

describe('a folder of several repositories', () => {
  it('lists their files as one, by path from the folder, each with its repository', () => {
    const list = mergeRepos(
      {
        repo: false,
        root: '',
        prefix: '',
        files: [],
        repos: [
          { dir: 'zpa', root: '/w/zpa', branch: 'main', files: [file('b.kt'), file('new.kt', { status: 'renamed', oldPath: 'old.kt' })] },
          { dir: 'a/cli', root: '/w/a/cli', branch: 'dev', files: [file('x.kt')] },
        ],
      },
      '/w',
    )
    expect(list).toMatchObject({ repo: true, nested: true, root: '/w', prefix: '' })
    expect(list.files.map((f) => [f.path, f.repo, f.oldPath])).toEqual([
      ['a/cli/x.kt', 'a/cli', undefined],
      ['zpa/b.kt', 'zpa', undefined],
      ['zpa/new.kt', 'zpa', 'zpa/old.kt'],
    ])
    expect(inRepo(list.files[2])).toEqual({ repo: 'zpa', path: 'new.kt' })
    expect(inRepo(file('top.go'))).toEqual({ repo: '', path: 'top.go' })
  })

  it('leave to git the agent\'s edits inside them, through the folder or their real root, Windows paths without case', () => {
    const repos = [
      { dir: 'zpa', root: 'C:\\w\\zpa', branch: 'main', files: [] },
      { dir: 'cli', root: 'C:\\real\\cli', branch: 'main', files: [] },
    ]
    const at = listedPath({ nested: true, root: 'C:\\w', prefix: '', repos }, 'C:\\w')
    expect(['C:/W/Zpa/a.kt', 'C:/real/cli/b.kt', 'C:/w/zpa-notes.md', 'C:/w/notes.md'].map(at)).toEqual(['zpa/a.kt', 'cli/b.kt', null, null])
  })

  it('do not take omp\'s own places for files', () => {
    const tr = run('write', { path: 'local://plan.md', content: 'x' })
    tr.tools.y = { id: 'y', name: 'write', args: { path: 'proc://bg_1/kill' }, status: 'done', result: { details: { proc: true } } }
    expect(touchedPaths([tr], '/w').size).toBe(0)
    expect(agentDiffs([tr], '/w').size).toBe(0)
    // Nor a plan by the path on disk its result names, as omp writes and edits it.
    expect(touchedPaths([replay('plan-mode')], '/work/proj').size).toBe(0)
    const plan = '/home/user/.omp/agent/sessions/-work-proj/2026-01-01T00-00-00-000Z_00000000-0000-7000-8000-000000000002/local/plan.md'
    expect(agentDiffs([run('edit', { input: '[local://plan.md#AAAA]\nCUT 1\n' }, { path: plan, diff: '-1|x' })], '/w').size).toBe(0)
  })
})

describe('repositories of added folders', () => {
  const other = (dir: string, files: ChangedFile[] = [], more: Partial<NestedRepo> = {}): NestedRepo => ({ dir, outside: true, root: dir, branch: 'main', files, ...more })

  it("are listed after the tab's own files, by absolute path", () => {
    const own = { repo: true, root: '/w', prefix: '', files: [file('src/a.ts')] }
    expect(mergeRepos(own, '/w')).toBe(own)
    const list = mergeRepos({ ...own, repos: [other('/srv/my lib', [file('src/a.ts')])] }, '/w')
    expect(list.nested).toBeUndefined()
    expect(list.files.map((f) => [f.path, inRepo(f)])).toEqual([
      ['/srv/my lib/src/a.ts', { repo: '/srv/my lib', path: 'src/a.ts' }],
      ['src/a.ts', { repo: '', path: 'src/a.ts' }],
    ])
  })

  it("have the agent's files in them, by the folder's own path or by a link's; of two that hold a file, the inner one", () => {
    const at = listedPath({ root: '/w/app', prefix: '', repos: [other('/srv/lib'), other('/w'), other('/w/app/inner')], links: { '/w/link': '/srv/lib' } }, '/w/app')
    expect(['/w/app/a', '/w/app/inner/a', '/w/b', '/srv/lib/c', '/w/link/c', '/srv/library/c'].map(at)).toEqual(['a', '/w/app/inner/a', '/w/b', '/srv/lib/c', '/srv/lib/c', null])
  })
})
