export const COLS = 9
export const ROWS = 9
export const MINES = 10
export const CELLS = COLS * ROWS

export type Cell = 'covered' | 'flagged' | 'open'
export type Status = 'ready' | 'live' | 'won' | 'lost'

/** Pure Minesweeper rules. Knows nothing about grass, scythes or rendering. */
export class Board {
  readonly cells: Cell[] = Array(CELLS).fill('covered')
  readonly mines = new Set<number>()
  status: Status = 'ready'

  constructor(private rng: () => number = Math.random) {}

  neighbors(i: number): number[] {
    const c = i % COLS
    const r = Math.floor(i / COLS)
    const out: number[] = []
    for (let y = Math.max(0, r - 1); y <= Math.min(ROWS - 1, r + 1); y++)
      for (let x = Math.max(0, c - 1); x <= Math.min(COLS - 1, c + 1); x++)
        if (x !== c || y !== r) out.push(y * COLS + x)
    return out
  }

  count(i: number): number {
    return this.neighbors(i).filter((n) => this.mines.has(n)).length
  }

  get minesLeft(): number {
    return MINES - this.cells.filter((c) => c === 'flagged').length
  }

  /** Cuts one plot. Returns the plots that opened, or the mine that was hit. */
  cut(i: number): { opened: number[]; hit: number[] } {
    if (this.over || this.cells[i] !== 'covered') return { opened: [], hit: [] }
    if (this.status === 'ready') this.plant(i)
    return this.open([i])
  }

  /** Cuts every unflagged neighbor of a number that has enough flags around it. */
  sweep(i: number): { opened: number[]; hit: number[] } {
    if (!this.canSweep(i)) return { opened: [], hit: [] }
    return this.open(this.neighbors(i).filter((n) => this.cells[n] === 'covered'))
  }

  canSweep(i: number): boolean {
    if (this.over || this.cells[i] !== 'open') return false
    const near = this.neighbors(i)
    const count = this.count(i)
    return (
      count > 0 &&
      near.filter((n) => this.cells[n] === 'flagged').length === count &&
      near.some((n) => this.cells[n] === 'covered')
    )
  }

  toggleFlag(i: number): boolean {
    if (this.status !== 'live' || this.cells[i] === 'open') return false
    this.cells[i] = this.cells[i] === 'flagged' ? 'covered' : 'flagged'
    return true
  }

  private get over() {
    return this.status === 'won' || this.status === 'lost'
  }

  /** Mines go down after the first pick, so that pick always opens a clearing. */
  private plant(first: number) {
    const safe = new Set([first, ...this.neighbors(first)])
    const pool = Array.from({ length: CELLS }, (_, i) => i).filter((i) => !safe.has(i))
    for (let k = 0; k < MINES; k++) {
      const j = k + Math.floor(this.rng() * (pool.length - k))
      ;[pool[k], pool[j]] = [pool[j], pool[k]]
      this.mines.add(pool[k])
    }
    this.status = 'live'
  }

  private open(starts: number[]) {
    const hit = starts.filter((i) => this.mines.has(i))
    const opened: number[] = []
    const queue = starts.filter((i) => !this.mines.has(i))
    while (queue.length) {
      const i = queue.shift()!
      if (this.cells[i] !== 'covered') continue
      this.cells[i] = 'open'
      opened.push(i)
      if (this.count(i) === 0) queue.push(...this.neighbors(i))
    }
    if (hit.length) this.status = 'lost'
    else if (this.cells.filter((c) => c === 'open').length === CELLS - MINES) {
      this.status = 'won'
      for (const m of this.mines) this.cells[m] = 'flagged'
    }
    return { opened, hit }
  }
}
