import { describe, expect, test, vi } from 'vitest'

vi.mock('./bridge', () => ({ svc: {}, errorText: String }))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => false, i18n: { locale: 'en' } }))

import { targetOf } from './open'

/** Where omp keeps local:// on disk. */
const LOCAL = '/home/u/.omp/agent/sessions/-w/2026-01-01T00-00-00-000Z_00000000-0000-7000-8000-000000000002/local/plan.md'

describe('a web page', () => {
  test.each([
    ['https://github.com/a/b', 'https://github.com/a/b'],
    ['https://example.com/a.txt:10-20', 'https://example.com/a.txt'],
    ['https://example.com/a.txt:5-9,20', 'https://example.com/a.txt'],
    ['https://example.com/a.txt:raw', 'https://example.com/a.txt'],
    ['https://example.com/a.txt:2-4:raw', 'https://example.com/a.txt'],
    ['https://example.com/a.txt:raw:2-4', 'https://example.com/a.txt'],
    ['https://example.com:raw', 'https://example.com'],
    ['https://example.com:10-20', 'https://example.com'],
    // A port is not a line, with a path after it or not.
    ['http://localhost:5173/', 'http://localhost:5173/'],
    ['http://localhost:5173', 'http://localhost:5173'],
    ['http://localhost:5173/:10-20', 'http://localhost:5173/'],
    ['http://localhost:5173:10-20', 'http://localhost:5173'],
    ['http://localhost:5173/a.ts:50', 'http://localhost:5173/a.ts'],
    ['http://[::1]:5173/a.ts:50', 'http://[::1]:5173/a.ts'],
    ['http://[::1]:5173', 'http://[::1]:5173'],
    // omp reads these as pages too.
    ['https:/github.com/a/b', 'https://github.com/a/b'],
    ['HTTPS://github.com/a/b', 'https://github.com/a/b'],
  ])('%s, before its result', (address, page) => {
    expect(targetOf('read', address)).toEqual({ page })
  })

  test('is the one the result names, once there is one', () => {
    // omp takes this as line 5173 of http://localhost, and says so.
    expect(targetOf('read', 'http://localhost:5173', { kind: 'url', url: 'http://localhost' })).toEqual({ page: 'http://localhost' })
    // A page whose address does end like a selector.
    expect(targetOf('read', 'https://example.com/a:50', { kind: 'url', url: 'https://example.com/a:50' })).toEqual({ page: 'https://example.com/a:50' })
    expect(targetOf('read', 'www.example.com', { kind: 'url', url: 'https://www.example.com' })).toEqual({ page: 'https://www.example.com' })
  })
})

describe("one of omp's own places", () => {
  test('leads to the file its result names', () => {
    expect(targetOf('read', 'local://plan.md:3-4', { resolvedPath: LOCAL })).toEqual({ file: LOCAL })
    expect(targetOf('write', 'local://plan.md', { resolvedPath: LOCAL })).toEqual({ file: LOCAL })
    // An edit names it in path.
    expect(targetOf('edit', 'local://plan.md', { op: 'update', path: LOCAL })).toEqual({ file: LOCAL })
    expect(targetOf('read', 'skill://demo', { resolvedPath: 'C:\\Users\\u\\skills\\demo\\SKILL.md' })).toEqual({ file: 'C:\\Users\\u\\skills\\demo\\SKILL.md' })
  })

  test.each(['read', 'write', 'edit'])('leads nowhere without one: %s', (tool) => {
    expect(targetOf(tool, 'local://plan.md')).toBeNull()
    expect(targetOf(tool, 'issue://12', { contentType: 'text/markdown' })).toBeNull()
    expect(targetOf(tool, 'issue://12', { resolvedPath: 'issue://12', path: 'issue://12' })).toBeNull()
  })
})

describe('a file', () => {
  test.each([
    ['src/a.go:50-60', 'src/a.go'],
    ['C:\\src\\a.go:50-60', 'C:\\src\\a.go'],
    ['C:/src/a.go:raw', 'C:/src/a.go'],
    ['C:/src/a.go', 'C:/src/a.go'],
    ['file:///w/a.go:5', 'file:///w/a.go'],
    // A folder that only looks like a page.
    ['http/a.go', 'http/a.go'],
  ])('read: %s', (address, file) => {
    expect(targetOf('read', address)).toEqual({ file })
  })

  test('only a read takes a line selector', () => {
    expect(targetOf('write', 'a:50')).toEqual({ file: 'a:50' })
    expect(targetOf('edit', 'C:/src/a.go', { path: 'C:/src/a.go' })).toEqual({ file: 'C:/src/a.go' })
  })
})
