import { describe, expect, test } from 'vitest'
import { Lru } from './lru'

describe('Lru', () => {
  test('drops the least recently used entry, not everything', () => {
    const c = new Lru<string, number>(3)
    c.set('a', 1)
    c.set('b', 2)
    c.set('c', 3)
    expect(c.get('a')).toBe(1) // a is now the most recent
    c.set('d', 4)
    expect(c.get('b')).toBeUndefined()
    expect([c.get('a'), c.get('c'), c.get('d')]).toEqual([1, 3, 4])
    expect(c.size).toBe(3)
  })

  test('keeps a null value apart from a missing one', () => {
    const c = new Lru<string, string | null>(2)
    c.set('bad diagram', null)
    expect(c.get('bad diagram')).toBeNull()
    expect(c.get('unknown')).toBeUndefined()
  })
})
