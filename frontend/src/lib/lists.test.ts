import { beforeEach, expect, test, vi } from 'vitest'

const go = vi.hoisted(() => ({
  svc: {
    Sessions: vi.fn(),
    RecentProjects: vi.fn(),
    Profiles: vi.fn(),
    RenameSession: vi.fn(async () => ''),
    DeleteSessions: vi.fn(async () => {}),
    SessionsTrashable: vi.fn(async () => true),
  },
}))
vi.mock('./bridge', () => ({ svc: go.svc, errorText: (e: unknown) => String((e as Error).message ?? e) }))

import { Lists } from './lists.svelte'

const conv = (file: string) => ({ file, cwd: '/p', title: file })

beforeEach(() => {
  go.svc.Sessions.mockReset().mockResolvedValue([conv('/s/a.jsonl')])
  go.svc.RecentProjects.mockReset().mockResolvedValue([{ dir: '/p', profile: '' }])
  go.svc.Profiles.mockReset().mockResolvedValue([{ name: 'work' }])
  go.svc.RenameSession.mockClear()
  go.svc.DeleteSessions.mockClear()
})

test('recent folders and profiles that fail to read come back empty; the conversations keep the last read', async () => {
  const lists = new Lists()
  await lists.refresh()
  go.svc.Sessions.mockRejectedValue(new Error('permission denied'))
  go.svc.RecentProjects.mockRejectedValue(new Error('gone'))
  go.svc.Profiles.mockRejectedValue(new Error('gone'))
  await lists.refresh()
  expect(lists.sessions.map((s) => s.file)).toEqual(['/s/a.jsonl'])
  expect(lists.error).toBe('permission denied')
  expect(lists.recent).toEqual([])
  expect(lists.profiles).toEqual([])
})

test('a rename or a delete reads the lists again; a delete takes the branches folded into the row, to the trash or for good', async () => {
  const lists = new Lists()
  go.svc.Sessions.mockResolvedValueOnce([conv('/s/a.jsonl')]).mockResolvedValueOnce([conv('/s/b.jsonl')]).mockResolvedValueOnce([])
  await lists.renameSession(conv('/s/a.jsonl'), 'New name')
  expect(go.svc.RenameSession).toHaveBeenCalledWith('/s/a.jsonl', 'New name')
  expect(lists.sessions.map((s) => s.file)).toEqual(['/s/a.jsonl'])

  const row = { ...conv('/s/a.jsonl'), family: ['/s/a-1.jsonl'] }
  // The trash has to take every file of the row.
  expect(await lists.canTrash(row)).toBe(true)
  expect(go.svc.SessionsTrashable).toHaveBeenCalledWith(['/s/a.jsonl', '/s/a-1.jsonl'])
  await lists.deleteSession(row, false)
  expect(go.svc.DeleteSessions).toHaveBeenCalledWith(['/s/a.jsonl', '/s/a-1.jsonl'], false)
  expect(lists.sessions.map((s) => s.file)).toEqual(['/s/b.jsonl'])
  await lists.deleteSession(conv('/s/b.jsonl'), true)
  expect(go.svc.DeleteSessions).toHaveBeenLastCalledWith(['/s/b.jsonl'], true)
})
