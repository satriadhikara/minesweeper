import { CELLS, COLS, ROWS, type Board } from './board'
import { clamp, type V3 } from './math'
import { HALF, PLOT } from './renderer'

export const EYE = 1.66
const RADIUS = 0.34

export const cellAt = (x: number, z: number) => {
  const c = Math.floor((x + HALF) / PLOT), r = Math.floor((z + HALF) / PLOT)
  return c < 0 || r < 0 || c >= COLS || r >= ROWS ? -1 : r * COLS + c
}
export const cellCenter = (i: number): V3 => [
  ((i % COLS) + 0.5) * PLOT - HALF, 0, (Math.floor(i / COLS) + 0.5) * PLOT - HALF,
]
export const signHeight = 0.62

/**
 * The plot a ray points at. Standing grass blocks the ray; open ground and signs
 * stop it too, so what you aim at is always what you see.
 */
export function aim(board: Board, from: V3, dir: V3, reach: number, top = 1.75, signRadius = 0.36): number {
  const step = 0.04
  for (let t = 0; t < reach; t += step) {
    const x = from[0] + dir[0] * t, y = from[1] + dir[1] * t, z = from[2] + dir[2] * t
    if (y > top) continue
    const i = cellAt(x, z)
    if (i < 0 || i >= CELLS) {
      if (y < 0) return -1
      continue
    }
    const here = cellAt(from[0], from[2])
    if (board.cells[i] !== 'open') {
      // A player standing in a flagged plot looks out through its grass.
      if (i !== here || y < 0.05) return i
      continue
    }
    if (y <= 0) return i
    if (board.count(i) > 0) {
      const c = cellCenter(i)
      if (Math.hypot(x - c[0], y - signHeight, z - c[2]) < signRadius) return i
    }
  }
  return -1
}

export class Player {
  pos: V3 = [0, 0, 0]
  vel: [number, number] = [0, 0]
  yaw = 0
  pitch = 0
  stride = 0

  /** Uncut grass is a wall. Open and flagged plots can be walked on. */
  private blocked(board: Board, x: number, z: number) {
    const here = cellAt(this.pos[0], this.pos[2])
    const i = cellAt(x, z)
    return i < 0 || (i !== here && board.cells[i] === 'covered')
  }

  update(board: Board, dt: number, move: [number, number], run: boolean) {
    const l = Math.hypot(...move)
    const speed = (run ? 5.4 : 3.5) * Math.min(1, l)
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw)
    const mx = l ? move[0] / l : 0, mz = l ? move[1] / l : 0
    const target = [(mx * c + mz * s) * speed, (-mx * s + mz * c) * speed]
    const k = 1 - Math.exp(-dt * 11)
    this.vel[0] += (target[0] - this.vel[0]) * k
    this.vel[1] += (target[1] - this.vel[1]) * k
    for (const axis of [0, 1] as const) {
      const d = this.vel[axis] * dt
      if (!d) continue
      const p: [number, number] = [this.pos[0], this.pos[2]]
      p[axis] += d
      const lead = Math.sign(d) * RADIUS
      const hit = [-0.8, 0, 0.8].some((side) => {
        const q: [number, number] = [...p]
        q[axis] += lead
        q[1 - axis] += side * RADIUS
        return this.blocked(board, q[0], q[1])
      })
      if (hit) this.vel[axis] = 0
      else this.pos[axis === 0 ? 0 : 2] = p[axis]
    }
    this.pos[0] = clamp(this.pos[0], -HALF + RADIUS, HALF - RADIUS)
    this.pos[2] = clamp(this.pos[2], -HALF + RADIUS, HALF - RADIUS)
    this.stride += Math.hypot(...this.vel) * dt
  }
}
