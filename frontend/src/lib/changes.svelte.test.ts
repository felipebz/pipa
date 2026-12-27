import { expect, test, vi } from 'vitest'
import { svc } from './bridge'
import type { ChangedFile, ChangeList, NestedRepo } from './changes'
import { ChangeTracker } from './changes.svelte'

vi.mock('./bridge', () => ({ svc: { Changes: vi.fn() }, errorText: String }))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, has: () => false, i18n: { locale: 'en' } }))

const file = (path: string, stamp = '1:1', more: Partial<ChangedFile> = {}): ChangedFile => ({ path, status: 'modified', staged: false, unstaged: true, added: 1, deleted: 0, binary: false, stamp, ...more })
const repo = (dir: string, ...files: ChangedFile[]): NestedRepo => ({ dir, outside: true, root: dir, branch: 'main', files })

/** A tab at /w, in a repository, whose reads answer with what the test sets. */
function tracker() {
  const now = { files: [] as ChangedFile[], repos: [] as NestedRepo[], dirs: [] as string[], working: false }
  vi.mocked(svc.Changes).mockReset()
  vi.mocked(svc.Changes).mockImplementation((async () => ({ repo: true, root: '/w', prefix: '', files: now.files, repos: now.repos }) satisfies ChangeList) as unknown as typeof svc.Changes)
  const changes = new ChangeTracker({ id: 't', cwd: () => '/w', working: () => now.working, dormant: () => false, transcripts: () => [], dirs: () => now.dirs })
  const tool = (type: 'start' | 'end') => changes.toolFrame({ type: `tool_execution_${type}`, toolCallId: 'b', toolName: 'bash', args: { command: 'make' } }, '')
  const marks = () => ({ tools: [...changes.toolWritten.keys()], reply: [...changes.replyWritten] })
  return { now, changes, tool, marks }
}

test("a folder added while the agent works brings changes that are not its own; what a tool changes there afterwards is", async () => {
  const { now, changes, tool, marks } = tracker()
  await changes.read()
  now.working = true
  tool('start')
  await vi.waitFor(() => expect(changes.status).not.toBeNull())
  // The folder comes with a file changed long ago, and the tool writes one in the tab's own repository.
  now.dirs = ['/lib']
  now.files = [file('own.txt')]
  now.repos = [repo('/lib', file('old.txt'))]
  await changes.read()
  expect(svc.Changes).toHaveBeenLastCalledWith('t', ['/lib'])
  expect(marks()).toEqual({ tools: ['own.txt'], reply: [] })
  now.repos = [repo('/lib', file('new.txt'), file('old.txt'))]
  await changes.read()
  expect(marks()).toEqual({ tools: ['own.txt', '/lib/new.txt'], reply: [] })
  // The filter follows.
  changes.touchedOnly = true
  expect(changes.shown.map((f) => f.path)).toEqual(['/lib/new.txt', 'own.txt'])
})

test('nor does a folder removed: a repository it hid in the tab\'s shows again, written by nobody', async () => {
  const { now, changes, marks } = tracker()
  now.dirs = ['/w/inner']
  now.repos = [repo('/w/inner', file('a.txt'))]
  await changes.read()
  now.working = true
  now.dirs = []
  now.repos = []
  now.files = [file('inner', '1:1', { status: 'untracked', nested: true })]
  await changes.read()
  expect(marks()).toEqual({ tools: [], reply: [] })
  // A read with the same folders tells again.
  now.files = [...now.files, file('b.txt')]
  await changes.read()
  expect(marks()).toEqual({ tools: [], reply: ['b.txt'] })
})
