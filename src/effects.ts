import { add, clamp, lerp, mix3, smooth, type V3 } from './math'
import { BURST, MAX_EVENTS, type Burst, type Puff } from './renderer'

interface Cloud {
  born: number; life: number; pos: V3; vel: V3; drag: number; rise: number
  size: [number, number]; color: V3; alpha: number; heat: number; spin: number; turn: number; seed: number
}
const WIND: V3 = [0.86, 0, 0.5]
const rand = (a = 0, b = 1) => a + Math.random() * (b - a)

/** Short-lived bursts and smoke. Everything is stamped with a start time, which may be in the future. */
export class Effects {
  private bursts: Burst[] = []
  private clouds: Cloud[] = []
  private pollen: Burst = { pos: [0, 0, 0], time: -1e4, dir: [0, 0, 0], kind: BURST.pollen, seed: 5, life: 1e9, count: 420 }

  clear() {
    this.bursts = []
    this.clouds = []
  }

  live(t: number): Burst[] {
    this.bursts = this.bursts.filter((b) => t < b.time + b.life + 1)
    return [this.pollen, ...this.bursts.slice(-(MAX_EVENTS - 1))]
  }

  private burst(kind: number, pos: V3, time: number, count: number, life: number, dir: V3 = [0, 0, 0]) {
    this.bursts.push({ kind, pos, time, count, life, dir, seed: Math.floor(Math.random() * 60000) })
  }

  cut(pos: V3, time: number, dir: V3) {
    this.burst(BURST.clippings, pos, time, 170, 3.2, dir)
    for (let i = 0; i < 2; i++)
      this.clouds.push({
        born: time + rand(0, 0.15), life: rand(1.1, 2), pos: add(pos, [rand(-0.7, 0.7), rand(0.2, 0.7), rand(-0.7, 0.7)]),
        vel: [dir[0] + rand(-0.4, 0.4), rand(0.3, 0.8), dir[2] + rand(-0.4, 0.4)], drag: 1.6, rise: 0.12,
        size: [0.35, rand(1.1, 1.7)], color: [0.5, 0.44, 0.28], alpha: 0.1, heat: 0, spin: rand(0, 6), turn: rand(-0.4, 0.4), seed: rand(0, 99),
      })
  }

  seeds(time: number) {
    this.burst(BURST.seeds, [0, 0, 0], time, 1500, 9)
  }

  explode(pos: V3, time: number) {
    this.burst(BURST.clods, pos, time, 850, 7)
    this.burst(BURST.sparks, pos, time, 520, 3.4)
    this.burst(BURST.clippings, pos, time, 420, 4, [0, 1.4, 0])
    const puff = (o: Partial<Cloud> & Pick<Cloud, 'life' | 'vel' | 'size' | 'color' | 'alpha'>) =>
      this.clouds.push({ born: time, pos: add(pos, [0, 0.4, 0]), drag: 2.4, rise: 0.5, heat: 0, spin: rand(0, 6.3), turn: rand(-0.5, 0.5), seed: rand(0, 99), ...o })
    // Fireball: hot core that turns to black smoke as it climbs.
    for (let i = 0; i < 14; i++) {
      const a = rand(0, 6.283), r = rand(0, 3.6)
      puff({ life: rand(1.3, 2.4), vel: [Math.cos(a) * r, rand(2, 9), Math.sin(a) * r], drag: 3, size: [0.5, rand(1.5, 2.5)], color: [0.09, 0.075, 0.065], alpha: 0.85, heat: rand(1, 1.5), rise: 0.9 })
    }
    // Column of thrown earth.
    for (let i = 0; i < 16; i++) {
      const k = i / 15, a = rand(0, 6.283)
      puff({ life: rand(2.6, 4.6), vel: [Math.cos(a) * rand(0.2, 2.2), 3 + k * 15, Math.sin(a) * rand(0.2, 2.2)], drag: 2.6, size: [0.45, rand(1.5, 2.9)], color: mix3([0.2, 0.14, 0.09], [0.4, 0.31, 0.21], Math.random()), alpha: 0.62, heat: k < 0.3 ? 0.7 : 0, rise: 0.3 })
    }
    // Skirt of dust along the ground.
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * 6.283 + rand(-0.15, 0.15), v = rand(6, 11)
      puff({ pos: add(pos, [0, 0.35, 0]), life: rand(2, 3.6), vel: [Math.cos(a) * v, rand(0.3, 1.2), Math.sin(a) * v], drag: 2.9, size: [0.5, rand(1.5, 2.6)], color: [0.44, 0.35, 0.24], alpha: 0.4, rise: 0.12 })
    }
    // Slow smoke that lingers over the crater.
    for (let i = 0; i < 5; i++)
      puff({ born: time + 0.8 + i * 0.7, pos: add(pos, [rand(-0.4, 0.4), 0.2, rand(-0.4, 0.4)]), life: rand(3.5, 5.5), vel: [0, 0.7, 0], drag: 0.8, size: [0.3, rand(1.4, 2.2)], color: [0.17, 0.155, 0.15], alpha: 0.3, rise: 0.75 })
  }

  puffs(t: number): Puff[] {
    this.clouds = this.clouds.filter((c) => t < c.born + c.life)
    const out: Puff[] = []
    for (const c of this.clouds) {
      const age = t - c.born
      if (age < 0) continue
      const k = age / c.life
      const travel = (1 - Math.exp(-c.drag * age)) / c.drag
      const drift = age * age * 0.16
      out.push({
        pos: [
          c.pos[0] + c.vel[0] * travel + WIND[0] * drift,
          Math.max(0.15, c.pos[1] + c.vel[1] * travel + c.rise * age),
          c.pos[2] + c.vel[2] * travel + WIND[2] * drift,
        ],
        size: lerp(c.size[0], c.size[1], 1 - (1 - clamp(k * 1.05)) ** 2.6),
        color: c.color,
        alpha: c.alpha * smooth(0, 0.04, k) * (1 - smooth(0.45, 1, k)),
        heat: c.heat * (1 - smooth(0.05, 0.75, age)),
        spin: c.spin + c.turn * age,
        seed: c.seed,
        erode: k,
      })
    }
    return out
  }
}
