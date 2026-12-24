import { describe, expect, it } from 'bun:test'
import { len, sub, type V3 } from './math'
import { BURIED, CLOTH_H, CLOTH_POINTS, CLOTH_W, FlagBody, POLE, SignBody, STEP, type Air } from './physics'

const calm: Air = () => [0, 0, 0]
const breeze: Air = () => [3.4, 0, 2]
const flat = () => 0
const run = (b: { step: (...a: never[]) => void }, seconds: number, air: Air = breeze) => {
  for (let t = 0; t < seconds; t += STEP) (b.step as (a: unknown, g?: unknown) => void)(...((b instanceof SignBody ? [flat] : [air, flat]) as [unknown, unknown?]))
}
const lance = (): FlagBody => {
  const a = -0.25
  return new FlagBody([0, 0.45, 0], [0, 0.45 + Math.cos(a) * POLE, Math.sin(a) * POLE], [0.86, 0, 0.5])
}
const stretch = (f: FlagBody) => {
  let worst = 0
  for (let r = 0; r <= CLOTH_H; r++)
    for (let c = 0; c < CLOTH_W; c++) {
      const i = r * (CLOTH_W + 1) + c
      const p = [...f.cloth.slice(i * 3, i * 3 + 6)]
      worst = Math.max(worst, len(sub(p.slice(3) as V3, p.slice(0, 3) as V3)) / (0.98 / CLOTH_W))
    }
  return worst
}

describe('flag', () => {
  it.each([[0.4, -0.3], [0.3, -1.4], [-1.2, -2.6]])('lands foot first at %f, %f and settles upright', (x, z) => {
    const f = lance()
    f.launch([x, 0, z])
    let highest = 0
    while (f.state === 'air') {
      f.step(calm, flat)
      highest = Math.max(highest, Math.abs(len(sub(f.top, f.foot)) - POLE))
    }
    expect(highest).toBeLessThan(0.02)
    expect(Math.hypot(f.foot[0] - x, f.foot[2] - z)).toBeLessThan(0.12)
    expect(f.foot[1]).toBeCloseTo(-BURIED)
    let sway = 0
    for (let t = 0; t < 0.5; t += STEP) {
      f.step(calm, flat)
      sway = Math.max(sway, Math.hypot(f.top[0] - f.foot[0], f.top[2] - f.foot[2]))
    }
    expect(sway).toBeGreaterThan(0.03)
    run(f, 3, calm)
    expect(Math.hypot(f.top[0] - f.foot[0], f.top[2] - f.foot[2])).toBeLessThan(0.02)
  })

  it('hangs down without wind and streams out with it', () => {
    const f = lance()
    f.launch([0, 0, -1])
    const corner = (CLOTH_POINTS - 1) * 3
    run(f, 5, calm)
    const slack = Math.hypot(f.cloth[corner] - f.top[0], f.cloth[corner + 2] - f.top[2])
    run(f, 4, breeze)
    const taut = Math.hypot(f.cloth[corner] - f.top[0], f.cloth[corner + 2] - f.top[2])
    expect(slack).toBeLessThan(0.55)
    expect(taut).toBeGreaterThan(0.7)
    expect(stretch(f)).toBeLessThan(1.25)
  })

  it('is torn out by a close blast and only shaken by a far one', () => {
    const near = lance(), far = lance()
    for (const f of [near, far]) { f.launch([0, 0, -1]); run(f, 2) }
    near.blast([0.4, 0, -2], 22)
    far.blast([0, 0, -7], 22)
    run(near, 5)
    run(far, 0.05)
    expect(near.state).toBe('loose')
    expect(Math.max(near.foot[1], near.top[1])).toBeLessThan(0.2)
    expect(near.cloth.every(Number.isFinite)).toBe(true)
    expect(stretch(near)).toBeLessThan(1.4)
    expect(far.state).toBe('stuck')
    expect(Math.abs(far.top[2] - far.foot[2])).toBeGreaterThan(0.05)
  })
})

describe('sign', () => {
  it('flies, keeps its shape and comes to rest on the ground', () => {
    const s = new SignBody(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.6, 0, 1]), 0.3, [4, 8, 1], [5, 2, -7])
    run(s, 0.4)
    expect(s.center[1]).toBeGreaterThan(2)
    run(s, 6)
    const c = s.center
    run(s, 0.5)
    expect(len(sub(s.center, c))).toBeLessThan(0.03)
    expect(c[1]).toBeLessThan(0.35)
    expect(c[1]).toBeGreaterThan(-0.01)
    expect(Math.hypot(...s.matrix(1).slice(0, 3))).toBeCloseTo(1)
  })
})
