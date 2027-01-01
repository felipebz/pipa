// What of a long list of rows is on the page: the ones in view with a margin, and
// those that have to stay wherever they are. Between them, gaps as tall as the rows
// left out. Those are all of the same height, but for the room some have above; one
// that grows (a text open under it) is always drawn, so its height is never guessed.

/** A row on the page, and the height of those left out since the one before it. */
export interface Drawn<Row> {
  row: Row
  /** its place in the whole list */
  at: number
  gap: number
}

/** Up to this many rows they are all drawn. */
export const DRAW_ALL = 200

export class RowWindow<Row> {
  /** how many of the rows before each place have room above; one more than the rows */
  private readonly spaced: Uint32Array

  constructor(
    private readonly rows: Row[],
    spaced: (row: Row) => boolean,
    /** the height of a row, and of the room above those that have it */
    private readonly height: number,
    private readonly room: number,
  ) {
    this.spaced = new Uint32Array(rows.length + 1)
    rows.forEach((r, i) => (this.spaced[i + 1] = this.spaced[i] + (spaced(r) ? 1 : 0)))
  }

  /** The height of the rows from a place up to another, without it. */
  between(from: number, to: number): number {
    return from >= to ? 0 : (to - from) * this.height + (this.spaced[to] - this.spaced[from]) * this.room
  }

  /** The place of the row that is y down the rows left out from a place up to another. */
  within(from: number, to: number, y: number): number {
    let low = from
    let high = to - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (this.between(from, mid) <= y) low = mid
      else high = mid - 1
    }
    return low
  }

  /** The rows to draw, those from a place up to another and the ones at kept; and the height left after the last. */
  draw(from: number, to: number, kept: Iterable<number>): { rows: Drawn<Row>[]; rest: number } {
    const count = this.rows.length
    if (count <= DRAW_ALL) return { rows: this.rows.map((row, at) => ({ row, at, gap: 0 })), rest: 0 }
    const places = new Set(kept)
    for (let at = Math.max(0, from); at < Math.min(to, count); at++) places.add(at)
    let next = 0
    const rows = [...places]
      .sort((a, b) => a - b)
      .map((at) => {
        const gap = this.between(next, at)
        next = at + 1
        return { row: this.rows[at], at, gap }
      })
    return { rows, rest: this.between(next, count) }
  }
}
