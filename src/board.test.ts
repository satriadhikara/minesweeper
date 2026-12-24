import { describe, expect, it } from 'bun:test'
import { Board, CELLS, MINES } from './board'

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

describe('Board', () => {
  it('always opens a clearing on the first cut', () => {
    for (let first = 0; first < CELLS; first++) {
      const b = new Board(seeded(first))
      const { opened, hit } = b.cut(first)
      expect(hit).toEqual([])
      expect(b.mines.size).toBe(MINES)
      expect(opened).toEqual(expect.arrayContaining([first, ...b.neighbors(first)]))
    }
  })

  it('loses when a mine is cut', () => {
    const b = new Board(seeded(1))
    b.cut(40)
    const mine = [...b.mines][0]
    expect(b.cut(mine)).toEqual({ opened: [], hit: [mine] })
    expect(b.status).toBe('lost')
  })

  it('wins once every safe plot is open, and flags the mines', () => {
    const b = new Board(seeded(2))
    b.cut(40)
    for (let i = 0; i < CELLS; i++) if (!b.mines.has(i)) b.cut(i)
    expect(b.status).toBe('won')
    expect(b.minesLeft).toBe(0)
  })

  it('never cuts a flagged plot', () => {
    const b = new Board(seeded(3))
    b.cut(40)
    const mine = [...b.mines][0]
    b.toggleFlag(mine)
    expect(b.cut(mine).hit).toEqual([])
    expect(b.status).toBe('live')
  })

  it('sweeps only when the flag count matches, and a wrong flag is fatal', () => {
    let tried = 0
    for (let seed = 0; seed < 40; seed++) {
      const b = new Board(seeded(seed))
      b.cut(40)
      const i = b.cells.findIndex(
        (c, n) => c === 'open' && b.count(n) === 1 &&
          b.neighbors(n).filter((m) => b.cells[m] === 'covered').length > 1,
      )
      if (i < 0) continue
      tried++
      expect(b.canSweep(i)).toBe(false)
      const covered = b.neighbors(i).filter((n) => b.cells[n] === 'covered')
      const mine = covered.find((n) => b.mines.has(n))!
      const safe = covered.find((n) => !b.mines.has(n))!
      const wrong = seed % 2 === 0
      b.toggleFlag(wrong ? safe : mine)
      const { hit } = b.sweep(i)
      expect(hit).toEqual(wrong ? [mine] : [])
      if (wrong) expect(b.status).toBe('lost')
    }
    expect(tried).toBeGreaterThan(5)
  })
})
