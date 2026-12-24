import { add, clamp, cross, dot, len, lerp, mix3, mul, norm, sub, type M4, type V3 } from './math'

/** Longest step that keeps the cloth stable. */
export const STEP = 1 / 120
const G = 9.81
/** Flag dimensions in meters. `BURIED` is how deep the foot sinks into the soil. */
export const POLE = 2.7
export const BURIED = 0.2
export const CLOTH_W = 14
export const CLOTH_H = 8
export const CLOTH_POINTS = (CLOTH_W + 1) * (CLOTH_H + 1)
const WIDTH = 0.98
const HEIGHT = 0.64

export type Ground = (x: number, z: number) => number
/** Air velocity at a point. */
export type Air = (p: V3) => V3

/**
 * Threads that hold the cloth together: pairs of offsets into the positions, with
 * rest length and stiffness alongside. Diagonals are softer, so the cloth can shear.
 */
const pairs: number[] = []
const rests: number[] = []
for (let r = 0; r <= CLOTH_H; r++)
  for (let c = 0; c <= CLOTH_W; c++) {
    const sx = WIDTH / CLOTH_W, sy = HEIGHT / CLOTH_H, sd = Math.hypot(sx, sy)
    const i = (r * (CLOTH_W + 1) + c) * 3, down = (CLOTH_W + 1) * 3
    const link = (a: number, b: number, rest: number, stiff: number) => {
      pairs.push(a, b)
      rests.push(rest, stiff)
    }
    if (c < CLOTH_W) link(i, i + 3, sx, 1)
    if (r < CLOTH_H && c) link(i, i + down, sy, 1)
    if (r < CLOTH_H && c < CLOTH_W) {
      link(i, i + down + 3, sd, 0.5)
      link(i + down, i + 3, sd, 0.5)
    }
  }
const LINKS = new Uint16Array(pairs), LINK_REST = new Float64Array(rests)

/**
 * A flag: a rigid pole (two linked masses) with a sheet of linked masses for the
 * cloth. Positions are integrated with Verlet steps, so momentum carries over from
 * hand, to flight, to impact without any scripted animation.
 */
export class FlagBody {
  state: 'held' | 'air' | 'stuck' | 'loose' = 'held'
  foot: V3
  top: V3
  cloth = new Float32Array(CLOTH_POINTS * 3)
  age = 0
  private footV: V3 = [0, 0, 0]
  private topV: V3 = [0, 0, 0]
  private last = new Float32Array(CLOTH_POINTS * 3)
  /** Length of the previous step, which turns `last` into a velocity. */
  private h = STEP
  private goal: { foot: V3; top: V3 } | null = null
  private landing = { at: 0, center: [0, 0, 0] as V3 }

  constructor(foot: V3, top: V3, stream: V3) {
    this.foot = foot
    this.top = top
    for (let r = 0; r <= CLOTH_H; r++)
      for (let c = 0; c <= CLOTH_W; c++) {
        const p = add(this.hoist(r), mul(stream, (c / CLOTH_W) * WIDTH))
        this.cloth.set(p, (r * (CLOTH_W + 1) + c) * 3)
      }
    this.last.set(this.cloth)
  }

  /** Where row `r` of the cloth is tied to the pole. */
  private hoist(r: number): V3 {
    return mix3(this.top, this.foot, (0.05 + (r / CLOTH_H) * HEIGHT) / POLE)
  }

  /** Moves the pole by hand. Call once per frame, before stepping. */
  hold(foot: V3, top: V3) {
    this.state = 'held'
    this.goal = { foot, top }
  }

  /**
   * Lets go. Solves the throw so that, under gravity, the pole's center follows a
   * ballistic arc and the pole spins just enough to arrive foot first at `center`.
   */
  launch(center: V3) {
    const dir0 = norm(sub(this.top, this.foot))
    const flatD = Math.hypot(center[0] - this.foot[0], center[2] - this.foot[2])
    const T = clamp(flatD / 7.5, 0.13, 0.42)
    const ahead = norm([center[0] - this.foot[0], 0, center[2] - this.foot[2]])
    const dir1 = norm([ahead[0] * 0.05, 1, ahead[2] * 0.05])
    const c0 = add(this.foot, mul(dir0, POLE / 2))
    const c1 = add([center[0], center[1] - BURIED, center[2]], mul(dir1, POLE / 2))
    const v = mul(sub(c1, c0), 1 / T)
    v[1] += 0.5 * G * T
    const axis = cross(dir0, dir1)
    const angle = Math.atan2(len(axis), dot(dir0, dir1))
    const spin = mul(norm(axis), angle / T)
    const edge = cross(spin, mul(dir0, POLE / 2))
    this.state = 'air'
    this.age = 0
    this.footV = sub(v, edge)
    this.topV = add(v, edge)
    this.landing = { at: T, center }
  }

  /** Falls from the sky and sticks. */
  drop(height: number) {
    const c: V3 = [this.foot[0], this.foot[1] + BURIED, this.foot[2]]
    this.foot = add(this.foot, [0, height, 0])
    this.top = add(this.top, [0, height, 0])
    for (let i = 1; i < this.cloth.length; i += 3) this.cloth[i] += height
    this.last.set(this.cloth)
    this.state = 'air'
    this.age = 0
    this.footV = [0, 0, 0]
    this.topV = [0.25, 0, 0.15]
    this.landing = { at: Math.sqrt((2 * height) / G), center: c }
  }

  /** A blast wave. Up close it tears the pole out of the ground. */
  blast(from: V3, power: number) {
    const mid = mix3(this.foot, this.top, 0.5)
    const flat: V3 = [mid[0] - from[0], 0, mid[2] - from[2]]
    // A flag that already flew up is mostly out of reach.
    const d = Math.hypot(len(flat), Math.max(0, this.foot[1] - from[1] - 0.6))
    const away = len(flat) > 0.05 ? norm(flat) : ([0.6, 0, 0.8] as V3)
    const push = Math.min(12, power / (d + 0.6))
    if (this.state === 'held') return
    if (d < 2.7) {
      if (this.state === 'stuck') this.foot = add(this.foot, [0, BURIED + 0.05, 0])
      this.state = 'loose'
      this.footV = add(this.footV, add(mul(away, push * 0.2), [0, 4 + push * 0.45, 0]))
      this.topV = add(this.topV, add(mul(away, push * 0.55), [0, 3.5 + push * 0.25, 0]))
    } else this.topV = add(this.topV, mul(away, push * 1.15))
    for (let i = 0; i < CLOTH_POINTS; i++) for (let k = 0; k < 3; k++) this.last[i * 3 + k] -= away[k] * push * 0.9 * this.h
  }

  /** Comes loose and topples, with a nudge sideways. */
  topple(dir: V3) {
    if (this.state === 'stuck') this.foot = add(this.foot, [0, BURIED + 0.02, 0])
    this.state = 'loose'
    this.topV = add(this.topV, dir)
  }

  /** Advances by `h` seconds. A hand-held pole reaches its goal after `left` more steps. */
  step(air: Air, ground: Ground, h = STEP, left = 1) {
    this.age += h
    if (this.state === 'held' && this.goal) {
      const k = 1 / left
      const f = mix3(this.foot, this.goal.foot, k), t = mix3(this.top, this.goal.top, k)
      this.footV = mul(sub(f, this.foot), 1 / h)
      this.topV = mul(sub(t, this.top), 1 / h)
      this.foot = f
      this.top = t
    } else if (this.state === 'stuck') {
      // The buried foot holds the pole like a stiff spring that the soil damps.
      const off: V3 = [this.top[0] - this.foot[0], 0, this.top[2] - this.foot[2]]
      const wind = air(this.top)
      const a: V3 = [-off[0] * 270 - this.topV[0] * 4 + wind[0] * 1.4, 0, -off[2] * 270 - this.topV[2] * 4 + wind[2] * 1.4]
      this.topV = add(this.topV, mul(a, h))
      this.topV[1] = 0
      const p = add(this.top, mul(this.topV, h))
      const lean = Math.min(1.5, Math.hypot(p[0] - this.foot[0], p[2] - this.foot[2]))
      p[1] = this.foot[1] + Math.sqrt(POLE * POLE - lean * lean)
      this.top = add(this.foot, mul(norm(sub(p, this.foot)), POLE))
    } else {
      if (this.state === 'loose') {
        // The cloth brakes the end it is tied to.
        this.footV = mul(this.footV, 1 - 0.2 * h)
        this.topV = mul(this.topV, 1 - 0.8 * h)
      }
      this.footV[1] -= G * h
      this.topV[1] -= G * h
      let f = add(this.foot, mul(this.footV, h)), t = add(this.top, mul(this.topV, h))
      const link = () => {
        const d = sub(t, f), l = len(d) || 1
        const fix = mul(d, ((l - POLE) / l) * 0.5)
        f = add(f, fix)
        t = sub(t, fix)
      }
      link()
      if (this.state === 'loose') {
        f = this.touch(f, this.foot, ground)
        t = this.touch(t, this.top, ground)
        link()
      }
      this.footV = mul(sub(f, this.foot), 1 / h)
      this.topV = mul(sub(t, this.top), 1 / h)
      this.foot = f
      this.top = t
      if (this.state === 'air' && this.age >= this.landing.at) this.land()
    }
    this.stepCloth(air, ground, h)
    this.h = h
  }

  private land() {
    const c = this.landing.center
    this.state = 'stuck'
    this.age = 0
    const shift = sub([c[0], c[1] - BURIED, c[2]], this.foot)
    // Keep the small natural miss, unless the throw was disturbed.
    if (Math.hypot(shift[0], shift[2]) > 0.3) {
      this.top = add(this.top, shift)
      this.foot = add(this.foot, shift)
    }
    this.foot[1] = c[1] - BURIED
    this.top = add(this.foot, mul(norm(sub(this.top, this.foot)), POLE))
    // The soil takes part of the momentum; the rest makes the pole quiver.
    this.topV = [this.topV[0] * 0.55, 0, this.topV[2] * 0.55]
    this.footV = [0, 0, 0]
  }

  private touch(p: V3, before: V3, ground: Ground): V3 {
    const y = ground(p[0], p[2]) + 0.02
    if (p[1] >= y) return p
    const bounce = Math.max(0, before[1] - p[1]) * 0.25
    return [lerp(p[0], before[0], 0.35), y + bounce, lerp(p[2], before[2], 0.35)]
  }

  private stepCloth(air: Air, ground: Ground, h: number) {
    // The hot loop of the simulation, hence plain numbers instead of vectors.
    const { cloth: p, last: q } = this
    const row = (CLOTH_W + 1) * 3
    const mid = (CLOTH_H >> 1) * row + (CLOTH_W >> 1) * 3
    const [wx, wy, wz] = air([p[mid], p[mid + 1], p[mid + 2]])
    const inv = 1 / this.h, hh = h * h
    for (let r = 0; r <= CLOTH_H; r++)
      for (let c = 1; c <= CLOTH_W; c++) {
        const k = r * row + c * 3
        const e = c < CLOTH_W ? k + 3 : k, w = k - 3
        const s = r < CLOTH_H ? k + row : k, n = r ? k - row : k
        const ax = p[e] - p[w], ay = p[e + 1] - p[w + 1], az = p[e + 2] - p[w + 2]
        const bx = p[s] - p[n], by = p[s + 1] - p[n + 1], bz = p[s + 2] - p[n + 2]
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx
        const l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1)
        nx *= l; ny *= l; nz *= l
        const vx = (p[k] - q[k]) * inv, vy = (p[k + 1] - q[k + 1]) * inv, vz = (p[k + 2] - q[k + 2]) * inv
        // Eddies shed by the pole travel along the cloth and make it ripple.
        const u = c / CLOTH_W
        const eddy = Math.sin(this.age * 13 - u * 6.5 + r * 0.35) * 0.34 + Math.sin(this.age * 21 - u * 11) * 0.14
        const rx = wx - wz * eddy - vx, ry = wy - vy, rz = wz + wx * eddy - vz
        const drag = clamp((nx * rx + ny * ry + nz * rz) * 5.5, -260, 260)
        q[k] = p[k]; q[k + 1] = p[k + 1]; q[k + 2] = p[k + 2]
        p[k] += clamp(vx * 0.996 * h + (nx * drag + rx * 0.9) * hh, -0.22, 0.22)
        p[k + 1] += clamp(vy * 0.996 * h + (ny * drag + ry * 0.9 - G * 0.75) * hh, -0.22, 0.22)
        p[k + 2] += clamp(vz * 0.996 * h + (nz * drag + rz * 0.9) * hh, -0.22, 0.22)
      }
    for (let r = 0; r <= CLOTH_H; r++) {
      const e = this.hoist(r)
      p.set(e, r * row)
      q.set(e, r * row)
    }
    for (let it = 0; it < 7; it++)
      for (let n = 0; n < LINKS.length; n += 2) {
        const a = LINKS[n], b = LINKS[n + 1]
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2]
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6
        const f = (1 - LINK_REST[n] / l) * LINK_REST[n + 1]
        // Points on the pole do not give, so their partner moves the whole way.
        const u = a % row === 0 ? 0 : f * 0.5, w = u ? f * 0.5 : f
        p[a] += dx * u; p[a + 1] += dy * u; p[a + 2] += dz * u
        p[b] -= dx * w; p[b + 1] -= dy * w; p[b + 2] -= dz * w
      }
    if (this.state !== 'loose') return
    for (let i = 0; i < CLOTH_POINTS; i++) {
      const y = ground(p[i * 3], p[i * 3 + 2]) + 0.03
      if (p[i * 3 + 1] < y) {
        p[i * 3 + 1] = y
        for (const a of [0, 2]) q[i * 3 + a] = lerp(q[i * 3 + a], p[i * 3 + a], 0.6)
      }
    }
  }

  /** Stands the pole mesh, modeled up +Y from its foot, along the simulated pole. */
  poleMatrix(): M4 {
    const y = norm(sub(this.top, this.foot))
    const x = norm(cross(y, Math.abs(y[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]))
    const z = cross(x, y)
    return new Float32Array([...x, 0, ...y, 0, ...z, 0, ...this.foot, 1])
  }
}

/** A sign torn loose by a blast: a rigid frame of six masses that tumbles and settles. */
export class SignBody {
  age = 0
  private p: V3[]
  private q: V3[]
  private rest: [number, number, number][] = []
  private h = STEP

  /** `model` places the plaque; its columns may be scaled. */
  constructor(model: M4, half: number, velocity: V3, spin: V3) {
    const at = (x: number, y: number, z: number): V3 =>
      [0, 1, 2].map((i) => model[i] * x + model[4 + i] * y + model[8 + i] * z + model[12 + i]) as V3
    const depth = half * 0.35
    this.p = [at(-half, -half, 0), at(half, -half, 0), at(half, half, 0), at(-half, half, 0), at(0, 0, depth), at(0, 0, -depth)]
    const c = at(0, 0, 0)
    this.q = this.p.map((v) => sub(v, mul(add(velocity, cross(spin, sub(v, c))), STEP)))
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) this.rest.push([i, j, len(sub(this.p[i], this.p[j]))])
  }

  get center(): V3 {
    return mul(this.p.slice(0, 4).reduce(add), 0.25)
  }

  step(ground: Ground, h = STEP) {
    this.age += h
    const { p, q } = this
    for (let i = 0; i < 6; i++) {
      const v = mul(sub(p[i], q[i]), (0.9985 * h) / this.h)
      q[i] = p[i]
      p[i] = add(p[i], add(v, [0, -G * h * h, 0]))
    }
    this.h = h
    for (let it = 0; it < 6; it++) {
      for (const [i, j, l] of this.rest) {
        const d = sub(p[j], p[i]), m = len(d) || 1e-6
        const f = mul(d, ((m - l) / m) * 0.5)
        p[i] = add(p[i], f)
        p[j] = sub(p[j], f)
      }
      for (let i = 0; i < 6; i++) {
        const y = ground(p[i][0], p[i][2]) + 0.012
        if (p[i][1] < y) {
          const fall = Math.max(0, q[i][1] - p[i][1])
          p[i] = [p[i][0], y, p[i][2]]
          // Friction, plus a little bounce on the first contact.
          if (it === 0) q[i] = [lerp(q[i][0], p[i][0], 0.4), y - fall * 0.28, lerp(q[i][2], p[i][2], 0.4)]
        }
      }
    }
  }

  matrix(size: number): M4 {
    const { p } = this
    const x = norm(sub(add(p[1], p[2]), add(p[0], p[3])))
    const up = sub(add(p[2], p[3]), add(p[0], p[1]))
    const y = norm(sub(up, mul(x, dot(up, x))))
    const z = cross(x, y)
    return new Float32Array([...mul(x, size), 0, ...mul(y, size), 0, ...mul(z, size), 0, ...this.center, 1])
  }
}
