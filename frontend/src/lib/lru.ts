/**
 * A map that keeps its `limit` most recently used entries. Renders of a long
 * conversation (markdown, diagrams, images) go through one: scrolling back
 * to a message finds its HTML instead of parsing it again, and the oldest go
 * first rather than all at once.
 */
export class Lru<K, V> {
  private readonly map = new Map<K, V>()

  constructor(private readonly limit: number) {}

  get(key: K): V | undefined {
    const v = this.map.get(key)
    if (v !== undefined) {
      // Map keeps insertion order: moving the entry to the end marks it used.
      this.map.delete(key)
      this.map.set(key, v)
    }
    return v
  }

  set(key: K, value: V) {
    this.map.delete(key)
    this.map.set(key, value)
    if (this.map.size > this.limit) this.map.delete(this.map.keys().next().value!)
  }

  delete(key: K) {
    this.map.delete(key)
  }

  get size(): number {
    return this.map.size
  }
}
