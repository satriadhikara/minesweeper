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
/**
 * A clifftop plateau at height 0 around the origin. The sea lies north (-Z) and
 * east, and low hills roll off to the south. land.wgsl repeats this and adds the
 * mountains in the west and the islands.
 */
export function terrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z)
  let coast = z + 33 + 9 * vnoise(x * 0.024, 3.1) + 5 * vnoise(x * 0.075, z * 0.06)
  coast += Math.max(0, -x - 42) * 1.05
  coast -= Math.max(0, x - 34) * 0.85
  coast += r > 120 ? 30 * fbm(x * 0.006, z * 0.006, 3) : 0

  let land = 1.6 * fbm(x * 0.03, z * 0.03, 3) * smooth(13, 38, r)
  land += smooth(35, 420, z) * (40 + 60 * fbm(x * 0.004, z * 0.004, 4))
  const cliff = smooth(-11, 1.5, coast + 3.5 * fbm(x * 0.16, z * 0.16, 3))
  return lerp(SEA - 16 - 10 * smooth(0, 200, -coast), land, cliff)
}

/** A polar grid, dense where the mountains stand. The shader supplies the heights. */
/** Outside a middle disc the mesh is cut like a cake, so slices out of view can be skipped. */
export const SLICES = 16
/** `small` makes a coarser mesh, for phones. */
export function buildTerrain(small = false) {
  const ANG = small ? 512 : 1536, less = small ? 0.42 : 1
  const rings = [0]
  const spread = (to: number, n: number) => {
    const from = rings[rings.length - 1] || 0.6, start = rings.length === 1 ? 0 : 1
    n = Math.round(n * less)
    for (let i = start; i < n + start; i++) rings.push(from * (to / from) ** (i / (n + start - 1)))
  }
  spread(13, 90)
  spread(110, 50)
  spread(2300, 230)
  spread(4300, 25)
  const W = ANG + 1
  const data = new Float32Array(W * rings.length * 2)
  const dry = new Uint8Array(W * rings.length), high = new Float32Array(W * rings.length)
  rings.forEach((r, j) => {
    for (let i = 0; i <= ANG; i++) {
      // West gets twice the share of the angles that the open sea in the east gets.
      const u = (i % ANG) / ANG
      const a = u * Math.PI * 2 + Math.sin(u * Math.PI * 2) * 0.33
      const x = Math.sin(a) * r, z = -Math.cos(a) * r, k = j * W + i
      data.set([x, z], k * 2)
      const isle = r > 1500 && z < -900 && x > -900
      high[k] = terrainHeight(x, z)
      dry[k] = +(isle || r < 60 || high[k] > SEA - 15.5)
    }
  })
  // Leave out the sea floor.
  const index = new Uint32Array(ANG * (rings.length - 1) * 6)
  let o = 0
  const step = ANG / SLICES, reach = rings[rings.length - 1] * 1.05
  // The player stays inside the disc.
  const disc = rings.findIndex((r) => r > 20)
  const cut = (rows: [number, number], cols: [number, number]) => {
    const first = o
    for (let j = rows[0]; j < rows[1]; j++)
      for (let i = cols[0]; i < cols[1]; i++) {
        const a = j * W + i, b = a + 1, c = a + W, d = c + 1
        if (!(dry[a] || dry[b] || dry[c] || dry[d])) continue
        index.set([a, b, c, b, d, c], o)
        o += 6
      }
    return { first, count: o - first }
  }
  const middle = cut([0, disc], [0, ANG])
  const slices = Array.from({ length: SLICES }, (_, s) => {
    const cols: [number, number] = [s * step, (s + 1) * step]
    // The corners of a wedge around the slice. The land drawn is rougher than `high`.
    let top = 0
    for (let j = disc; j < rings.length; j++) for (let i = cols[0]; i <= cols[1]; i++) top = Math.max(top, high[j * W + i])
    top = top * 1.4 + 40
    const corners = cols.flatMap((i) => [rings[disc] * 0.95, reach].flatMap((r) => {
      const at = (W + i) * 2, k = r / Math.hypot(data[at], data[at + 1])
      return [-90, top].map((y): [number, number, number] => [data[at] * k, y, data[at + 1] * k])
    }))
    return { ...cut([disc, rings.length - 1], cols), corners }
  })
  return { data, index: index.slice(0, o), middle, slices }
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
