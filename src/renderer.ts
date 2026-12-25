import bakeSrc from './shaders/skybake.wgsl' with { type: 'text' }
import commonSrc from './shaders/common.wgsl' with { type: 'text' }
import landSrc from './shaders/land.wgsl' with { type: 'text' }
import grassSrc from './shaders/grass.wgsl' with { type: 'text' }
import meshSrc from './shaders/mesh.wgsl' with { type: 'text' }
import particleSrc from './shaders/particles.wgsl' with { type: 'text' }
import postSrc from './shaders/post.wgsl' with { type: 'text' }
import treesSrc from './shaders/trees.wgsl' with { type: 'text' }
import worldSrc from './shaders/world.wgsl' with { type: 'text' }
import { CELLS, COLS } from './board'
import { cameraWorld, clamp, lightMatrix, mmul, norm, perspective, rigidInverse, widen, type M4, type V3 } from './math'
import { buildMeshes, MESH_STRIDE } from './mesh'
import { CLOTH_POINTS } from './physics'
import type { WebGL } from './webgl'
import { buildNoise, buildTerrain, NOISE_SIZE, terrainHeight } from './terrain'

export const PLOT = 2.2
export const HALF = (COLS * PLOT) / 2
export const SUN_DIR = norm([0.34, 0.31, -0.89])

const MAX_BLADES = 4096
const MAX_INST = 512
const MAX_CLOTHS = 128
export const MAX_EVENTS = 128
export const MAX_PUFFS = 900
const HDR: GPUTextureFormat = 'rgba16float'
const SAMPLES = 4
const SHADOW_RADIUS = 27
const BLOOM_LEVELS = 6
/** These match common.wgsl and trees.wgsl. */
const LAND_SIZE = 2048
const TREE_GRID = 480
const TREE_KINDS = 16
const TREE_LEAVES = 9000
const MAX_TREES = 200000
/** Alpha holds the distance. WebGL cannot write it for trees, so they keep this one. */
const TREE_DEPTH = 1500

export interface Camera { pos: V3; yaw: number; pitch: number; roll: number; fov: number }
export interface Instance {
  mesh: MeshName; model: M4; tint?: V3; digit?: number; phase?: number; glow?: number
  /** Drawn in front of the world. 'tool' uses a narrower lens, 'real' the one the world has. */
  hand?: 'tool' | 'real'
  /** Simulated cloth positions, which `model` then moves. */
  cloth?: Float32Array
}
/** Camera to world. */
export const cameraMatrix = (c: Camera) => cameraWorld(c.pos, c.yaw, c.pitch, c.roll)
type MeshName = keyof ReturnType<typeof buildMeshes>['ranges']

export interface PlotState { origin: [number, number]; cutT: number; growT: number; tint: number; blown: boolean }
/** Particle bursts. The kinds match the branches in particles.wgsl. */
export const BURST = { clippings: 0, clods: 1, sparks: 2, seeds: 3, pollen: 4 } as const
export interface Burst { pos: V3; time: number; dir: V3; kind: number; seed: number; life: number; count: number }
export interface Puff { pos: V3; size: number; color: V3; alpha: number; heat: number; spin: number; seed: number; erode: number }

export interface View {
  camera: Camera
  time: number
  wall: number
  sky: number
  player: V3
  partRadius: number
  plots: PlotState[]
  blasts: { pos: V3; time: number }[]
  instances: Instance[]
  bursts: Burst[]
  puffs: Puff[]
  shock: number
  blur: number
  desaturate: number
}

export interface Quality { pixels: number; density: number }
export const QUALITY: Record<string, Quality> = {
  low: { pixels: 1.3e6, density: 0.5 },
  medium: { pixels: 2.4e6, density: 0.8 },
  high: { pixels: 4.2e6, density: 1 },
}

/** The same choices on phones, whose GPUs do a small fraction of the work. */
export const PHONE_QUALITY: typeof QUALITY = {
  low: { pixels: 0.7e6, density: 0.28 },
  medium: { pixels: 1.1e6, density: 0.45 },
  high: { pixels: 1.8e6, density: 0.7 },
}

const shaderConsts = (small: boolean) => ({ LITE: `${small}`, SHADOW_SIZE: small ? '1024.0' : '2048.0' })

export class Renderer {
  quality: Quality = QUALITY.high
  /** Drops below 1 when the GPU cannot keep up. */
  scale = 1
  readonly aspect = () => this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight)

  private frame = new Float32Array(144)
  private frames = 0
  private lastWall = -1
  private prevViewProj?: M4
  private targets?: ReturnType<Renderer['makeTargets']>
  private chunkData: Float32Array<ArrayBuffer>
  private chunkMeta: { x: number; z: number; y: number; r: number; plot: number }[] = []

  private constructor(
    private canvas: HTMLCanvasElement,
    private device: GPUDevice,
    private context: GPUCanvasContext,
    private g: Awaited<ReturnType<typeof buildResources>>,
  ) {
    const chunks: number[] = []
    for (let i = 0; i < CELLS; i++) {
      const x = (i % COLS) * PLOT - HALF, z = Math.floor(i / COLS) * PLOT - HALF
      chunks.push(x, z, PLOT, i, 7, 2300, 0, i + 1)
      this.chunkMeta.push({ x: x + PLOT / 2, z: z + PLOT / 2, y: 1, r: 2.7, plot: i })
    }
    const T = HALF / 3, N = 15
    for (let j = -N; j < N; j++)
      for (let i = -N; i < N; i++) {
        if (i >= -3 && i < 3 && j >= -3 && j < 3) continue
        const x = i * T, z = j * T
        const hs = [[0, 0], [T, 0], [0, T], [T, T], [T / 2, T / 2]].map(([a, b]) => terrainHeight(x + a, z + b))
        if (Math.max(...hs) < -3.5 || Math.hypot(x, z) > 50) continue
        chunks.push(x, z, T, -1, 5, 1500, 0, chunks.length / 8 + 100)
        this.chunkMeta.push({ x: x + T / 2, z: z + T / 2, y: hs[4], r: 3.4, plot: -1 })
      }
    this.chunkData = new Float32Array(chunks)
  }

  /** `small` is for phones: lighter bakes in shorter steps, coarser land and cheaper effects. */
  static async create(canvas: HTMLCanvasElement, small: boolean, progress: (t: number) => void) {
    // Add ?webgl to the address to try the fallback in a browser that has WebGPU.
    const forced = new URLSearchParams(location.search).has('webgl')
    const adapter = forced ? null : await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null)
    const device = await adapter?.requestDevice().catch(() => null)
    if (!device) {
      const { openWebGL } = await import('./webgl')
      const webgl = openWebGL(canvas, shaderConsts(small))
      if (!webgl) throw new Error('no-graphics')
      return new Renderer(canvas, webgl.device, webgl.context, await buildResources(webgl.device, webgl.format, small, progress, webgl))
    }
    device.addEventListener('uncapturederror', (e) => console.error('WebGPU:', e.error.message))
    const context = canvas.getContext('webgpu')!
    const format = navigator.gpu.getPreferredCanvasFormat()
    context.configure({ device, format, alphaMode: 'opaque' })
    return new Renderer(canvas, device, context, await buildResources(device, format, small, progress))
  }

  get lost() {
    return this.device.lost
  }

  private makeTargets(w: number, h: number) {
    const d = this.device
    const tex = (width: number, height: number, format: GPUTextureFormat, sampleCount = 1) =>
      d.createTexture({
        size: [Math.max(1, width), Math.max(1, height)], format, sampleCount,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | (sampleCount > 1 ? 0 : GPUTextureUsage.TEXTURE_BINDING),
      })
    const msaa = tex(w, h, HDR, SAMPLES)
    const depth = d.createTexture({ size: [w, h], format: 'depth32float', sampleCount: SAMPLES, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING })
    const hdr = tex(w, h, HDR)
    const rays = tex(w >> 2, h >> 2, HDR)
    // Phones go without ambient occlusion.
    const ao = this.g.small ? [] : [0, 1].map(() => tex(w >> 1, h >> 1, HDR))
    const bloom = Array.from({ length: BLOOM_LEVELS }, (_, i) => tex(w >> (i + 1), h >> (i + 1), HDR))
    const v = (t: GPUTexture) => t.createView()
    const post = (src: GPUTexture, mode = 0, a = this.g.black, b = this.g.black, c = this.g.black, e = this.g.black) => {
      const u = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      d.queue.writeBuffer(u, 0, new Float32Array([1 / src.width, 1 / src.height, mode, 0]))
      return d.createBindGroup({
        layout: this.g.postLayout,
        entries: [v(src), v(a), v(b)].map((resource, binding) => ({ binding, resource: resource as GPUBindingResource }))
          .concat([{ binding: 3, resource: { buffer: u } }, { binding: 4, resource: v(c) }, { binding: 5, resource: v(e) }]),
      })
    }
    return {
      w, h, all: [msaa, depth, hdr, rays, ...ao, ...bloom],
      msaa: v(msaa), depth: v(depth), hdr: v(hdr), rays: v(rays), bloom: bloom.map(v),
      down: bloom.map((_, i) => post(i ? bloom[i - 1] : hdr, i ? 0 : 1)),
      up: bloom.slice(1).map((b) => post(b)),
      depthGroup: d.createBindGroup({ layout: this.g.depthLayout, entries: [this.g.webgl ? { binding: 1, resource: v(hdr) } : { binding: 0, resource: v(depth) }] }),
      raysGroup: post(hdr),
      ao: ao.map(v), aoGroups: ao.map((_, i) => post(i ? ao[0] : hdr)),
      final: post(hdr, 0, bloom[0], rays, ao[1], this.g.exposureTex),
      exposure: post(hdr),
    }
  }

  render(view: View) {
    const { device: d, g } = this
    const cssW = this.canvas.clientWidth, cssH = this.canvas.clientHeight
    if (!cssW || !cssH) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const fit = Math.min(1, Math.sqrt(this.quality.pixels / (cssW * cssH * dpr * dpr))) * this.scale * dpr
    const w = Math.max(2, Math.round(cssW * fit)), h = Math.max(2, Math.round(cssH * fit))
    if (!this.targets || this.targets.w !== w || this.targets.h !== h) {
      this.canvas.width = w
      this.canvas.height = h
      this.targets?.all.forEach((t) => t.destroy())
      this.targets = this.makeTargets(w, h)
    }
    const t = this.targets

    // Phones thin out the grass along with the pixels, and draw shadows every other frame.
    const density = this.quality.density * (g.small ? this.scale : 1)
    const shade = !g.small || this.frames % 2 === 0
    this.frames++

    // Camera and per-frame constants.
    const cam = view.camera
    const aspect = w / h
    const world = cameraMatrix(cam)
    const inv = rigidInverse(world)
    const viewProj = mmul(perspective(cam.fov, aspect, 0.05), inv)
    const handProj = mmul(perspective(widen(1.08, aspect), aspect, 0.05), inv)
    const tan = Math.tan(cam.fov / 2)
    const f = this.frame
    f.set(viewProj, 0)
    f.set(this.prevViewProj ?? viewProj, 16)
    f.set(g.sunViewProj, 32)
    f.set(handProj, 48)
    f.set([...cam.pos, view.time], 64)
    f.set([world[0] * tan * aspect, world[1] * tan * aspect, world[2] * tan * aspect, w], 68)
    f.set([world[4] * tan, world[5] * tan, world[6] * tan, h], 72)
    f.set([-world[8], -world[9], -world[10], (2 * tan) / h], 76)
    f.set([...SUN_DIR, view.sky], 80)
    f.set([...view.player, view.partRadius], 84)
    f.set([view.shock, view.blur, view.blasts.length, density], 88)
    f.set([view.wall, view.desaturate, aspect, 0.42], 92)
    view.blasts.slice(0, 12).forEach((b, i) => f.set([...b.pos, b.time], 96 + i * 4))
    d.queue.writeBuffer(g.frameBuf, 0, f)
    this.prevViewProj = viewProj

    const plots = new Float32Array(CELLS * 8)
    view.plots.forEach((p, i) => plots.set([...p.origin, p.cutT, p.growT, p.tint, p.blown ? 1 : 0, 0, 0], i * 8))
    d.queue.writeBuffer(g.plotBuf, 0, plots)

    // Pick visible grass chunks and their level of detail.
    const planes = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
    ].map(([sx, sy]) => {
      const p = [0, 1, 2, 3].map((c) => viewProj[c * 4 + 3] + sx * viewProj[c * 4] + sy * viewProj[c * 4 + 1])
      const l = Math.hypot(p[0], p[1], p[2])
      return p.map((x) => x / l)
    })
    const inView = (x: number, y: number, z: number, r: number) => planes.every((p) => p[0] * x + p[1] * y + p[2] * z + p[3] > -r)
    const draws: { i: number; verts: number; count: number; visible: boolean; shadow: boolean }[] = []
    this.chunkMeta.forEach((c, i) => {
      const dist = Math.max(0, Math.hypot(c.x - cam.pos[0], c.y - cam.pos[1], c.z - cam.pos[2]) - c.r)
      const visible = inView(c.x, c.y, c.z, c.r)
      // The low sun throws shadows about seven meters, into view from just outside it.
      const shadow = shade && Math.hypot(c.x, c.z) < SHADOW_RADIUS + 1 && inView(c.x, c.y, c.z, c.r + 9)
      if (!visible && !shadow) return
      const segs = g.small ? (dist < 4 ? 5 : dist < 12 ? 4 : 3) : dist < 5 ? 7 : dist < 12 ? 5 : dist < 24 ? 4 : 3
      const s = clamp((dist - 4) / 26)
      const keep = (1 - 0.74 * s * s * (3 - 2 * s)) * density
      const settled = c.plot >= 0 && view.time - view.plots[c.plot].cutT > 6
      this.chunkData[i * 8 + 4] = segs
      this.chunkData[i * 8 + 6] = settled ? 1 : 0
      draws.push({ i, verts: segs * 2 + 1, count: Math.ceil(this.chunkData[i * 8 + 5] * keep), visible, shadow })
    })
    d.queue.writeBuffer(g.chunkBuf, 0, this.chunkData)

    // Props, grouped by mesh so each group is one instanced draw.
    const groups = new Map<string, Instance[]>()
    for (const inst of view.instances) {
      // Palms are heavy, so each is drawn by itself, and only while in view.
      const key = (inst.hand ? '!' : '') + inst.mesh + (inst.mesh === 'palm' ? groups.size : '')
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(inst)
    }
    const instData = new Float32Array(MAX_INST * 24)
    const cloths = new Float32Array(view.instances.filter((i) => i.cloth).length * CLOTH_POINTS * 4)
    let sheets = 0
    const propDraws: { mesh: MeshName; first: number; count: number; hand: boolean; seen: boolean }[] = []
    let n = 0
    for (const list of groups.values()) {
      const first = n
      for (const it of list) {
        if (n >= MAX_INST || (it.cloth && sheets >= MAX_CLOTHS)) break
        if (it.cloth) {
          const at = sheets * CLOTH_POINTS
          for (let i = 0; i < CLOTH_POINTS; i++) for (let k = 0; k < 3; k++) cloths[(at + i) * 4 + k] = it.cloth[i * 3 + k]
        }
        instData.set(it.model, n * 24)
        instData.set([...(it.tint ?? [1, 1, 1]), 1, it.cloth ? sheets++ : it.digit ?? 0, it.hand === 'tool' ? 1 : it.hand ? 2 : 0, it.phase ?? 0, it.glow ?? 0], n * 24 + 16)
        n++
      }
      const { mesh, model, hand } = list[0]
      const seen = mesh !== 'palm' || inView(model[12], model[13] + 5, model[14], 9)
      propDraws.push({ mesh, first, count: n - first, hand: !!hand, seen })
    }
    d.queue.writeBuffer(g.instBuf, 0, instData, 0, n * 24)
    d.queue.writeBuffer(g.clothBuf, 0, cloths, 0, sheets * CLOTH_POINTS * 4)

    const bursts = view.bursts.slice(-MAX_EVENTS)
    const ev = new Float32Array(MAX_EVENTS * 12)
    bursts.forEach((b, i) => ev.set([...b.pos, b.time, ...b.dir, b.kind, b.seed, b.life, 0, 0], i * 12))
    d.queue.writeBuffer(g.eventBuf, 0, ev)

    const far = view.puffs
      .map((p) => ({ p, d: (p.pos[0] - cam.pos[0]) * -world[8] + (p.pos[1] - cam.pos[1]) * -world[9] + (p.pos[2] - cam.pos[2]) * -world[10] }))
      .filter((q) => q.d > -q.p.size)
      .sort((a, b) => b.d - a.d)
      .slice(0, MAX_PUFFS)
    const pf = new Float32Array(Math.max(1, far.length) * 12)
    far.forEach(({ p }, i) => pf.set([...p.pos, p.size, ...p.color, p.alpha, p.heat, p.spin, p.seed, p.erode], i * 12))
    d.queue.writeBuffer(g.puffBuf, 0, pf)

    const enc = d.createCommandEncoder()
    const drawProps = (pass: GPURenderPassEncoder, hand: boolean, all = false) => {
      pass.setBindGroup(1, g.meshGroup)
      pass.setVertexBuffer(0, g.meshVB)
      pass.setIndexBuffer(g.meshIB, 'uint32')
      for (const p of propDraws) {
        if (p.hand !== hand || !(p.seen || all)) continue
        const r = g.ranges[p.mesh]
        pass.drawIndexed(r.count, p.count, r.first, 0, p.first)
      }
    }

    if (shade) {
      const sp = enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: { view: g.shadowView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
      })
      sp.setBindGroup(0, g.shadowGroup0)
      sp.setPipeline(g.pipes.grassShadow)
      sp.setBindGroup(1, g.chunkGroup)
      for (const c of draws) if (c.shadow) sp.draw(c.verts, Math.ceil(c.count * (g.small ? 0.5 : 0.75)), 0, c.i * MAX_BLADES)
      sp.setPipeline(g.pipes.meshShadow)
      drawProps(sp, false, true)
      sp.end()
    }

    // Soft smoke reads the depth of the scene, so it needs a pass of its own. Splitting
    // the frame is slow on phones, which keep hard edges.
    const split = far.length > 0 && !g.small
    let mp = enc.beginRenderPass({
      colorAttachments: [{ view: t.msaa, resolveTarget: split && !g.webgl ? undefined : t.hdr, loadOp: 'clear', storeOp: split ? 'store' : 'discard', clearValue: [0, 0, 0, TREE_DEPTH] }],
      depthStencilAttachment: { view: t.depth, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: split ? 'store' : 'discard' },
    })
    mp.setBindGroup(0, g.group0)
    mp.setPipeline(g.pipes.mesh)
    mp.setViewport(0, 0, w, h, 0.9, 1)
    drawProps(mp, true)
    mp.setViewport(0, 0, w, h, 0, 1)
    drawProps(mp, false)
    mp.setPipeline(g.pipes.grass)
    mp.setBindGroup(1, g.chunkGroup)
    // Near chunks first, so they hide the ones behind them.
    const order = draws.filter((c) => c.visible).sort((a, b) => b.verts - a.verts)
    for (const c of order) mp.draw(c.verts, c.count, 0, c.i * MAX_BLADES)
    mp.setPipeline(g.pipes.terrain)
    mp.setVertexBuffer(0, g.terrainVB)
    mp.setIndexBuffer(g.terrainIB, 'uint32')
    mp.drawIndexed(g.middle.count, 1, g.middle.first)
    for (const s of g.slices)
      if (planes.every((p) => s.corners.some((c) => p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] > 0))) mp.drawIndexed(s.count, 1, s.first)
    mp.setPipeline(g.pipes.trees)
    mp.setBindGroup(1, g.treeGroup)
    mp.drawIndirect(g.treeCount, 0)
    mp.setPipeline(g.pipes.sea)
    mp.draw(64 * 3 * 6)
    mp.setPipeline(g.pipes.sky)
    mp.draw(3)
    mp.setBindGroup(1, g.particleGroup)
    mp.setPipeline(g.pipes.bits)
    bursts.forEach((b, i) => {
      if (b.kind < 2 && view.time >= b.time && view.time < b.time + b.life + 0.2) mp.draw(6, b.count, 0, i * 4096)
    })
    if (split) {
      mp.end()
      mp = enc.beginRenderPass({
        colorAttachments: [{ view: t.msaa, resolveTarget: t.hdr, loadOp: 'load', storeOp: 'discard' }],
        depthStencilAttachment: { view: t.depth, depthReadOnly: true },
      })
      mp.setBindGroup(0, g.group0)
      mp.setBindGroup(1, g.particleGroup)
      mp.setBindGroup(2, t.depthGroup)
    }
    if (far.length) {
      mp.setPipeline(split ? g.pipes.softPuffs : g.pipes.puffs)
      mp.draw(6, far.length)
    }
    mp.setPipeline(g.pipes.glow)
    bursts.forEach((b, i) => {
      if (b.kind >= 2 && view.time >= b.time && view.time < b.time + b.life + 3) mp.draw(6, b.count, 0, i * 4096)
    })
    mp.end()

    const screen = (target: GPUTextureView, pipe: GPURenderPipeline, group: GPUBindGroup, load: GPULoadOp = 'clear') => {
      const p = enc.beginRenderPass({ colorAttachments: [{ view: target, loadOp: load, storeOp: 'store' }] })
      p.setPipeline(pipe)
      p.setBindGroup(0, g.group0)
      p.setBindGroup(1, group)
      p.draw(3)
      p.end()
    }
    t.down.forEach((grp, i) => screen(t.bloom[i], g.pipes.down, grp))
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) screen(t.bloom[i], g.pipes.up, t.up[i], 'load')
    screen(t.rays, g.pipes.rays, t.raysGroup)
    t.aoGroups.forEach((grp, i) => screen(t.ao[i], i ? g.pipes.soften : g.pipes.occlusion, grp))
    // The eye takes about a second to get used to a new brightness.
    const open = this.lastWall < 0 ? 1 : 1 - Math.exp(-Math.max(0, view.wall - this.lastWall) * 1.8)
    this.lastWall = view.wall
    const ep = enc.beginRenderPass({ colorAttachments: [{ view: g.exposureTex.createView(), loadOp: 'load', storeOp: 'store' }] })
    ep.setPipeline(g.pipes.exposure)
    ep.setBlendConstant([open, open, open, open])
    ep.setBindGroup(0, g.group0)
    ep.setBindGroup(1, t.exposure)
    ep.draw(3)
    ep.end()
    screen(this.context.getCurrentTexture().createView(), g.pipes.final, t.final)
    d.queue.submit([enc.finish()])
  }

}

async function buildResources(device: GPUDevice, format: GPUTextureFormat, small: boolean, progress: (t: number) => void, webgl?: WebGL) {
  const U = GPUBufferUsage, T = GPUTextureUsage
  const breathe = () => new Promise((r) => setTimeout(r))
  const upload = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) => {
    const b = device.createBuffer({ size: data.byteLength, usage: usage | U.COPY_DST })
    device.queue.writeBuffer(b, 0, data)
    return b
  }
  const storage = (size: number) => device.createBuffer({ size, usage: U.STORAGE | U.COPY_DST })

  const mesh = buildMeshes(small)
  progress(0.25)
  await breathe()
  const terrain = buildTerrain(small)
  progress(0.4)
  await breathe()

  const meshVB = upload(mesh.verts, U.VERTEX), meshIB = upload(mesh.index, U.INDEX)
  const terrainVB = upload(terrain.data, U.VERTEX), terrainIB = upload(terrain.index, U.INDEX)
  const frameBuf = device.createBuffer({ size: 576, usage: U.UNIFORM | U.COPY_DST })
  const plotBuf = storage(CELLS * 32)
  const chunkBuf = storage(1100 * 32)
  const instBuf = storage(MAX_INST * 96)
  const clothBuf = storage(MAX_CLOTHS * CLOTH_POINTS * 16)
  const eventBuf = storage(MAX_EVENTS * 48)
  const puffBuf = storage(MAX_PUFFS * 48)

  // Noise, with box-filtered mips.
  const noiseMips = Math.log2(NOISE_SIZE) + 1
  const noiseTex = device.createTexture({ size: [NOISE_SIZE, NOISE_SIZE], mipLevelCount: noiseMips, format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST })
  let level = buildNoise()
  for (let m = 0, s = NOISE_SIZE; m < noiseMips; m++, s >>= 1) {
    device.queue.writeTexture({ texture: noiseTex, mipLevel: m }, level, { bytesPerRow: s * 4 }, [s, s])
    const half = s >> 1
    const next = new Uint8Array(Math.max(1, half * half * 4))
    for (let y = 0; y < half; y++)
      for (let x = 0; x < half; x++)
        for (let c = 0; c < 4; c++) {
          const at = (i: number, j: number) => level[(j * s + i) * 4 + c]
          next[(y * half + x) * 4 + c] = (at(x * 2, y * 2) + at(x * 2 + 1, y * 2) + at(x * 2, y * 2 + 1) + at(x * 2 + 1, y * 2 + 1)) / 4
        }
    level = next
  }

  const digitTex = await buildDigits(device)
  const consts = shaderConsts(small)
  const SHADOW = Number(consts.SHADOW_SIZE)
  const shadowTex = device.createTexture({ size: [SHADOW, SHADOW], format: 'depth32float', usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING })
  const noShadow = device.createTexture({ size: [1, 1], format: 'depth32float', usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING })
  const black = device.createTexture({ size: [1, 1], format: HDR, usage: T.TEXTURE_BINDING })
  const exposureTex = device.createTexture({ size: [1, 1], format: HDR, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | T.COPY_SRC })
  const SKY_W = small || webgl ? 4096 : 6144, SKY_H = SKY_W / 4, SKY_MIPS = 9
  const RT = T.TEXTURE_BINDING | T.RENDER_ATTACHMENT
  const skyTex = device.createTexture({ size: [SKY_W, SKY_H], mipLevelCount: SKY_MIPS, format: HDR, usage: RT })
  const airTex = device.createTexture({ size: [512, 128], format: HDR, usage: RT })
  const heightTex = device.createTexture({ size: [LAND_SIZE, LAND_SIZE], format: 'r32float', usage: RT })
  const reliefTex = device.createTexture({ size: [LAND_SIZE, LAND_SIZE], format: HDR, usage: RT })
  const cloudTex = device.createTexture({ size: [128, 128, 128], dimension: '3d', format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.STORAGE_BINDING })
  const TREE_PX = 256, TREE_MIPS = 6
  const treeTex = [0, 1].map(() => device.createTexture({ size: [TREE_PX * TREE_KINDS, TREE_PX], mipLevelCount: TREE_MIPS, format: 'rgba8unorm', usage: RT }))
  const treeBuf = device.createBuffer({ size: MAX_TREES * 32, usage: U.STORAGE | U.COPY_DST })
  const treeCount = device.createBuffer({ size: 16, usage: U.STORAGE | U.INDIRECT | U.COPY_DST | U.COPY_SRC })
  device.queue.writeBuffer(treeCount, 0, new Uint32Array([4, 0, 0, 0]))

  const linear = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', maxAnisotropy: small ? 2 : 8 })
  const clampS = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' })
  const wrap = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' })
  const compare = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' })

  const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, CS = GPUShaderStage.COMPUTE
  const layout0 = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VF | CS, buffer: {} },
      { binding: 1, visibility: VF | CS, sampler: {} },
      { binding: 2, visibility: VF | CS, sampler: {} },
      { binding: 3, visibility: VF | CS, sampler: { type: 'comparison' } },
      { binding: 4, visibility: VF | CS, texture: { sampleType: 'depth' } },
      { binding: 5, visibility: VF | CS, texture: {} },
      { binding: 6, visibility: VF | CS, texture: {} },
      { binding: 7, visibility: VF | CS, texture: { sampleType: 'unfilterable-float' } },
      { binding: 8, visibility: VF | CS, buffer: { type: 'read-only-storage' } },
      { binding: 9, visibility: VF | CS, texture: {} },
      { binding: 10, visibility: VF | CS, texture: {} },
    ],
  })
  /** Textures that a pass is about to draw must be left out of its group. */
  const makeGroup0 = (t: { shadow?: GPUTexture; sky?: GPUTexture; height?: GPUTexture; relief?: GPUTexture; air?: GPUTexture }) =>
    device.createBindGroup({
      layout: layout0,
      entries: [
        { binding: 0, resource: { buffer: frameBuf } },
        { binding: 1, resource: linear },
        { binding: 2, resource: clampS },
        { binding: 3, resource: compare },
        { binding: 4, resource: (t.shadow ?? noShadow).createView() },
        { binding: 5, resource: noiseTex.createView() },
        { binding: 6, resource: (t.sky ?? black).createView() },
        { binding: 7, resource: (t.height ?? black).createView() },
        { binding: 8, resource: { buffer: plotBuf } },
        { binding: 9, resource: (t.relief ?? black).createView() },
        { binding: 10, resource: (t.air ?? black).createView() },
      ],
    })
  const ro = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: VF, buffer: { type: 'read-only-storage' } })
  const tx = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: VF, texture: {} })
  const chunkLayout = device.createBindGroupLayout({ entries: [ro(0)] })
  const meshLayout = device.createBindGroupLayout({ entries: [ro(0), tx(1), ro(2)] })
  const particleLayout = device.createBindGroupLayout({ entries: [ro(0), ro(1)] })
  const tileLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: VF, buffer: {} }] })
  const cloudLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: VF, buffer: {} }, { binding: 1, visibility: VF, texture: { viewDimension: '3d' } }, { binding: 2, visibility: VF, sampler: {} }],
  })
  const volumeLayout = device.createBindGroupLayout({ entries: [{ binding: 3, visibility: CS, storageTexture: { format: 'rgba8unorm', viewDimension: '3d' } }] })
  const plantLayout = device.createBindGroupLayout({ entries: [1, 2].map((binding) => ({ binding, visibility: CS, buffer: { type: 'storage' } })) })
  const treeLayout = device.createBindGroupLayout({ entries: [ro(0), tx(1), tx(2)] })
  const postLayout = device.createBindGroupLayout({ entries: [tx(0), tx(1), tx(2), { binding: 3, visibility: VF, buffer: {} }, tx(4), tx(5)] })
  const depthLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', multisampled: true } }] })

  const mod = (label: string, src: string) => device.createShaderModule({ label, code: `const LITE = ${consts.LITE};\nconst SHADOW_SIZE = ${consts.SHADOW_SIZE};\n${commonSrc}${src}` })
  const modules = {
    bake: mod('skybake', bakeSrc), land: mod('land', landSrc), trees: mod('trees', treesSrc), world: mod('world', worldSrc), grass: mod('grass', grassSrc),
    mesh: mod('mesh', meshSrc), particles: mod('particles', particleSrc), post: mod('post', postSrc),
  }
  const lay = (...l: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: [layout0, ...l] })
  const over: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'zero', dstFactor: 'one' },
  }
  const addTo: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } }
  const attrs = (stride: number, sizes: number[]): GPUVertexBufferLayout => {
    let offset = 0
    return {
      arrayStride: stride,
      attributes: sizes.map((s, shaderLocation) => {
        const a = { shaderLocation, offset, format: (s === 1 ? 'float32' : `float32x${s}`) as GPUVertexFormat }
        offset += s * 4
        return a
      }),
    }
  }
  const scene = (o: {
    module: GPUShaderModule; vs: string; fs?: string; layout: GPUPipelineLayout; buffers?: GPUVertexBufferLayout[]
    topology?: GPUPrimitiveTopology; blend?: GPUBlendState; write?: boolean; compare?: GPUCompareFunction; coverage?: boolean
  }) =>
    device.createRenderPipelineAsync({
      label: o.vs,
      layout: o.layout,
      vertex: { module: o.module, entryPoint: o.vs, buffers: o.buffers ?? [] },
      fragment: o.fs ? { module: o.module, entryPoint: o.fs, targets: [{ format: HDR, blend: o.blend }] } : undefined,
      primitive: { topology: o.topology ?? 'triangle-list' },
      depthStencil: o.fs
        ? { format: 'depth32float', depthWriteEnabled: o.write ?? true, depthCompare: o.compare ?? 'greater' }
        : { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 1, depthBiasSlopeScale: 1.5 },
      multisample: { count: o.fs ? SAMPLES : 1, alphaToCoverageEnabled: o.coverage },
    })
  const screen = (module: GPUShaderModule, fs: string, layout: GPUPipelineLayout, target: GPUTextureFormat = HDR, blend?: GPUBlendState, count = 1) =>
    device.createRenderPipelineAsync({
      label: fs, layout, vertex: { module, entryPoint: 'fullscreen' },
      fragment: { module, entryPoint: fs, targets: Array.from({ length: count }, () => ({ format: target, blend })) },
    })

  const meshAttrs = [attrs(MESH_STRIDE * 4, [3, 3, 4, 2])]
  const post = lay(postLayout)
  const named = {
    grass: scene({ module: modules.grass, vs: 'grassVS', fs: 'grassFS', layout: lay(chunkLayout), topology: 'triangle-strip' }),
    grassShadow: scene({ module: modules.grass, vs: 'grassShadowVS', layout: lay(chunkLayout), topology: 'triangle-strip' }),
    mesh: scene({ module: modules.mesh, vs: 'meshVS', fs: 'meshFS', layout: lay(meshLayout), buffers: meshAttrs }),
    meshShadow: scene({ module: modules.mesh, vs: 'meshShadowVS', layout: lay(meshLayout), buffers: meshAttrs }),
    terrain: scene({ module: modules.world, vs: 'terrainVS', fs: 'terrainFS', layout: lay(), buffers: [attrs(8, [2])] }),
    trees: scene({ module: modules.trees, vs: 'treeVS', fs: webgl ? 'treeGL' : 'treeFS', layout: lay(treeLayout), topology: 'triangle-strip', coverage: !!webgl }),
    sea: scene({ module: modules.world, vs: 'seaVS', fs: 'seaFS', layout: lay() }),
    sky: scene({ module: modules.world, vs: 'fullscreen', fs: 'sky', layout: lay(), write: false, compare: 'greater-equal' }),
    bits: scene({ module: modules.particles, vs: 'bitVS', fs: 'bitFS', layout: lay(particleLayout) }),
    glow: scene({ module: modules.particles, vs: 'bitVS', fs: 'bitFS', layout: lay(particleLayout), blend: addTo, write: false }),
    puffs: scene({ module: modules.particles, vs: 'puffVS', fs: 'puffFS', layout: lay(particleLayout), blend: over, write: false }),
    softPuffs: scene({ module: modules.particles, vs: 'puffVS', fs: webgl ? 'softPuffGL' : 'softPuffFS', layout: lay(particleLayout, depthLayout), blend: over, write: false }),
    down: screen(modules.post, 'down', post),
    up: screen(modules.post, 'up', post, HDR, addTo),
    rays: screen(modules.post, 'rays', post),
    exposure: screen(modules.post, 'exposure', post, HDR, {
      color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' }, alpha: { srcFactor: 'constant', dstFactor: 'one-minus-constant' },
    }),
    occlusion: screen(modules.post, 'occlusion', post),
    soften: screen(modules.post, 'soften', post),
    final: screen(modules.post, 'final_', post, format),
    bake: screen(modules.bake, 'bake', lay(cloudLayout)),
    air: screen(modules.bake, 'air', lay()),
    heights: screen(modules.land, 'heights', lay(tileLayout), 'r32float'),
    relief: screen(modules.land, 'relief', lay(tileLayout)),
    shrink: screen(modules.post, 'shrink', post, 'rgba8unorm'),
    leaves: device.createRenderPipelineAsync({
      label: 'leaves', layout: lay(),
      vertex: { module: modules.trees, entryPoint: 'leafVS' },
      fragment: { module: modules.trees, entryPoint: 'leafFS', targets: [{ format: 'rgba8unorm' }, { format: 'rgba8unorm' }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater' },
      multisample: { count: SAMPLES },
    }),
  }
  const pipes = Object.fromEntries(
    await Promise.all(Object.entries(named).map(async ([k, p]) => [k, await p])),
  ) as { [K in keyof typeof named]: GPURenderPipeline }
  progress(0.6)

  const compute = (module: GPUShaderModule, entryPoint: string, layout: GPUBindGroupLayout) =>
    device.createComputePipelineAsync({ label: entryPoint, layout: lay(layout), compute: { module, entryPoint } })
  // WebGL has no compute shaders. It draws the same results into textures instead.
  const byCompute = webgl ? null : await Promise.all([compute(modules.bake, 'volume', volumeLayout), compute(modules.land, 'plant', plantLayout)])
  const byDrawing = webgl && await Promise.all([screen(modules.bake, 'volumeGL', lay(cloudLayout), 'rgba8unorm'), screen(modules.land, 'plantGL', lay(), 'rgba32float', undefined, 2)])

  const one = (layout: GPUBindGroupLayout, ...r: GPUBindingResource[]) =>
    device.createBindGroup({ layout, entries: r.map((resource, binding) => ({ binding, resource })) })
  const sunViewProj = lightMatrix(SUN_DIR, SHADOW_RADIUS)
  const boot = new Float32Array(144)
  boot.set([...SUN_DIR, 0], 80)
  device.queue.writeBuffer(frameBuf, 0, boot)
  const draw = (target: GPUTexture, pipe: GPURenderPipeline, groups: GPUBindGroup[], mip = 0, slice = 0) => {
    const enc = device.createCommandEncoder()
    const p = enc.beginRenderPass({ colorAttachments: [{ view: target.createView({ baseMipLevel: mip, mipLevelCount: 1, baseArrayLayer: slice }), loadOp: 'clear', storeOp: 'store' }] })
    p.setPipeline(pipe)
    groups.forEach((b, i) => p.setBindGroup(i, b))
    p.draw(3)
    p.end()
    device.queue.submit([enc.finish()])
  }
  const run = (pipe: GPUComputePipeline, groups: GPUBindGroup[], ...size: [number, number, number]) => {
    const enc = device.createCommandEncoder()
    const p = enc.beginComputePass()
    p.setPipeline(pipe)
    groups.forEach((b, i) => p.setBindGroup(i, b))
    p.dispatchWorkgroups(...size)
    p.end()
    device.queue.submit([enc.finish()])
  }
  /** Bakes in tiles, so no single submit stalls the GPU. */
  const tiled = async (target: GPUTexture, pipe: GPURenderPipeline, group0: GPUBindGroup, group1: (rect: GPUBuffer) => GPUBindGroup, TX: number, TY: number, from: number, to: number) => {
    const w = target.width / TX, h = target.height / TY
    for (let j = 0; j < TY; j++)
      for (let i = 0; i < TX; i++) {
        const rect = upload(new Float32Array([i / TX, j / TY, 1 / TX, 1 / TY]), U.UNIFORM)
        const enc = device.createCommandEncoder()
        const p = enc.beginRenderPass({
          colorAttachments: [{ view: target.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: i + j ? 'load' : 'clear', storeOp: 'store' }],
        })
        p.setViewport(i * w, j * h, w, h, 0, 1)
        p.setScissorRect(i * w, j * h, w, h)
        p.setPipeline(pipe)
        p.setBindGroup(0, group0)
        p.setBindGroup(1, group1(rect))
        p.draw(3)
        p.end()
        device.queue.submit([enc.finish()])
        await device.queue.onSubmittedWorkDone()
        progress(from + ((to - from) * (j * TX + i + 1)) / (TX * TY))
      }
  }
  const mips = (tex: GPUTexture, pipe: GPURenderPipeline) => {
    for (let m = 1; m < tex.mipLevelCount; m++) {
      const u = upload(new Float32Array([1 / (tex.width >> (m - 1)), 1 / (tex.height >> (m - 1)), 0, 0]), U.UNIFORM)
      const none = black.createView()
      draw(tex, pipe, [bare, one(postLayout, tex.createView({ baseMipLevel: m - 1, mipLevelCount: 1 }), none, none, { buffer: u }, none, none)], m)
    }
  }

  // The land, then the trees that grow on it.
  const bare = makeGroup0({})
  const onTile = (rect: GPUBuffer) => one(tileLayout, { buffer: rect })
  await tiled(heightTex, pipes.heights, bare, onTile, 2, 2, 0.6, 0.65)
  await tiled(reliefTex, pipes.relief, makeGroup0({ height: heightTex }), onTile, small ? 8 : 4, small ? 8 : 4, 0.65, 0.72)
  const planting = makeGroup0({ height: heightTex, relief: reliefTex })
  if (webgl && byDrawing) {
    // A pixel for every place a tree could stand. Keep the ones where one does.
    const cells = [0, 1].map(() => device.createTexture({ size: [TREE_GRID, TREE_GRID * 4], format: 'rgba32float', usage: RT }))
    const enc = device.createCommandEncoder()
    const p = enc.beginRenderPass({ colorAttachments: cells.map((t) => ({ view: t.createView(), loadOp: 'clear', storeOp: 'store' })) })
    p.setPipeline(byDrawing[1])
    p.setBindGroup(0, planting)
    p.draw(3)
    p.end()
    device.queue.submit([enc.finish()])
    const [a, b] = cells.map((t) => webgl.read(t))
    const trees = new Float32Array(MAX_TREES * 8)
    let n = 0
    for (let i = 0; i < a.length && n < MAX_TREES; i += 4) {
      if (a[i + 3] <= 0) continue
      trees.set(a.subarray(i, i + 4), n * 8)
      trees.set(b.subarray(i, i + 4), n * 8 + 4)
      n++
    }
    device.queue.writeBuffer(treeBuf, 0, trees)
    device.queue.writeBuffer(treeCount, 0, new Uint32Array([4, n, 0, 0]))
    cells.forEach((t) => t.destroy())
  } else if (byCompute) {
    run(byCompute[1], [planting, device.createBindGroup({
      layout: plantLayout, entries: [{ binding: 1, resource: { buffer: treeBuf } }, { binding: 2, resource: { buffer: treeCount } }],
    })], TREE_GRID / 8, TREE_GRID / 8, 4)
  }
  {
    const size = [TREE_PX * TREE_KINDS, TREE_PX]
    const ms = treeTex.map(() => device.createTexture({ size, sampleCount: SAMPLES, format: 'rgba8unorm', usage: T.RENDER_ATTACHMENT }))
    const depth = device.createTexture({ size, sampleCount: SAMPLES, format: 'depth32float', usage: T.RENDER_ATTACHMENT })
    const enc = device.createCommandEncoder()
    const p = enc.beginRenderPass({
      colorAttachments: treeTex.map((t, i) => ({ view: ms[i].createView(), resolveTarget: t.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'discard' })),
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    })
    p.setPipeline(pipes.leaves)
    p.setBindGroup(0, bare)
    p.draw(6, TREE_KINDS * TREE_LEAVES)
    p.end()
    device.queue.submit([enc.finish()])
    treeTex.forEach((t) => mips(t, pipes.shrink))
  }

  // The sky.
  if (byDrawing) {
    const slice = device.createBuffer({ size: 16, usage: U.UNIFORM | U.COPY_DST })
    for (let z = 0; z < 128; z++) {
      device.queue.writeBuffer(slice, 0, new Float32Array([z, 0, 0, 0]))
      draw(cloudTex, byDrawing[0], [bare, onTile(slice)], 0, z)
      if (z % 16 === 15) await device.queue.onSubmittedWorkDone()
    }
  } else if (byCompute) run(byCompute[0], [bare, device.createBindGroup({ layout: volumeLayout, entries: [{ binding: 3, resource: cloudTex.createView() }] })], 32, 32, 32)
  draw(airTex, pipes.air, [bare])
  await tiled(skyTex, pipes.bake, makeGroup0({ air: airTex }), (rect) => one(cloudLayout, { buffer: rect }, cloudTex.createView(), wrap), 8, small ? 8 : 4, 0.72, 1)
  mips(skyTex, pipes.down)
  cloudTex.destroy()

  const baked = { sky: skyTex, height: heightTex, relief: reliefTex, air: airTex }
  return {
    webgl: !!webgl, pipes, ranges: mesh.ranges, sunViewProj, postLayout, depthLayout, black, exposureTex,
    frameBuf, plotBuf, chunkBuf, instBuf, clothBuf, eventBuf, puffBuf,
    meshVB, meshIB, terrainVB, terrainIB, middle: terrain.middle, slices: terrain.slices, small,
    shadowView: shadowTex.createView(),
    group0: makeGroup0({ ...baked, shadow: shadowTex }),
    shadowGroup0: makeGroup0(baked),
    treeGroup: one(treeLayout, { buffer: treeBuf }, ...treeTex.map((t) => t.createView())), treeCount,
    chunkGroup: one(chunkLayout, { buffer: chunkBuf }),
    meshGroup: one(meshLayout, { buffer: instBuf }, digitTex.createView(), { buffer: clothBuf }),
    particleGroup: one(particleLayout, { buffer: eventBuf }, { buffer: puffBuf }),
  }
}

/** Stencil digits 1 to 8 in a strip, in the classic Minesweeper colors. */
async function buildDigits(device: GPUDevice) {
  const colors = ['#1646d8', '#157a35', '#d3201c', '#141f7a', '#8a1616', '#0b7f86', '#17130f', '#5c5a57']
  const S = 256, MIPS = 7
  await document.fonts.load('200px "Saira Stencil One"').catch(() => {})
  const tex = device.createTexture({
    size: [S * 8, S], mipLevelCount: MIPS, format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  })
  for (let m = 0; m < MIPS; m++) {
    const s = S >> m
    const c = document.createElement('canvas')
    c.width = s * 8
    c.height = s
    const x = c.getContext('2d')!
    x.scale(s / S, s / S)
    x.textAlign = 'center'
    x.font = '270px "Saira Stencil One", "Arial Black", sans-serif'
    colors.forEach((col, i) => {
      x.fillStyle = col
      const b = x.measureText(String(i + 1))
      x.fillText(String(i + 1), i * S + S / 2, S / 2 + (b.actualBoundingBoxAscent - b.actualBoundingBoxDescent) / 2)
    })
    device.queue.copyExternalImageToTexture({ source: c }, { texture: tex, mipLevel: m }, [s * 8, s])
  }
  return tex
}
