import { Board, CELLS, COLS, MINES, type Status } from './board'
import { Effects } from './effects'
import { add, chain, clamp, lerp, mul, norm, rotX, rotY, rotZ, scale, smooth, translate, type M4, type V3 } from './math'
import { aim, cellAt, cellCenter, EYE, Player, signHeight } from './player'
import { HALF, PLOT, SUN_DIR, cameraMatrix, type Camera, type Instance, type PlotState, type Renderer } from './renderer'
import type { Sound } from './audio'

export type Mode = 'intro' | 'sky' | 'dive' | 'ground' | 'rise' | 'thrown'
const NEVER = 1e9
const REACH = 3.7
const SUN_YAW = -Math.atan2(SUN_DIR[0], -SUN_DIR[2])

interface Move { from: Camera; to: () => Camera; start: number; dur: number; ease: (k: number) => number; done?: () => void }
interface Swing { start: number; cell: number; wide: boolean; landed: boolean }

export interface GameEvents {
  mode(mode: Mode): void
  ended(won: boolean, seconds: number): void
}

/** Rules, camera and animation state. Input comes in through methods; `frame` draws. */
export class Game {
  board = new Board()
  player = new Player()
  mode: Mode = 'intro'
  time = 0
  /** Seconds on the clock since the first cut. */
  clock = 0
  paused = false
  keys = new Set<string>()
  mouse: [number, number] | null = null
  target = -1
  calm = matchMedia('(prefers-reduced-motion: reduce)').matches

  private effects = new Effects()
  private plots: PlotState[] = []
  private flags = new Map<number, { up: number; down: number }>()
  private blasts: { pos: V3; time: number }[] = []
  private queue: { at: number; run: () => void }[] = []
  private camera: Camera
  private move?: Move
  private swing?: Swing
  private wall = 0
  private shake = 0
  private shock = 0
  private slow = 1
  private dip = 0
  private skyness = 1
  private aside = 1
  private lookLag: [number, number] = [0, 0]
  private lastStep = 0
  private grey = 0
  private scenery: Instance[] = []

  constructor(private renderer: Renderer, private sound: Sound, private on: GameEvents) {
    this.buildScenery()
    for (let i = 0; i < CELLS; i++) this.plots.push({ origin: [0, 0], cutT: NEVER, growT: -10, tint: 0, blown: false })
    this.camera = this.openingShot()
    this.time = 5
    this.move = {
      from: this.openingShot(), to: () => this.skyShot(), start: 0, dur: this.calm ? 0.01 : 5.2,
      ease: (k) => smooth(0.18, 1, k), done: () => this.setMode('sky'),
    }
  }

  // ---- Camera shots

  private openingShot = (): Camera => ({ pos: [-3.5, 3.4, 17.5], yaw: SUN_YAW + 0.2, pitch: 0.06, roll: 0, fov: 1.0 })

  private skyShot = (): Camera => {
    // Pull back on narrow screens so the whole field always fits.
    const aspect = this.renderer.aspect()
    const k = Math.max(1, 1.32 / aspect)
    const m = this.mouse && !this.calm ? this.mouse : [0, 0]
    // Slide the field out from under the title, sideways if there is room.
    const s = this.aside
    const x = aspect > 1.45 ? -6.4 * s : 0, z = aspect > 1.45 ? 0 : 5 * s
    return { pos: [x + m[0] * 0.7, 24 * k, 15.8 * k + z - m[1] * 0.5], yaw: -m[0] * 0.02, pitch: -0.985, roll: 0, fov: 0.86 }
  }

  private groundShot = (): Camera => {
    const p = this.player
    const bob = this.calm ? 0 : Math.min(1, Math.hypot(...p.vel) / 3.5)
    const s = p.stride * 2.1
    return {
      pos: [p.pos[0] + Math.cos(p.yaw) * Math.sin(s) * 0.02 * bob, EYE - this.dip + Math.abs(Math.sin(s)) * 0.035 * bob, p.pos[2] - Math.sin(p.yaw) * Math.sin(s) * 0.02 * bob],
      yaw: p.yaw, pitch: p.pitch, roll: Math.sin(s) * 0.004 * bob, fov: 1.2,
    }
  }

  private fly(to: () => Camera, dur: number, ease: (k: number) => number, done?: () => void) {
    this.move = { from: { ...this.camera, pos: [...this.camera.pos] }, to, start: this.wall, dur: this.calm ? 0.01 : dur, ease, done }
  }

  private setMode(m: Mode) {
    this.mode = m
    this.on.mode(m)
  }

  // ---- Actions

  /** Click in sky view. Returns true when the player is about to land. */
  pick(): boolean {
    if (this.mode === 'intro') {
      this.fly(this.skyShot, 0.9, (k) => smooth(0, 1, k), () => this.setMode('sky'))
      return false
    }
    if (this.mode !== 'sky' || this.target < 0) return false
    const i = this.target
    if (this.board.status === 'ready') {
      const c = cellCenter(i)
      this.cutPlots(this.board.cut(i).opened, [c[0], c[2]])
      this.sound.cut(24)
      this.clock = 0
      this.land(i, 0.75)
      return true
    }
    if (this.board.status === 'live' && this.board.cells[i] === 'open') {
      this.land(i, 0)
      return true
    }
    return false
  }

  private land(i: number, delay: number, keep = false) {
    const p = this.player
    p.vel = [0, 0]
    if (!keep) {
      p.pos = cellCenter(i)
      p.yaw = SUN_YAW + 0.42
      p.pitch = -0.1
    }
    this.target = -1
    this.setMode('dive')
    this.later(delay, () => {
      this.sound.whoosh(1.3)
      this.fly(this.groundShot, 1.35, (k) => k * k * (2.2 - 1.2 * k), () => {
        this.dip = 0.42
        this.shake = Math.max(this.shake, 0.25)
        this.sound.thud()
        this.setMode('ground')
      })
    })
  }

  rise() {
    if (this.mode !== 'ground') return
    this.swing = undefined
    this.sound.whoosh(0.8)
    this.setMode('rise')
    this.fly(this.skyShot, 0.95, (k) => 1 - (1 - k) ** 3, () => this.setMode('sky'))
  }

  /** Leaves the sky for the spot the player last stood on. */
  dropBack(): boolean {
    const i = cellAt(this.player.pos[0], this.player.pos[2])
    if (this.mode !== 'sky' || this.board.status !== 'live' || this.board.cells[i] === 'covered') return false
    this.land(i, 0, true)
    return true
  }

  toSky() {
    this.swing = undefined
    if (this.mode === 'sky') return
    this.setMode('rise')
    this.fly(this.skyShot, 1.2, (k) => smooth(0, 1, k), () => this.setMode('sky'))
  }

  /** Left click on the ground. */
  strike() {
    if (this.mode !== 'ground' || this.paused || this.board.status !== 'live') return
    if (this.swing && this.wall - this.swing.start < 0.46) return
    const wide = this.target >= 0 && this.board.canSweep(this.target)
    this.swing = { start: this.wall, cell: this.target, wide, landed: false }
    this.sound.swing()
  }

  /** Right click on the ground. */
  flag() {
    const i = this.target
    if (this.mode !== 'ground' || this.paused || i < 0 || !this.board.toggleFlag(i)) return
    const up = this.board.cells[i] === 'flagged'
    if (up) this.flags.set(i, { up: this.time, down: NEVER })
    else this.flags.get(i)!.down = this.time
    this.sound.flag(up)
  }

  private impact(s: Swing) {
    if (s.cell < 0 || this.board.status !== 'live') return
    const p = this.player.pos
    const { opened, hit } = s.wide ? this.board.sweep(s.cell) : this.board.cut(s.cell)
    if (opened.length) {
      const c = cellCenter(s.cell)
      // The cut runs outward from the near edge of the plot, where the blade meets it.
      const d = Math.hypot(c[0] - p[0], c[2] - p[2]) || 1
      const back = s.wide ? 0 : Math.min(d, PLOT * 0.55) / d
      this.cutPlots(opened, [lerp(c[0], p[0], back), lerp(c[2], p[2], back)])
      this.sound.cut(opened.length)
      this.shake = Math.max(this.shake, 0.1)
    }
    if (hit.length) this.lose(hit)
    else if ((this.board.status as Status) === 'won') this.win()
  }

  private cutPlots(opened: number[], origin: [number, number]) {
    for (const i of opened) {
      const c = cellCenter(i)
      const dx = c[0] - origin[0], dz = c[2] - origin[1], d = Math.hypot(dx, dz)
      Object.assign(this.plots[i], { origin, cutT: this.time, blown: false })
      this.effects.cut(c, this.time + d * 0.062, d > 0.1 ? [dx / d, 0, dz / d] : [0, 0.4, 0])
    }
  }

  private lose(hit: number[]) {
    const first = cellCenter(hit[0])
    const rest = [...this.board.mines].filter((m) => !hit.includes(m))
    const far = (m: number) => { const c = cellCenter(m); return Math.hypot(c[0] - first[0], c[2] - first[2]) }
    rest.sort((a, b) => far(a) - far(b))
    const order = [...hit, ...rest]
    order.forEach((m, k) => {
      const at = this.time + (k < hit.length ? k * 0.05 : 0.85 + (k - hit.length) * 0.19 + Math.random() * 0.07)
      const pos = cellCenter(m)
      this.blasts.push({ pos, time: at })
      this.effects.explode(pos, at)
      if (this.plots[m].cutT === NEVER) Object.assign(this.plots[m], { origin: [pos[0], pos[2]], cutT: at, blown: true })
      const f = this.flags.get(m)
      if (f) f.down = Math.min(f.down, at)
      this.queue.push({
        at, run: () => {
          this.sound.boom(k < hit.length ? 1 : 0.55)
          this.shake = Math.max(this.shake, k < hit.length ? 1.5 : 0.5)
          if (k === 0) this.shock = 1
        },
      })
    })
    this.sound.ring()
    this.slow = 0.3
    this.grey = 1
    const seconds = this.clock
    this.setMode('thrown')
    this.fly(this.skyShot, 3.1, (k) => 0.05 * smooth(0, 0.12, k) + 0.95 * smooth(0.1, 1, k), () => {
      this.setMode('sky')
      this.on.ended(false, seconds)
    })
  }

  private win() {
    const seconds = this.clock
    let n = 0
    for (const m of this.board.mines)
      if (!this.flags.has(m) || this.flags.get(m)!.down < NEVER) this.flags.set(m, { up: this.time + 0.5 + n++ * 0.12, down: NEVER })
    this.effects.seeds(this.time + 0.4)
    this.later(0.35, () => this.sound.win())
    this.later(1.3, () => {
      this.setMode('rise')
      this.fly(this.skyShot, 2.6, (k) => smooth(0, 1, k), () => {
        this.setMode('sky')
        this.on.ended(true, seconds)
      })
    })
  }

  /** Grows a new field over the old one. */
  regrow() {
    this.board = new Board()
    this.queue = []
    this.blasts = []
    this.effects.clear()
    this.clock = 0
    this.grey = 0
    for (const f of this.flags.values()) f.down = Math.min(f.down, this.time)
    this.plots.forEach((p) => {
      if (p.cutT < NEVER) p.growT = this.time
      p.cutT = NEVER
      p.blown = false
    })
  }

  private later(delay: number, run: () => void) {
    this.queue.push({ at: this.time + delay, run })
  }

  look(dx: number, dy: number, sensitivity: number) {
    if (this.mode !== 'ground' || this.paused) return
    const k = 0.0021 * sensitivity
    this.player.yaw -= dx * k
    this.player.pitch = clamp(this.player.pitch - dy * k, -1.45, 1.3)
    this.lookLag[0] = clamp(this.lookLag[0] + dx * 0.0006, -0.09, 0.09)
    this.lookLag[1] = clamp(this.lookLag[1] + dy * 0.0006, -0.07, 0.07)
  }

  get canAct() {
    if (this.target < 0) return false
    const c = this.board.cells[this.target]
    if (this.mode === 'sky') return this.board.status === 'ready' || (this.board.status === 'live' && c === 'open')
    return c !== 'open' || this.board.canSweep(this.target)
  }

  // ---- Per frame

  frame(dt: number) {
    this.wall += dt
    this.slow += (1 - this.slow) * (1 - Math.exp(-dt * 1.5))
    const sim = dt * (this.slow > 0.98 ? 1 : this.slow)
    this.time += sim
    const due = this.queue.filter((q) => q.at <= this.time)
    this.queue = this.queue.filter((q) => q.at > this.time)
    due.forEach((q) => q.run())

    if (this.board.status === 'live' && !this.paused && this.mode !== 'dive') this.clock += dt
    const ease = (rate: number) => 1 - Math.exp(-dt * rate)
    this.shake *= 1 - ease(3.6)
    this.shock *= 1 - ease(3.2)
    this.dip *= 1 - ease(7)
    if (this.mode === 'sky') this.grey *= 1 - ease(0.7)
    this.lookLag = [this.lookLag[0] * (1 - ease(9)), this.lookLag[1] * (1 - ease(9))]
    const wantSky = this.mode === 'ground' || this.mode === 'dive' ? 0 : 1
    this.skyness += (wantSky - this.skyness) * ease(4)
    this.aside += ((this.board.status === 'live' ? 0 : 1) - this.aside) * ease(2.5)
    this.sound.altitude(this.skyness)

    if (this.mode === 'ground' && !this.paused) {
      const k = (...c: string[]) => (c.some((x) => this.keys.has(x)) ? 1 : 0)
      this.player.update(this.board, dt, [k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp')], !!k('ShiftLeft', 'ShiftRight'))
      if (this.player.stride - this.lastStep > 1.45) {
        this.lastStep = this.player.stride
        this.sound.step()
      }
    }
    if (this.swing && !this.swing.landed && this.wall - this.swing.start > 0.2) {
      this.swing.landed = true
      this.impact(this.swing)
    }

    this.updateCamera()
    this.updateTarget(dt)
    this.renderer.render({
      camera: this.shaken(), time: this.time, wall: this.wall, sky: this.skyness,
      player: this.mode === 'ground' || this.mode === 'dive' ? this.player.pos : [999, 0, 999],
      partRadius: 1.0,
      plots: this.plots, blasts: this.blasts, instances: this.props(),
      bursts: this.effects.live(this.time), puffs: this.effects.puffs(this.time),
      shock: this.calm ? 0 : this.shock,
      blur: this.calm ? 0 : (this.move || this.shake > 0.3 ? 0.55 : 0.22) * clamp(1 / 60 / Math.max(dt, 1e-3), 0.3, 1.5),
      desaturate: this.mode === 'thrown' ? this.grey * 0.35 : this.grey * 0.2,
    })
  }

  private updateCamera() {
    const m = this.move
    if (!m) {
      this.camera = this.mode === 'ground' ? this.groundShot() : this.mode === 'dive' ? this.camera : this.skyShot()
      return
    }
    const k = clamp((this.wall - m.start) / m.dur)
    const e = m.ease(k), to = m.to()
    const turn = ((((to.yaw - m.from.yaw + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI
    // Height leads on the way up and lags on the way down, which bends the path.
    const ey = to.pos[1] > m.from.pos[1] ? e : e * e * 0.4 + e * 0.6
    this.camera = {
      pos: [lerp(m.from.pos[0], to.pos[0], e), lerp(m.from.pos[1], to.pos[1], ey), lerp(m.from.pos[2], to.pos[2], e)],
      yaw: m.from.yaw + turn * e, pitch: lerp(m.from.pitch, to.pitch, e),
      roll: lerp(m.from.roll, to.roll, e) + (this.mode === 'thrown' ? Math.sin(k * 7) * (1 - k) ** 2 * 0.6 : 0),
      fov: lerp(m.from.fov, to.fov, e) + Math.sin(Math.PI * k) * (this.mode === 'dive' || this.mode === 'thrown' ? 0.22 : 0),
    }
    if (k >= 1) {
      this.move = undefined
      m.done?.()
    }
  }

  private shaken(): Camera {
    const s = this.calm ? 0 : this.shake, t = this.wall * 31
    const c = this.camera
    const n = (a: number) => Math.sin(t * a) * Math.sin(t * a * 0.43 + 1.7)
    return { ...c, pos: add(c.pos, [n(1.1) * s * 0.07, n(1.37) * s * 0.07, 0]), yaw: c.yaw + n(0.93) * s * 0.022, pitch: c.pitch + n(1.21) * s * 0.026, roll: c.roll + n(0.77) * s * 0.03 }
  }

  private updateTarget(dt: number) {
    this.target = -1
    const c = this.camera
    const m = cameraMatrix(c)
    const ray = (x: number, y: number): V3 => {
      const t = Math.tan(c.fov / 2), a = this.renderer.aspect()
      return norm([0, 1, 2].map((i) => m[i] * x * t * a + m[4 + i] * y * t - m[8 + i]) as V3)
    }
    if (this.mode === 'sky' && this.mouse && (this.board.status === 'ready' || this.board.status === 'live'))
      this.target = aim(this.board, c.pos, ray(...this.mouse), 90, 1.3, 0.7)
    else if (this.mode === 'ground' && !this.paused && this.board.status === 'live') this.target = aim(this.board, c.pos, ray(0, 0), REACH)
    const lit = new Set<number>()
    if (this.canAct) {
      lit.add(this.target)
      // Show exactly which plots a wide swing would cut.
      if (this.mode === 'ground' && this.board.cells[this.target] === 'open')
        this.board.neighbors(this.target).filter((n) => this.board.cells[n] === 'covered').forEach((n) => lit.add(n))
    }
    this.plots.forEach((p, i) => (p.tint += ((lit.has(i) ? (this.mode === 'sky' ? 0.42 : 0.2) : 0) - p.tint) * (1 - Math.exp(-dt * 16))))
  }

  // ---- Things to draw

  private props(): Instance[] {
    const out = [...this.scenery]
    const cam = this.camera
    const t = this.time
    const big = lerp(0.7, 2.05, smooth(6, 20, cam.pos[1]))
    for (let i = 0; i < CELLS; i++) {
      if (this.board.cells[i] !== 'open') continue
      const n = this.board.count(i)
      if (!n) continue
      const c = cellCenter(i), p = this.plots[i]
      const age = t - p.cutT - Math.hypot(c[0] - p.origin[0], c[2] - p.origin[1]) * 0.062 - 0.28
      if (age < 0 || this.blasts.some((b) => t > b.time && Math.hypot(b.pos[0] - c[0], b.pos[2] - c[2]) < 2.5)) continue
      const pop = 1 - Math.exp(-age * 7) * Math.cos(age * 13)
      const dx = cam.pos[0] - c[0], dy = cam.pos[1] - signHeight, dz = cam.pos[2] - c[2]
      const flatD = Math.hypot(dx, dz)
      // Signs turn to face the reader, and lie back for a reader in the sky.
      const yaw = lerp(Math.atan2(dx, dz), cam.yaw, smooth(6, 16, cam.pos[1]))
      const tilt = Math.atan2(dy, flatD) * smooth(-0.2, 1.1, Math.atan2(dy, flatD))
      const close = this.mode === 'ground' ? smooth(0.45, 0.95, flatD) : 1
      const s = pop * big * (0.35 + 0.65 * close)
      out.push({ mesh: 'sign', model: chain(translate(c[0], (signHeight - 0.12 * (1 - smooth(6, 20, cam.pos[1]))) * Math.min(1.05, pop) * close, c[2]), rotY(yaw), rotX(-tilt), scale(s)), digit: n, phase: i * 0.37 })
      out.push({ mesh: 'stake', model: chain(translate(c[0] - Math.sin(yaw) * 0.03, 0, c[2] - Math.cos(yaw) * 0.03), scale(1, clamp(pop, 0, 1.1) * close, 1)) })
    }
    for (const [i, f] of this.flags) {
      const c = cellCenter(i)
      const age = t - f.up
      if (age < 0) continue
      const gone = clamp((t - f.down) / 0.22)
      if (gone >= 1) {
        this.flags.delete(i)
        continue
      }
      // Drops in from above, sinks, and shivers to rest.
      const fallIn = age < 0.14 ? (1 - age / 0.14) * 2.2 : 0
      const wob = age > 0.14 ? Math.exp(-(age - 0.14) * 6) * Math.sin((age - 0.14) * 34) * 0.09 : 0
      // Seen from the sky, flags lean back and shorten, so the cloth faces up
      // and lies right over its own plot.
      const high = smooth(7, 20, cam.pos[1])
      const m = chain(translate(c[0] - 0.68 * high, fallIn - gone * 2.6 - 0.6 * high, c[2] + 2.1 * high), rotY(-0.53 * (1 - high)), rotX(-0.62 * high), rotZ(wob), scale(1 + 0.3 * high))
      const k = 1 - 0.62 * high
      out.push({ mesh: 'flagPole', model: chain(m, translate(0, 2.75 * (1 - k), 0), scale(1, k, 1)) }, { mesh: 'flagCloth', model: m, phase: i * 1.7 })
    }
    if (this.mode === 'ground') out.push({ mesh: 'scythe', hand: true, model: this.scythePose() })
    return out
  }

  private scythePose(): M4 {
    // sweep, drop, roll, push over the course of one swing
    const keys: [number, number, number, number, number][] = [
      [0, 0, 0, 0, 0], [0.11, -0.82, 0.05, 0.22, 0.05], [0.2, 0.05, -0.05, -0.12, -0.12],
      [0.3, 1.05, -0.03, -0.3, -0.03], [0.4, 1.2, 0.0, -0.2, 0.02], [0.66, 0, 0, 0, 0],
    ]
    const p = [0, 0, 0, 0]
    const s = this.swing
    if (s) {
      const t = this.wall - s.start
      const i = keys.findIndex((k) => k[0] > t)
      if (i > 0) {
        const a = keys[i - 1], b = keys[i]
        const k = smooth(0, 1, (t - a[0]) / (b[0] - a[0]))
        for (let j = 0; j < 4; j++) p[j] = lerp(a[j + 1], b[j + 1], k) * (s.wide ? 1.12 : 1)
      }
    }
    const walk = Math.min(1, Math.hypot(...this.player.vel) / 3.5), w = this.player.stride * 2.1
    const breathe = Math.sin(this.wall * 1.5) * 0.004
    return chain(
      cameraMatrix(this.shaken()),
      rotY(p[0] - this.lookLag[0]), rotX(-this.lookLag[1]),
      translate(0.27 + Math.sin(w) * 0.012 * walk, -0.34 + p[1] + breathe - Math.abs(Math.cos(w)) * 0.016 * walk - this.dip * 0.4, -0.5 + p[3]),
      rotY(0.24), rotX(0.1), rotZ(-0.16 + p[2]),
    )
  }

  private buildScenery() {
    const edge = HALF + 0.55, n = 8, gap = (edge * 2) / n
    for (let side = 0; side < 4; side++)
      for (let i = 0; i < n; i++) {
        const turn = (side * Math.PI) / 2
        const base = chain(rotY(turn), translate(-edge + i * gap, 0, -edge))
        const j = side * n + i
        const lean = (k: number) => Math.sin(k * 12.9898) * 0.05
        this.scenery.push({ mesh: 'post', model: chain(base, rotZ(lean(j + 1)), rotX(lean(j + 9)), scale(1, 1 + lean(j + 4), 1)), phase: j })
        this.scenery.push({ mesh: 'wire', model: chain(base, scale(gap, 1, 1)), phase: j })
      }
    const palms: [number, number, number, number, number][] = [
      [-19.5, -12, 0.4, 1.05, 0], [-23.5, -15.5, 2.2, 0.84, 1], [21, -5.5, 3.5, 0.95, 2], [17.5, 17, 1.2, 1.1, 3], [-17.5, 13.5, 5, 0.92, 4], [24.5, 2.5, 4.4, 1.12, 5],
    ]
    for (const [x, z, a, s, p] of palms) this.scenery.push({ mesh: 'palm', model: chain(translate(x, 0, z), rotY(a), scale(s)), phase: p * 1.9, tint: mul([1, 1, 1], 0.9 + 0.05 * p) })
  }

  /** Lets a script play the game without a mouse. Development only. */
  debug = {
    cellAt, cellCenter,
    aimAt: (i: number) => {
      const c = cellCenter(i), p = this.player
      p.yaw = Math.atan2(p.pos[0] - c[0], p.pos[2] - c[2])
      p.pitch = -0.12
    },
    minesTotal: MINES, cols: COLS,
  }
}
