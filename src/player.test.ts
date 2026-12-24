import { describe, expect, it, mock } from 'bun:test'

mock.module('./renderer', () => ({ PLOT: 2.2, HALF: 9.9 }))
const { Player, aim, cellAt, cellCenter, EYE } = await import('./player')
const { Board } = await import('./board')

function field(open: number[], flagged: number[] = []) {
  const b = new Board()
  b.status = 'live'
  for (const i of open) b.cells[i] = 'open'
  for (const i of flagged) b.cells[i] = 'flagged'
  return b
}
const walk = (b: InstanceType<typeof Board>, p: InstanceType<typeof Player>, move: [number, number], seconds: number) => {
  for (let i = 0; i < seconds * 60; i++) p.update(b, 1 / 60, move, false)
}

describe('walking', () => {
  it('stops at uncut grass but passes through flagged plots', () => {
    const p = new Player()
    p.pos = cellCenter(40)
    walk(field([40]), p, [0, -1], 3)
    expect(cellAt(p.pos[0], p.pos[2])).toBe(40)
    walk(field([40, 22], [31]), p, [0, -1], 1.4)
    expect(cellAt(p.pos[0], p.pos[2])).toBe(22)
  })
  it('never leaves the field', () => {
    const p = new Player()
    p.pos = cellCenter(0)
    walk(field([0]), p, [-1, -1], 3)
    expect(cellAt(p.pos[0], p.pos[2])).toBe(0)
  })
  it('can walk out of a plot that was unflagged under the player', () => {
    const p = new Player()
    p.pos = cellCenter(31)
    walk(field([40]), p, [0, 1], 1)
    expect(cellAt(p.pos[0], p.pos[2])).toBe(40)
  })
})

describe('aiming', () => {
  const eye = (i: number) => { const c = cellCenter(i); return [c[0], EYE, c[2]] as [number, number, number] }
  it('hits the wall of grass ahead', () => {
    expect(aim(field([40]), eye(40), [0, 0, -1], 4)).toBe(31)
  })
  it('hits the ground at the feet when looking down', () => {
    expect(aim(field([40]), eye(40), [0, -1, 0], 4)).toBe(40)
  })
  it('looks out through the flagged plot the player stands in', () => {
    expect(aim(field([40], [31]), eye(31), [0, 0, -1], 4)).toBe(22)
  })
  it('gives up beyond reach', () => {
    expect(aim(field([40, 31, 22, 13]), eye(40), [0, 0, -1], 3)).toBe(-1)
  })
})
