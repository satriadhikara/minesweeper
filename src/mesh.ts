import { add, clamp, cross, dot, len, lerp, mix3, mul, norm, sub, type V3 } from './math'
import { CLOTH_H, CLOTH_W, POLE } from './physics'

/** Material ids, matched by the switch in mesh.wgsl. */
export const MAT = { paint: 0, wood: 1, steel: 2, cloth: 3, sign: 4, leather: 5, fabric: 6, leaf: 7 } as const
type Mat = (typeof MAT)[keyof typeof MAT]

/** Position 3, normal 3, color 3 + material, uv 2. */
export const MESH_STRIDE = 12

export class MeshBuilder {
  verts: number[] = []
  index: number[] = []

  get count() {
    return this.verts.length / MESH_STRIDE
  }
  v(p: V3, n: V3, color: V3, mat: Mat, u = 0, w = 0) {
    this.verts.push(...p, ...n, ...color, mat, u, w)
    return this.count - 1
  }

  /** Sweeps a circle along a path. `radius` receives 0 to 1 along the length. */
  tube(path: V3[], radius: (t: number) => number, color: V3, mat: Mat, sides = 10) {
    const rings: number[] = []
    let ref: V3 = Math.abs(norm(sub(path[1], path[0]))[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
    let run = 0
    path.forEach((p, i) => {
      const dir = norm(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]))
      const side = norm(cross(dir, ref))
      ref = cross(side, dir)
      if (i) run += len(sub(p, path[i - 1]))
      const r = radius(i / (path.length - 1))
      rings.push(this.count)
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2
        const n = add(mul(side, Math.cos(a)), mul(ref, Math.sin(a)))
        this.v(add(p, mul(n, r)), n, color, mat, s / sides, run)
      }
    })
    for (let i = 0; i < rings.length - 1; i++)
      for (let s = 0; s < sides; s++) {
        const a = rings[i] + s, b = rings[i + 1] + s
        this.index.push(a, b, a + 1, a + 1, b, b + 1)
      }
    for (const [i, sign] of [[0, -1], [path.length - 1, 1]]) {
      const q = path[Math.min(i + 1, path.length - 1)], o = path[Math.max(i - 1, 0)]
      const n = mul(norm(sub(q, o)), sign)
      const c = this.v(path[i], n, color, mat)
      for (let s = 0; s < sides; s++) {
        const k = rings[i] + s
        const e = [k, k + 1].map((j) => this.v(this.verts.slice(j * MESH_STRIDE, j * MESH_STRIDE + 3) as V3, n, color, mat))
        this.index.push(c, e[0], e[1])
      }
    }
  }

  quad(a: V3, b: V3, c: V3, d: V3, color: V3, mat: Mat, uv = [0, 0, 1, 0, 1, 1, 0, 1]) {
    const n = norm(cross(sub(b, a), sub(d, a)))
    const k = [a, b, c, d].map((p, i) => this.v(p, n, color, mat, uv[i * 2], uv[i * 2 + 1]))
    this.index.push(k[0], k[1], k[2], k[0], k[2], k[3])
  }

  /** A rounded plaque in the XY plane, facing +Z. */
  plaque(w: number, h: number, depth: number, r: number, color: V3, face: Mat, back: V3) {
    const rim: V3[] = []
    for (let c = 0; c < 4; c++)
      for (let i = 0; i <= 6; i++) {
        const a = ((c + i / 6) * Math.PI) / 2
        const sx = c === 0 || c === 3 ? 1 : -1, sy = c < 2 ? 1 : -1
        rim.push([sx * (w / 2 - r) + Math.cos(a) * r, sy * (h / 2 - r) + Math.sin(a) * r, 0])
      }
    const bevel = 0.94
    const layer = (z: number, s: number, n: (p: V3) => V3, col: V3, mat: Mat) =>
      rim.map((p) => this.v([p[0] * s, p[1] * s, z], n(p), col, mat, p[0] / w + 0.5, 0.5 - p[1] / h))
    const cf = this.v([0, 0, depth / 2], [0, 0, 1], color, face, 0.5, 0.5)
    const cb = this.v([0, 0, -depth / 2], [0, 0, -1], back, MAT.paint)
    const f = layer(depth / 2, bevel, () => [0, 0, 1], color, face)
    const out = (p: V3): V3 => norm([p[0], p[1], 0.05])
    const e1 = layer(depth / 2, bevel, out, back, MAT.paint)
    const e2 = layer(-depth / 2, 1, out, back, MAT.paint)
    const b = layer(-depth / 2, 1, () => [0, 0, -1], back, MAT.paint)
    rim.forEach((_, i) => {
      const j = (i + 1) % rim.length
      this.index.push(cf, f[i], f[j], cb, b[j], b[i], e1[i], e2[i], e1[j], e1[j], e2[i], e2[j])
    })
  }

  /** Surface nets over a signed distance function: smooth organic shapes from math. */
  sdf(f: (p: V3) => number, lo: V3, hi: V3, step: number, color: (p: V3) => [V3, Mat]) {
    const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / step) + 1)
    const at = (x: number, y: number, z: number) => (z * n[1] + y) * n[0] + x
    const field = new Float32Array(n[0] * n[1] * n[2])
    // Most of the box is far from the surface. One sample in the middle of a block tells
    // so for all of it, with room to spare for shapes that are not exact distances.
    const B = 4, far = (B / 2 + 1) * Math.sqrt(3) * step * 1.5
    for (let bz = 0; bz < n[2]; bz += B)
      for (let by = 0; by < n[1]; by += B)
        for (let bx = 0; bx < n[0]; bx += B) {
          const d = f([lo[0] + (bx + B / 2) * step, lo[1] + (by + B / 2) * step, lo[2] + (bz + B / 2) * step])
          for (let z = bz; z < Math.min(bz + B, n[2]); z++)
            for (let y = by; y < Math.min(by + B, n[1]); y++)
              for (let x = bx; x < Math.min(bx + B, n[0]); x++)
                field[at(x, y, z)] = Math.abs(d) > far ? d : f([lo[0] + x * step, lo[1] + y * step, lo[2] + z * step])
        }
    const ids = new Int32Array(field.length).fill(-1)
    for (let z = 0; z < n[2] - 1; z++)
      for (let y = 0; y < n[1] - 1; y++)
        for (let x = 0; x < n[0] - 1; x++) {
          let inside = 0
          for (let c = 0; c < 8; c++) if (field[at(x + (c & 1), y + ((c >> 1) & 1), z + (c >> 2))] < 0) inside++
          if (inside === 0 || inside === 8) continue
          let sum: V3 = [0, 0, 0], hits = 0
          for (let axis = 0; axis < 3; axis++)
            for (let k = 0; k < 4; k++) {
              const o = [0, 0, 0]
              o[(axis + 1) % 3] = k & 1
              o[(axis + 2) % 3] = k >> 1
              const e = [...o]
              e[axis] = 1
              const a = field[at(x + o[0], y + o[1], z + o[2])], b = field[at(x + e[0], y + e[1], z + e[2])]
              if (a < 0 === b < 0) continue
              const t = a / (a - b)
              const p: V3 = [o[0], o[1], o[2]]
              p[axis] = t
              sum = add(sum, p)
              hits++
            }
          if (!hits) continue
          const p: V3 = [0, 1, 2].map((i) => lo[i] + ([x, y, z][i] + sum[i] / hits) * step) as V3
          const h = step * 0.5
          const g = norm([
            f([p[0] + h, p[1], p[2]]) - f([p[0] - h, p[1], p[2]]),
            f([p[0], p[1] + h, p[2]]) - f([p[0], p[1] - h, p[2]]),
            f([p[0], p[1], p[2] + h]) - f([p[0], p[1], p[2] - h]),
          ])
          const [col, mat] = color(p)
          ids[at(x, y, z)] = this.v(p, g, col, mat, p[0] * 4, p[2] * 4)
        }
    for (let z = 1; z < n[2] - 1; z++)
      for (let y = 1; y < n[1] - 1; y++)
        for (let x = 1; x < n[0] - 1; x++)
          for (let axis = 0; axis < 3; axis++) {
            const here = at(x, y, z)
            if (field[here] < 0 === field[here + (axis === 0 ? 1 : axis === 1 ? n[0] : n[0] * n[1])] < 0) continue
            const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, w]) => {
              const c = [x, y, z]
              c[(axis + 1) % 3] -= u
              c[(axis + 2) % 3] -= w
              return ids[at(c[0], c[1], c[2])]
            })
            this.index.push(q[0], q[1], q[2], q[0], q[2], q[3])
          }
  }
}

const bezier = (a: V3, b: V3, c: V3, d: V3, n: number): V3[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    const p = mix3(a, b, t), q = mix3(b, c, t), r = mix3(c, d, t)
    return mix3(mix3(p, q, t), mix3(q, r, t), t)
  })

const smin = (a: number, b: number, k: number) => {
  const h = clamp(0.5 + (0.5 * (b - a)) / k)
  return lerp(b, a, h) - k * h * (1 - h)
}
const capsule = (p: V3, a: V3, b: V3, ra: number, rb = ra) => {
  const ab = sub(b, a), ap = sub(p, a)
  const t = clamp(dot(ap, ab) / dot(ab, ab))
  return len(sub(ap, mul(ab, t))) - lerp(ra, rb, t)
}

/**
 * A gloved fist around a shaft that runs along Z through the origin. The palm is
 * on the `side` side and the forearm leaves toward `wrist`.
 */
function glove(m: MeshBuilder, center: V3, side: 1 | -1, elbow: V3) {
  const R = 0.02
  const local = (p: V3): V3 => [(p[0] - center[0]) * side, p[1] - center[1], p[2] - center[2]]
  const wrist: V3 = [0.055, -0.052, 0.045]
  const el: V3 = [(elbow[0] - center[0]) * side, elbow[1] - center[1], elbow[2] - center[2]]
  const arm = norm(sub(el, wrist))
  const ring = (a: number, r: number, z: number): V3 => [Math.cos(a) * r, Math.sin(a) * r, z]
  const fingers: [V3, V3, number][] = []
  for (let f = 0; f < 4; f++) {
    const z = -0.043 + f * 0.0265
    const rad = [0.0125, 0.0135, 0.013, 0.0115][f]
    const reach = R + rad * 0.95
    // Knuckles sit over the top of the shaft; fingertips curl back underneath.
    const angles = [0.35, 1.35, 2.45, 3.6].map((a) => a + (f - 1.5) * 0.05)
    const joints = angles.map((a, i) => ring(a, reach + (i === 0 ? 0.013 : i === 1 ? 0.005 : 0), z + i * 0.002))
    for (let i = 0; i < 3; i++) fingers.push([joints[i], joints[i + 1], rad * (1 - i * 0.07)])
  }
  const hand = (p: V3) => {
    let d = capsule(p, [0.034, -0.012, -0.036], [0.036, -0.018, 0.036], 0.024, 0.026)
    d = smin(d, capsule(p, [0.04, -0.02, 0.02], wrist, 0.026, 0.027), 0.02)
    let fd = 1
    for (const [a, b, r] of fingers) fd = Math.min(fd, capsule(p, a, b, r))
    d = smin(d, fd, 0.007)
    const t0: V3 = [0.03, -0.034, -0.02], t1: V3 = [0.002, -0.041, -0.05], t2: V3 = [-0.024, -0.024, -0.062]
    d = smin(d, Math.min(capsule(p, t0, t1, 0.0155, 0.014), capsule(p, t1, t2, 0.014, 0.0115)), 0.009)
    return d
  }
  const cuffA = add(wrist, mul(arm, 0.028)), cuffB = add(wrist, mul(arm, 0.085))
  const sleeveA = add(wrist, mul(arm, 0.07)), sleeveB = add(wrist, mul(arm, 0.62))
  const f = (p: V3) => {
    const q = local(p)
    const cuff = capsule(q, cuffA, cuffB, 0.034, 0.041)
    const along = dot(sub(q, wrist), arm)
    const folds = 0.0035 * Math.sin(along * 95 + q[0] * 40) * clamp((along - 0.09) * 14)
    const sleeve = capsule(q, sleeveA, sleeveB, 0.036, 0.066) + folds
    // Where the hand is too far away to blend into the cuff, skip its many parts.
    const fist = len(sub(q, [0.015, -0.02, -0.005])) - 0.115
    return Math.min(fist > cuff + 0.012 ? cuff : smin(hand(q), cuff, 0.012), sleeve)
  }
  const pts = [center, elbow, add(center, [0.1, 0.09, 0.1]), add(center, [-0.1, -0.1, -0.1])]
  const lo = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i])) - 0.02) as V3
  const hi = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])) + 0.02) as V3
  m.sdf(f, lo, hi, 0.0062, (p) => {
    const q = local(p)
    const along = dot(sub(q, wrist), arm)
    if (along > 0.088) return [[0.2, 0.23, 0.17], MAT.fabric]
    const seam = Math.abs(along - 0.075) < 0.006 ? 0.55 : 1
    return [mul(along > 0.02 ? [0.21, 0.13, 0.065] : [0.12, 0.062, 0.028], seam), MAT.leather]
  })
}

export type MeshName = keyof ReturnType<typeof buildMeshes>['ranges']

/** `small` grows simpler palms, for phones. */
export function buildMeshes(small = false) {
  const m = new MeshBuilder()
  const ranges = {} as Record<string, { first: number; count: number }>
  const part = <N extends string>(name: N, build: () => void) => {
    const first = m.index.length
    build()
    ranges[name] = { first, count: m.index.length - first }
  }

  // Scythe: shaft along Z with the blade end at -Z and the blade pointing to -X.
  const shaft = bezier([0, -0.03, 0.75], [0, 0.03, 0.2], [0, -0.03, -0.5], [0, 0.05, -1.22], 26)
  part('scythe', () => {
    m.tube(shaft, (t) => lerp(0.0205, 0.0165, t), [0.3, 0.18, 0.09], MAT.wood, 14)
    // Iron collar that clamps the blade to the shaft.
    m.tube([[0, 0.034, -1.09], [0, 0.047, -1.2]], () => 0.024, [0.25, 0.25, 0.26], MAT.steel, 14)
    m.tube([[0.012, 0.05, -1.2], [-0.05, 0.05, -1.225]], () => 0.013, [0.25, 0.25, 0.26], MAT.steel, 8)
    const N = 40
    const spine = bezier([0.02, 0.05, -1.22], [-0.26, 0.058, -1.31], [-0.62, 0.05, -1.24], [-0.92, 0.02, -0.93], N)
    const rows = spine.map((p, i) => {
      const t = i / N
      const dir = norm(sub(spine[Math.min(N, i + 1)], spine[Math.max(0, i - 1)]))
      const inward = norm(cross([0, 1, 0], dir))
      const toPlayer = inward[2] > 0 ? inward : mul(inward, -1)
      const width = 0.088 * Math.min(1, 0.55 + t * 3) * Math.sqrt(1 - t ** 3) + 0.001
      return {
        t,
        rib: add(p, [0, 0.007 * (1 - t ** 3), 0]),
        back: p,
        mid: add(p, add(mul(toPlayer, width * 0.62), [0, -0.0015, 0])),
        edge: add(p, add(mul(toPlayer, width), [0, -0.005, 0])),
      }
    })
    const dark: V3 = [0.34, 0.35, 0.37], bright: V3 = [0.92, 0.93, 0.95]
    for (let i = 0; i < N; i++) {
      const a = rows[i], b = rows[i + 1]
      const strip = (k1: 'rib' | 'back' | 'mid', k2: 'back' | 'mid' | 'edge', c: V3, up: number) => {
        const q = [a[k1], b[k1], b[k2], a[k2]].map((p) => add(p, [0, up * 0.0016, 0])) as [V3, V3, V3, V3]
        const uv = [a.t, 0, b.t, 0, b.t, 1, a.t, 1]
        const start = m.count
        m.quad(...(up > 0 ? q : ([q[3], q[2], q[1], q[0]] as typeof q)), c, MAT.steel, uv)
        // Point every top face up, whichever way the arc winds.
        if (m.verts[start * MESH_STRIDE + 4] * up < 0)
          for (let k = start; k < m.count; k++) for (let c2 = 3; c2 < 6; c2++) m.verts[k * MESH_STRIDE + c2] *= -1
      }
      for (const up of [1, -1]) {
        strip('rib', 'back', dark, up)
        strip('back', 'mid', dark, up)
        strip('mid', 'edge', bright, up)
      }
    }
    glove(m, [0, 0.004, 0.2], 1, [0.2, -0.3, 0.62])
  })
  // The front hand is its own mesh, so it can let go of the scythe.
  part('grip', () => glove(m, [0, -0.004, -0.27], -1, [-0.3, -0.36, 0.2]))
  // A left fist around an upright pole. Modeled along Z, then stood up in game.ts.
  part('fist', () => glove(m, [0, 0, 0], 1, [0.16, -0.3, 0.34]))

  // Flag: pole up +Y from the ground, cloth streaming to +X from the top.
  part('flagPole', () => {
    m.tube([[0, 0, 0], [0, POLE / 2, 0], [0, POLE, 0]], () => 0.017, [0.8, 0.78, 0.72], MAT.paint, 8)
    m.tube([[0, POLE - 0.02, 0], [0, POLE + 0.01, 0], [0, POLE + 0.05, 0]], (t) => 0.034 * (1 - Math.abs(t - 0.5)), [0.8, 0.62, 0.25], MAT.steel, 8)
  })
  part('flagCloth', () => {
    // Only the grid matters here: the simulation supplies the positions.
    const W = CLOTH_W, H = CLOTH_H
    const start = m.count
    for (let j = 0; j <= H; j++)
      for (let i = 0; i <= W; i++) {
        const u = i / W, v = j / H
        m.v([u, -v, 0], [0, 0, 1], [0.4, 0.004, 0.008], MAT.cloth, u, v)
      }
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const a = start + j * (W + 1) + i
        m.index.push(a, a + W + 1, a + 1, a + 1, a + W + 1, a + W + 2)
      }
  })

  part('sign', () => m.plaque(0.62, 0.62, 0.022, 0.09, [0.93, 0.9, 0.8], MAT.sign, [0.3, 0.28, 0.25]))
  part('stake', () => m.tube([[0, -0.2, 0], [0, 0.2, 0], [0, 0.5, 0]], () => 0.016, [0.24, 0.2, 0.17], MAT.wood, 7))

  part('post', () => {
    m.tube([[0, -0.4, 0], [0.01, 0.6, 0.005], [-0.005, 1.3, 0], [0, 1.72, 0]], (t) => 0.062 - t * 0.008, [0.4, 0.33, 0.26], MAT.wood, 9)
    for (const y of [0.45, 0.95, 1.45])
      m.tube([[0, y - 0.012, 0], [0, y + 0.012, 0]], () => 0.066, [0.3, 0.17, 0.1], MAT.steel, 9)
  })
  part('wire', () => {
    // One span of three sagging barbed strands, one unit long on X.
    for (const y of [0.45, 0.95, 1.45]) {
      const at = (t: number): V3 => [t, y - 0.09 * 4 * t * (1 - t), 0]
      m.tube(Array.from({ length: 13 }, (_, i) => at(i / 12)), () => 0.0045, [0.34, 0.2, 0.13], MAT.steel, 4)
      for (let i = 1; i < 18; i++) {
        const p = at(i / 18), a = i * 2.4
        const d: V3 = [0.004, Math.cos(a) * 0.035, Math.sin(a) * 0.035]
        m.tube([sub(p, d), add(p, d)], () => 0.0032, [0.34, 0.2, 0.13], MAT.steel, 3)
      }
    }
  })

  part('palm', () => {
    const trunk = bezier([0, -0.6, 0], [0.5, 2.6, 0.1], [0.2, 5.6, 0.2], [1.5, 8.6, 0.3], 26)
    m.tube(trunk, (t) => lerp(0.21, 0.115, t) + (t < 0.08 ? (0.08 - t) * 1.6 : 0), [0.42, 0.35, 0.27], MAT.wood, 10)
    const top = trunk[trunk.length - 1]
    for (let k = 0; k < 6; k++) {
      const a = k * 1.05
      m.tube([add(top, [Math.cos(a) * 0.12, -0.22, Math.sin(a) * 0.12]), add(top, [Math.cos(a) * 0.17, -0.36, Math.sin(a) * 0.17]), add(top, [Math.cos(a) * 0.15, -0.5, Math.sin(a) * 0.15])],
        (t) => 0.115 * Math.sin(Math.PI * (0.18 + t * 0.7)), [0.34, 0.3, 0.1], MAT.paint, 8)
    }
    const FRONDS = 19
    for (let f = 0; f < FRONDS; f++) {
      const a = f * 2.399, lift = 1 - (f / FRONDS) * 1.75
      const d: V3 = [Math.cos(a), 0, Math.sin(a)]
      const L = 3.1 + 0.5 * Math.sin(f * 5.1)
      const N = small ? 26 : 46
      const rib = bezier(top, add(top, add(mul(d, L * 0.35), [0, 0.55 + lift * 0.75, 0])),
        add(top, add(mul(d, L * 0.8), [0, 0.2 + lift * 0.7, 0])), add(top, add(mul(d, L), [0, -1.25 + lift * 0.9, 0])), N)
      m.tube(rib, (t) => 0.024 * (1 - t) + 0.004, [0.36, 0.38, 0.12], MAT.leaf, 4)
      // The lowest fronds are the oldest: drier, and limp.
      const old = clamp((f / FRONDS - 0.62) / 0.38)
      for (let i = 3; i < N; i++) {
        const t = i / N
        const dir = norm(sub(rib[i + 1], rib[i - 1]))
        const out = norm(cross(dir, [0, 1, 0]))
        for (const s of [-1, 1]) {
          const odd = (k: number) => { const v = Math.sin(f * 37.7 + i * 12.99 + s * 4.1 + k * 78.2) * 43758.5; return v - Math.floor(v) }
          const reach = (0.95 * Math.sin(Math.PI * (0.14 + t * 0.74)) + 0.06) * (0.82 + 0.3 * odd(1))
          // Leaflets sweep toward the tip of the frond, more so near its end.
          const lead = norm(add(mul(out, s), mul(dir, 0.35 + 1.1 * t * t + 0.25 * odd(2))))
          const sag = reach * (0.28 + 0.4 * odd(3) + 0.5 * old)
          const at = (k: number): V3 => add(rib[i], add(mul(lead, reach * k * (1 - 0.18 * k * k)), [0, 0.1 * k * reach - sag * k * k, 0]))
          const wide = small ? 0.034 : 0.023
          const w = add(mul(dir, wide), [0, wide * (odd(4) - 0.3) * 0.9, 0])
          const fresh = mix3([0.1, 0.22, 0.035], [0.24, 0.34, 0.07], clamp(t * 0.5 + odd(5) * 0.45))
          const color = mix3(fresh, [0.38, 0.28, 0.11], clamp(old * (0.5 + 0.6 * odd(6))))
          const cuts: [number, number][] = small ? [[0, 0.5], [0.5, 1], [1, 0.08]] : [[0, 0.4], [0.35, 1], [0.7, 0.75], [1, 0.05]]
          for (let c = 1; c < cuts.length; c++) {
            const [k0, w0] = cuts[c - 1], [k1, w1] = cuts[c], p = at(k0), q = at(k1)
            m.quad(sub(p, mul(w, w0)), add(p, mul(w, w0)), add(q, mul(w, w1)), sub(q, mul(w, w1)), color, MAT.leaf)
          }
        }
      }
    }
  })

  return {
    verts: new Float32Array(m.verts),
    index: new Uint32Array(m.index),
    ranges: ranges as Record<
      'scythe' | 'grip' | 'fist' | 'flagPole' | 'flagCloth' | 'sign' | 'stake' | 'post' | 'wire' | 'palm',
      { first: number; count: number }
    >,
  }
}
