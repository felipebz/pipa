// @vitest-environment happy-dom
import { expect, test } from 'vitest'
import type { GitRefs } from './bridge'
import { gitHits } from './gitRefs.svelte'

const refs = (more: Partial<GitRefs> = {}): GitRefs => ({
  repo: true,
  uncommitted: 3,
  staged: 1,
  base: 'main',
  branches: ['feature/x', 'main'],
  commits: [
    { sha: 'abc1234', title: 'Fix: ação do parser' },
    { sha: 'def5678', title: 'Main loop' },
  ],
  ...more,
})
const urls = (q: string, r = refs()) => gitHits(r, q).list.map((h) => h.url)

test('the changes, then the branches, then the commits; what there is none of is left out', () => {
  expect(urls('')).toEqual(['git://diff', 'git://diff/staged', 'git://diff/main', 'git://branch/feature/x', 'git://branch/main', 'git://commit/abc1234', 'git://commit/def5678'])
  expect(gitHits(refs(), '').list.slice(0, 3).map((h) => [h.name, h.count])).toEqual([['Uncommitted changes', 3], ['Staged changes', 1], ['Changes since main', undefined]])
  expect(urls('', refs({ staged: 0, base: '' }))).not.toContain('git://diff/staged')
  expect(urls('', { repo: true, uncommitted: 0, staged: 0, base: '', branches: [], commits: [] })).toEqual([])
})

test('every word typed is in the name of the branch, in the title or hash of the commit, or in the line of the changes', () => {
  expect(urls('FEAT')).toEqual(['git://branch/feature/x'])
  expect(urls('parser acao')).toEqual(['git://commit/abc1234'])
  expect(urls('def5')).toEqual(['git://commit/def5678'])
  expect(urls('since main')).toEqual(['git://diff/main'])
  expect(urls('main')).toEqual(['git://diff/main', 'git://branch/main', 'git://commit/def5678'])
  expect(gitHits(refs({ branches: Array.from({ length: 80 }, (_, i) => `b${i}`) }), 'b').total).toBeGreaterThanOrEqual(80)
  expect(urls('b', refs({ branches: Array.from({ length: 80 }, (_, i) => `b${i}`) })).filter((u) => u.startsWith('git://branch/'))).toHaveLength(50)
})
