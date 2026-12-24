import { clamp, lerp, smooth } from './math'

export const SEA = -46

function hash(x: number, y: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
export function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y)
  const fx = x - xi, fy = y - yi
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), u), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v) * 2 - 1
}
function fbm(x: number, y: number, oct: number) {
  let s = 0, a = 0.5
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, y)
    const nx = 1.6 * x + 1.2 * y
    y = -1.2 * x + 1.6 * y + 17.3
    x = nx
    a *= 0.5
  }
  return s
}
function ridged(x: number, y: number, oct: number) {
  let s = 0, a = 0.55, w = 1
  for (let i = 0; i < oct; i++) {
    const n = (1 - Math.abs(vnoise(x, y))) ** 2 * w
    s += a * n
    w = clamp(n * 1.6)
    const nx = 1.6 * x + 1.2 * y
    y = -1.2 * x + 1.6 * y + 31.7
    x = nx
    a *= 0.48
  }
  return s
}

const ISLANDS = [
  [520, -2300, 330, 150],
  [1050, -2050, 210, 85],
  [-260, -2900, 420, 190],
  [1900, -1500, 380, 160],
]

/**
 * A clifftop plateau at height 0 around the origin. The sea lies north (-Z) and
 * east, green ridges rise in the west, and low hills roll off to the south.
 */
export function terrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z)
  let coast = z + 33 + 9 * vnoise(x * 0.024, 3.1) + 5 * vnoise(x * 0.075, z * 0.06)
  coast += Math.max(0, -x - 42) * 1.05
  coast -= Math.max(0, x - 34) * 0.85
  coast += r > 120 ? 30 * fbm(x * 0.006, z * 0.006, 3) : 0

  let land = 1.6 * fbm(x * 0.03, z * 0.03, 3) * smooth(13, 38, r)
  land += smooth(35, 420, z) * (40 + 60 * fbm(x * 0.004, z * 0.004, 4))
  const mask = smooth(90, 620, -x - z * 0.12) * smooth(-20, 260, coast)
  if (mask > 0) {
    const wx = x + 60 * vnoise(x * 0.004, z * 0.004)
    const wz = z + 60 * vnoise(x * 0.004 + 9, z * 0.004)
    land += mask * (40 + 470 * ridged(wx * 0.0021 + 4.2, wz * 0.0021 + 1.7, 7) ** 1.35)
  }

  const cliff = smooth(-11, 1.5, coast + 3.5 * fbm(x * 0.16, z * 0.16, 3))
  let h = lerp(SEA - 16 - 10 * smooth(0, 200, -coast), land, cliff)

  for (const [ix, iz, size, top] of ISLANDS) {
    const d = Math.hypot(x - ix, (z - iz) * 1.3) / size
    if (d < 1.2) {
      const isle = SEA - 14 + (top + 14) * smooth(1.05, 0.15, d) * (0.55 + 0.75 * ridged(x * 0.004, z * 0.004, 5))
      h = Math.max(h, isle)
    }
  }
  return h
}

/** A polar grid, so triangle size grows with distance from the field. */
export function buildTerrain() {
  const ANG = 1024, RAD = 330, R0 = 0.6, R1 = 4200
  const heights = new Float32Array((ANG + 1) * RAD)
  const pos = new Float32Array((ANG + 1) * RAD * 3)
  for (let j = 0; j < RAD; j++) {
    const r = j === 0 ? 0 : R0 * (R1 / R0) ** ((j - 1) / (RAD - 2))
    for (let i = 0; i <= ANG; i++) {
      const a = ((i % ANG) / ANG) * Math.PI * 2
      const x = Math.sin(a) * r, z = -Math.cos(a) * r
      const k = j * (ANG + 1) + i
      heights[k] = terrainHeight(x, z)
      pos.set([x, heights[k], z], k * 3)
    }
  }
  const data = new Float32Array((ANG + 1) * RAD * 6)
  for (let j = 0; j < RAD; j++)
    for (let i = 0; i <= ANG; i++) {
      const k = j * (ANG + 1) + i
      const l = j * (ANG + 1) + ((i + ANG - 1) % ANG)
      const rr = j * (ANG + 1) + ((i + 1) % ANG)
      const d = Math.max(0, j - 1) * (ANG + 1) + i
      const u = Math.min(RAD - 1, j + 1) * (ANG + 1) + i
      let nx = 0, ny = 1, nz = 0
      if (j > 0) {
        const ax = pos[rr * 3] - pos[l * 3], ay = pos[rr * 3 + 1] - pos[l * 3 + 1], az = pos[rr * 3 + 2] - pos[l * 3 + 2]
        const bx = pos[u * 3] - pos[d * 3], by = pos[u * 3 + 1] - pos[d * 3 + 1], bz = pos[u * 3 + 2] - pos[d * 3 + 2]
        nx = by * az - bz * ay
        ny = bz * ax - bx * az
        nz = bx * ay - by * ax
        const s = (ny < 0 ? -1 : 1) / Math.hypot(nx, ny, nz)
        nx *= s; ny *= s; nz *= s
      }
      data.set([pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2], nx, ny, nz], k * 6)
    }
  const index = new Uint32Array(ANG * (RAD - 1) * 6)
  let o = 0
  for (let j = 0; j < RAD - 1; j++)
    for (let i = 0; i < ANG; i++) {
      const a = j * (ANG + 1) + i, b = a + 1, c = a + ANG + 1, d = c + 1
      index.set([a, b, c, b, d, c], o)
      o += 6
    }
  return { data, index }
}

/** Height lookup used to draw foam where the sea meets land and to seat grass. */
export const HEIGHT_SIZE = 640
export const HEIGHT_SPAN = 900
export function buildHeightMap() {
  const out = new Float32Array(HEIGHT_SIZE * HEIGHT_SIZE)
  for (let j = 0; j < HEIGHT_SIZE; j++)
    for (let i = 0; i < HEIGHT_SIZE; i++) {
      // Squared spacing puts most of the texels near the field.
      const u = ((i + 0.5) / HEIGHT_SIZE) * 2 - 1, v = ((j + 0.5) / HEIGHT_SIZE) * 2 - 1
      out[j * HEIGHT_SIZE + i] = terrainHeight(u * Math.abs(u) * HEIGHT_SPAN, v * Math.abs(v) * HEIGHT_SPAN)
    }
  return out
}

/** Tileable noise. R: soft fbm, G: another fbm, B: fine grain, A: billows. */
export const NOISE_SIZE = 256
export function buildNoise() {
  const S = NOISE_SIZE
  const px = new Uint8Array(S * S * 4)
  const tile = (x: number, y: number, p: number, seed: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy)
    const h = (a: number, b: number) => hash((((a % p) + p) % p) + seed * 101, (((b % p) + p) % p) + seed * 57)
    return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v)
  }
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      let r = 0, g = 0, b = 0, a = 0, amp = 0.5
      for (let o = 0; o < 6; o++) {
        const p = 4 << o
        const x = (i / S) * p, y = (j / S) * p
        r += amp * tile(x, y, p, 1 + o)
        g += amp * tile(x, y, p, 11 + o)
        a += amp * Math.abs(tile(x, y, p, 21 + o) * 2 - 1)
        amp *= 0.5
      }
      for (let o = 0; o < 3; o++) b += [0.4, 0.35, 0.25][o] * tile((i / S) * (32 << o), (j / S) * (32 << o), 32 << o, 31 + o)
      const contrast = (v: number) => clamp((v - 0.5) * 1.55 + 0.5) * 255
      px.set([contrast(r), contrast(g), contrast(b), clamp(a * 1.6) * 255], (j * S + i) * 4)
    }
  return px
}
