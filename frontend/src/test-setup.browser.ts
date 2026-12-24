// A storage of its own for each file of the layout tests. The files a worker
// runs one after the other share a browser context, and the browser's storage
// with it: a width one left would show in the next.
class MemoryStorage implements Storage {
  [name: string]: any
  #items = new Map<string, string>()

  get length() {
    return this.#items.size
  }
  key(index: number) {
    return [...this.#items.keys()][index] ?? null
  }
  getItem(key: string) {
    return this.#items.get(String(key)) ?? null
  }
  setItem(key: string, value: string) {
    this.#items.set(String(key), String(value))
  }
  removeItem(key: string) {
    this.#items.delete(String(key))
  }
  clear() {
    this.#items.clear()
  }
}

Object.defineProperty(window, 'localStorage', { value: new MemoryStorage(), configurable: true })
