export type V3 = [number, number, number]
export type M4 = Float32Array

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
export const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1))
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

/** Column-major product a * b. */
export function mmul(a: M4, b: M4): M4 {
  const o = new Float32Array(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return o
}

export const translate = (x: number, y: number, z: number): M4 =>
  new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1])
export const scale = (x: number, y = x, z = x): M4 =>
  new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1])
export const rotX = (a: number): M4 => {
  const c = Math.cos(a), s = Math.sin(a)
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1])
}
export const rotY = (a: number): M4 => {
  const c = Math.cos(a), s = Math.sin(a)
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1])
}
export const rotZ = (a: number): M4 => {
  const c = Math.cos(a), s = Math.sin(a)
  return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
}
export const chain = (...m: M4[]) => m.reduce(mmul)

/** Reversed depth with an infinite far plane: 1 at the near plane, 0 at infinity. */
export function perspective(fovY: number, aspect: number, near: number): M4 {
  const f = 1 / Math.tan(fovY / 2)
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, 0, -1, 0, 0, near, 0])
}

/** Camera to world, looking down -Z. Yaw turns left, pitch looks up, roll tilts. */
export const cameraWorld = (p: V3, yaw: number, pitch: number, roll: number) =>
  chain(translate(...p), rotY(yaw), rotX(pitch), rotZ(roll))

/** Inverse of a rotation plus translation. */
export function rigidInverse(m: M4): M4 {
  const o = new Float32Array(16)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[c * 4 + r] = m[r * 4 + c]
  for (let r = 0; r < 3; r++) o[12 + r] = -(m[r * 4] * m[12] + m[r * 4 + 1] * m[13] + m[r * 4 + 2] * m[14])
  o[15] = 1
  return o
}

/** Orthographic light matrix that covers a sphere at the origin. Depth is 0 to 1. */
export function lightMatrix(dir: V3, radius: number): M4 {
  const right = norm(cross([0, 1, 0], dir))
  const up = cross(dir, right)
  const s = 1 / radius
  const d = 1 / (radius * 4)
  return new Float32Array([
    right[0] * s, up[0] * s, -dir[0] * d, 0,
    right[1] * s, up[1] * s, -dir[1] * d, 0,
    right[2] * s, up[2] * s, -dir[2] * d, 0,
    0, 0, 0.5, 1,
  ])
}

export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Vertical field of view, opened up on narrow screens so enough still shows at the sides. */
export const widen = (fov: number, aspect: number) => Math.max(fov, 2 * Math.atan(0.5 / aspect))
