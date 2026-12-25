/**
 * WebGL 2 for browsers without WebGPU. It speaks the part of the WebGPU interface that
 * renderer.ts uses, so both share one renderer. The shaders are translated ahead of time
 * by scripts/shaders.ts. Commands run as they are recorded, not on submit.
 *
 * Textures hold their rows in the same order as in WebGPU: the translated vertex shaders
 * turn clip space upside down, and only what goes to the canvas is left upright.
 */
import shaders from './shaders/webgl.json'

/** Texels in a row of a texture that stands in for a storage buffer. Matches scripts/shaders.ts. */
const ROW = 1024
/** What the renderer calls the canvas. No other texture has this format. */
const CANVAS: GPUTextureFormat = 'bgra8unorm'

interface Tex {
  id: number; width: number; height: number; mipLevelCount: number; format: GPUTextureFormat
  tex?: WebGLTexture; buffer?: WebGLRenderbuffer; target: number; range: string
  createView(d?: GPUTextureViewDescriptor): View; destroy(): void
}
interface View { of: Tex; level: number; levels: number; layer: number }
interface Buf { size: number; gl?: WebGLBuffer; target: number; tex?: Tex; words?: Uint32Array }
type Resource = View | WebGLSampler | { buffer: Buf }
type Group = Map<number, Resource>
interface Slot { group: number; binding: number; unit: number; block: boolean; sampler?: [number, number] }
interface Pipe {
  program: WebGLProgram; slots: Slot[]; first: WebGLUniformLocation | null; topology: number
  buffers: GPUVertexBufferLayout[]; blend?: GPUBlendState; coverage: boolean
  depth?: GPUDepthStencilState
}
type Floats = Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>

export interface WebGL { device: GPUDevice; context: GPUCanvasContext; format: GPUTextureFormat; read(t: GPUTexture): Float32Array }

/** Null when the browser has no WebGL 2 that can draw to float textures. */
export function openWebGL(canvas: HTMLCanvasElement, consts: Record<'LITE' | 'SHADOW_SIZE', string>): WebGL | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' })
  if (!gl?.getExtension('EXT_color_buffer_float')) return null
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  // Reversed depth needs a range of 0 to 1 to be precise far away.
  const clip = gl.getExtension('EXT_clip_control') as { clipControlEXT(origin: number, depth: number): void; LOWER_LEFT_EXT: number; ZERO_TO_ONE_EXT: number } | null
  clip?.clipControlEXT(clip.LOWER_LEFT_EXT, clip.ZERO_TO_ONE_EXT)
  // Flat inputs are the same at every corner here, so take them from the first, as Metal
  // and Direct3D do. The default has to be emulated there.
  const provoking = gl.getExtension('WEBGL_provoking_vertex')
  provoking?.provokingVertexWEBGL(provoking.FIRST_VERTEX_CONVENTION_WEBGL)
  gl.disable(gl.DITHER)

  // Browsers without WebGPU lack its constants too.
  const g = globalThis as unknown as Record<string, object>
  g.GPUBufferUsage ??= { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 }
  g.GPUTextureUsage ??= { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 }
  g.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 }

  const formats: Partial<Record<GPUTextureFormat, [number, number, number]>> = {
    rgba8unorm: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
    rgba16float: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
    rgba32float: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
    r32float: [gl.R32F, gl.RED, gl.FLOAT],
    depth32float: [gl.DEPTH_COMPONENT32F, gl.DEPTH_COMPONENT, gl.FLOAT],
  }
  const most = Math.min(...[gl.RGBA8, gl.RGBA16F, gl.DEPTH_COMPONENT32F].map((f) => Math.max(0, ...(gl.getInternalformatParameter(gl.RENDERBUFFER, f, gl.SAMPLES) ?? []))))
  const compares: Partial<Record<GPUCompareFunction, number>> = { less: gl.LESS, greater: gl.GREATER, 'greater-equal': gl.GEQUAL }
  const factors: Partial<Record<GPUBlendFactor, number>> = { zero: gl.ZERO, one: gl.ONE, 'one-minus-src-alpha': gl.ONE_MINUS_SRC_ALPHA, constant: gl.CONSTANT_COLOR, 'one-minus-constant': gl.ONE_MINUS_CONSTANT_COLOR }

  // ---- Textures and buffers
  let ids = 0
  const frames = new Map<string, WebGLFramebuffer>()
  const createTexture = (d: GPUTextureDescriptor): Tex => {
    const [width, height = 1, depth = 1] = d.size as number[]
    const [internal] = formats[d.format]!
    const id = ++ids, levels = d.mipLevelCount ?? 1
    const t: Tex = {
      id, width, height, mipLevelCount: levels, format: d.format, target: d.dimension === '3d' ? gl.TEXTURE_3D : gl.TEXTURE_2D, range: `0,${levels}`,
      createView: (v) => ({ of: t, level: v?.baseMipLevel ?? 0, levels: v?.mipLevelCount ?? levels, layer: v?.baseArrayLayer ?? 0 }),
      destroy() {
        gl.deleteTexture(t.tex ?? null)
        gl.deleteRenderbuffer(t.buffer ?? null)
        for (const [key, f] of frames)
          if (key.split(' ').some((k) => k.startsWith(`${id}:`))) {
            gl.deleteFramebuffer(f)
            frames.delete(key)
          }
      },
    }
    if ((d.sampleCount ?? 1) > 1) {
      t.buffer = gl.createRenderbuffer()
      gl.bindRenderbuffer(gl.RENDERBUFFER, t.buffer)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, Math.min(d.sampleCount!, most), internal, width, height)
      return t
    }
    t.tex = gl.createTexture()
    use(t)
    if (t.target === gl.TEXTURE_3D) gl.texStorage3D(t.target, levels, internal, width, height, depth)
    else gl.texStorage2D(t.target, levels, internal, width, height)
    // For textures read without a sampler.
    gl.texParameteri(t.target, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(t.target, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    return t
  }
  const use = (t: Tex) => {
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(t.target, t.tex!)
  }

  const createBuffer = ({ size, usage }: GPUBufferDescriptor): Buf => {
    if (usage & GPUBufferUsage.INDIRECT) return { size, target: 0, words: new Uint32Array(size / 4) }
    if (usage & GPUBufferUsage.STORAGE)
      return { size, target: 0, tex: createTexture({ size: [ROW, Math.ceil(size / 16 / ROW)], format: 'rgba32float', usage: 0 }) }
    const target = usage & GPUBufferUsage.INDEX ? gl.ELEMENT_ARRAY_BUFFER : usage & GPUBufferUsage.VERTEX ? gl.ARRAY_BUFFER : gl.UNIFORM_BUFFER
    const buffer = gl.createBuffer()
    gl.bindBuffer(target, buffer)
    gl.bufferData(target, size, target === gl.UNIFORM_BUFFER ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW)
    return { size, target, gl: buffer }
  }
  /** Every write in renderer.ts starts at the front of the buffer. `from` and `size` count elements. */
  const writeBuffer = (b: Buf, _at: number, data: Floats, from = 0, size = data.length - from) => {
    if (!size) return
    if (b.words) return b.words.set(data.subarray(from, from + size))
    if (!b.tex) {
      gl.bindBuffer(b.target, b.gl!)
      return gl.bufferSubData(b.target, 0, data, from, size)
    }
    use(b.tex)
    const texels = size / 4, rows = Math.floor(texels / ROW), rest = texels % ROW
    if (rows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROW, rows, gl.RGBA, gl.FLOAT, data, from)
    if (rest) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, rows, rest, 1, gl.RGBA, gl.FLOAT, data, from + rows * ROW * 4)
  }

  const createSampler = (d: GPUSamplerDescriptor) => {
    const s = gl.createSampler()
    const wrap = (m?: GPUAddressMode) => (m === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE)
    gl.samplerParameteri(s, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.samplerParameteri(s, gl.TEXTURE_MIN_FILTER, d.mipmapFilter === 'linear' ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_S, wrap(d.addressModeU))
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_T, wrap(d.addressModeV))
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_R, wrap(d.addressModeW))
    if (d.compare) {
      gl.samplerParameteri(s, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
      gl.samplerParameteri(s, gl.TEXTURE_COMPARE_FUNC, compares[d.compare]!)
    }
    if (aniso && d.maxAnisotropy) gl.samplerParameterf(s, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(d.maxAnisotropy, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))
    return s
  }

  // ---- Pipelines
  type Entry = { code: string; samplers: Record<string, string> }
  const entries = shaders.entries as unknown as Record<string, Entry>
  const compile = (type: number, name: string, toCanvas: boolean) => {
    let code = entries[name].code
    for (const [k, v] of Object.entries(consts)) code = code.replace(new RegExp(`^(\\w+ ${k}) = .*;$`, 'm'), `const $1 = ${v};`)
    // A shader has one of these for every way out of it.
    if (toCanvas) code = code.replaceAll('vec2(-gl_Position.y,', 'vec2(gl_Position.y,')
    if (clip) code = code.replaceAll('gl_Position.z * 2.0 - gl_Position.w', 'gl_Position.z')
    const s = gl.createShader(type)!
    gl.shaderSource(s, code)
    gl.compileShader(s)
    return s
  }
  const createRenderPipelineAsync = async (d: GPURenderPipelineDescriptor): Promise<Pipe> => {
    const targets = [...(d.fragment?.targets ?? [])]
    const program = gl.createProgram()
    const parts = [compile(gl.VERTEX_SHADER, d.vertex.entryPoint!, targets[0]?.format === CANVAS)]
    // WebGL wants a fragment shader even when only depth is drawn.
    if (d.fragment) parts.push(compile(gl.FRAGMENT_SHADER, d.fragment.entryPoint!, false))
    else {
      const none = gl.createShader(gl.FRAGMENT_SHADER)!
      gl.shaderSource(none, '#version 300 es\nvoid main() {}')
      gl.compileShader(none)
      parts.push(none)
    }
    for (const s of parts) gl.attachShader(program, s)
    gl.linkProgram(program)
    // Asking for the result blocks, so let every pipeline start first.
    await new Promise((r) => setTimeout(r))
    while (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) await new Promise((r) => setTimeout(r, 10))
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(`WebGL: ${d.label}: ${parts.map((s) => gl.getShaderInfoLog(s)).join('')}${gl.getProgramInfoLog(program)}`)
    for (const s of parts) gl.deleteShader(s)

    gl.useProgram(program)
    const pairs = { ...entries[d.vertex.entryPoint!].samplers, ...(d.fragment && entries[d.fragment.entryPoint!].samplers) }
    const slots = new Map<string, Slot>()
    let units = 0, blocks = 0
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(program, i)!
      const m = /_group_(\d+)_binding_(\d+)_/.exec(name)
      if (!m) continue
      const key = `${m[1]}_${m[2]}`, index = gl.getActiveUniforms(program, [i], gl.UNIFORM_BLOCK_INDEX)[0], block = index >= 0
      let slot = slots.get(key)
      if (!slot) {
        slot = { group: +m[1], binding: +m[2], block, unit: block ? blocks++ : units++, sampler: pairs[key]?.split('_').map(Number) as [number, number] | undefined }
        slots.set(key, slot)
      }
      if (block) gl.uniformBlockBinding(program, index, slot.unit)
      else gl.uniform1i(gl.getUniformLocation(program, name), slot.unit)
    }
    return {
      program, slots: [...slots.values()], first: gl.getUniformLocation(program, 'naga_vs_first_instance'),
      topology: d.primitive?.topology === 'triangle-strip' ? gl.TRIANGLE_STRIP : gl.TRIANGLES,
      buffers: [...(d.vertex.buffers ?? [])] as GPUVertexBufferLayout[], blend: targets[0]?.blend, depth: d.depthStencil,
      coverage: !!d.multisample?.alphaToCoverageEnabled,
    }
  }

  // ---- Drawing
  const screen: View = { of: { id: 0, width: 0, height: 0 } as Tex, level: 0, levels: 1, layer: 0 }
  const frame = (colors: View[], depth?: View) => {
    if (colors[0] === screen) return null
    const key = [...colors, ...(depth ? [depth] : [])].map((v) => `${v.of.id}:${v.level}:${v.layer}`).join(' ')
    let f = frames.get(key)
    if (f) return f
    f = gl.createFramebuffer()
    frames.set(key, f)
    gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    const attach = (v: View, point: number) => {
      if (v.of.buffer) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, point, gl.RENDERBUFFER, v.of.buffer)
      else if (v.of.target === gl.TEXTURE_3D) gl.framebufferTextureLayer(gl.FRAMEBUFFER, point, v.of.tex!, v.level, v.layer)
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, v.of.tex!, v.level)
    }
    colors.forEach((v, i) => attach(v, gl.COLOR_ATTACHMENT0 + i))
    if (depth) attach(depth, gl.DEPTH_ATTACHMENT)
    gl.drawBuffers(colors.length ? colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i) : [gl.NONE])
    return f
  }

  const beginRenderPass = (d: GPURenderPassDescriptor) => {
    const colors = ([...d.colorAttachments] as GPURenderPassColorAttachment[]).map((c) => ({ ...c, view: c.view as unknown as View, to: c.resolveTarget as unknown as View | undefined }))
    const depth = d.depthStencilAttachment, depthView = depth?.view as unknown as View | undefined
    const target = frame(colors.map((c) => c.view), depthView)
    const { of, level } = colors[0]?.view ?? depthView!
    const w = of.id ? Math.max(1, of.width >> level) : gl.drawingBufferWidth, h = of.id ? Math.max(1, of.height >> level) : gl.drawingBufferHeight
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.disable(gl.SCISSOR_TEST)
    gl.viewport(0, 0, w, h)
    gl.depthRange(0, 1)
    gl.colorMask(true, true, true, true)
    gl.depthMask(true)
    colors.forEach((c, i) => {
      if (c.loadOp === 'clear') gl.clearBufferfv(gl.COLOR, i, (c.clearValue as number[] | undefined) ?? [0, 0, 0, 0])
    })
    if (depth?.depthLoadOp === 'clear') gl.clearBufferfv(gl.DEPTH, 0, [depth.depthClearValue ?? 0])

    let pipe: Pipe, dirty = true, index: Buf
    const groups: Group[] = [], vertices: Buf[] = []
    const prepare = (firstInstance: number) => {
      if (dirty) {
        dirty = false
        for (const s of pipe.slots) {
          const r = groups[s.group].get(s.binding)!
          if (s.block) {
            gl.bindBufferBase(gl.UNIFORM_BUFFER, s.unit, (r as { buffer: Buf }).buffer.gl!)
            continue
          }
          const v = 'buffer' in r ? (r as { buffer: Buf }).buffer.tex!.createView() : (r as View)
          gl.activeTexture(gl.TEXTURE0 + s.unit)
          gl.bindTexture(v.of.target, v.of.tex!)
          gl.bindSampler(s.unit, s.sampler ? (groups[s.sampler[0]].get(s.sampler[1]) as WebGLSampler) : null)
          const range = `${v.level},${v.levels}`
          if (v.of.range !== range) {
            v.of.range = range
            gl.texParameteri(v.of.target, gl.TEXTURE_BASE_LEVEL, v.level)
            gl.texParameteri(v.of.target, gl.TEXTURE_MAX_LEVEL, v.level + v.levels - 1)
          }
        }
        let used = 0
        pipe.buffers.forEach((b, i) => {
          gl.bindBuffer(gl.ARRAY_BUFFER, vertices[i].gl!)
          for (const a of b.attributes) {
            gl.enableVertexAttribArray(a.shaderLocation)
            gl.vertexAttribPointer(a.shaderLocation, Number(a.format.split('x')[1] ?? 1), gl.FLOAT, false, b.arrayStride, a.offset)
            used++
          }
        })
        for (let i = used; i < 4; i++) gl.disableVertexAttribArray(i)
        if (used) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index.gl!)
      }
      if (pipe.first) gl.uniform1ui(pipe.first, firstInstance)
    }
    const toggle = (what: number, on: boolean) => (on ? gl.enable(what) : gl.disable(what))
    const pass = {
      setPipeline(p: Pipe) {
        pipe = p
        dirty = true
        gl.useProgram(p.program)
        toggle(gl.DEPTH_TEST, !!p.depth)
        if (p.depth) {
          gl.depthFunc(compares[p.depth.depthCompare!]!)
          gl.depthMask(!!p.depth.depthWriteEnabled)
        }
        toggle(gl.POLYGON_OFFSET_FILL, !!p.depth?.depthBias)
        gl.polygonOffset(p.depth?.depthBiasSlopeScale ?? 0, p.depth?.depthBias ?? 0)
        toggle(gl.BLEND, !!p.blend)
        if (p.blend) {
          const { color: c, alpha: a } = p.blend
          gl.blendFuncSeparate(factors[c.srcFactor!]!, factors[c.dstFactor!]!, factors[a.srcFactor!]!, factors[a.dstFactor!]!)
        }
        toggle(gl.SAMPLE_ALPHA_TO_COVERAGE, p.coverage)
        gl.colorMask(true, true, true, !p.coverage)
      },
      setBindGroup(i: number, group: Group) {
        groups[i] = group
        dirty = true
      },
      setVertexBuffer(i: number, b: Buf) {
        vertices[i] = b
        dirty = true
      },
      setIndexBuffer(b: Buf) {
        index = b
        dirty = true
      },
      setViewport(x: number, y: number, vw: number, vh: number, near: number, far: number) {
        gl.viewport(x, y, vw, vh)
        gl.depthRange(near, far)
      },
      setBlendConstant([r, g, b, a]: [number, number, number, number]) {
        gl.blendColor(r, g, b, a)
      },
      setScissorRect(x: number, y: number, sw: number, sh: number) {
        gl.enable(gl.SCISSOR_TEST)
        gl.scissor(x, y, sw, sh)
      },
      draw(count: number, instances = 1, first = 0, firstInstance = 0) {
        prepare(firstInstance)
        gl.drawArraysInstanced(pipe.topology, first, count, instances)
      },
      drawIndirect(b: Buf) {
        const [count, instances, first, firstInstance] = b.words!
        pass.draw(count, instances, first, firstInstance)
      },
      drawIndexed(count: number, instances = 1, first = 0, _base = 0, firstInstance = 0) {
        prepare(firstInstance)
        gl.drawElementsInstanced(pipe.topology, count, gl.UNSIGNED_INT, first * 4, instances)
      },
      end() {
        gl.disable(gl.SCISSOR_TEST)
        colors.forEach((c, i) => {
          if (!c.to) return
          const to = frame([c.to])
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target)
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to)
          gl.readBuffer(gl.COLOR_ATTACHMENT0 + i)
          gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
        })
        const done = colors.flatMap((c, i) => (c.storeOp === 'discard' ? [gl.COLOR_ATTACHMENT0 + i] : []))
        if (depth?.depthStoreOp === 'discard') done.push(gl.DEPTH_ATTACHMENT)
        if (done.length) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, target)
          gl.invalidateFramebuffer(gl.FRAMEBUFFER, done)
        }
      },
    }
    return pass
  }

  const device = {
    lost: new Promise<void>((r) => canvas.addEventListener('webglcontextlost', () => r(), { once: true })),
    createTexture, createBuffer, createSampler, createRenderPipelineAsync,
    createShaderModule: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createBindGroup: ({ entries: list }: { entries: { binding: number; resource: Resource }[] }): Group => new Map(list.map((e) => [e.binding, e.resource])),
    createCommandEncoder: () => ({ beginRenderPass, finish() {} }),
    queue: {
      writeBuffer,
      writeTexture({ texture: t, mipLevel = 0 }: { texture: Tex; mipLevel?: number }, data: Uint8Array, _layout: object, [w, h]: number[]) {
        use(t)
        gl.texSubImage2D(gl.TEXTURE_2D, mipLevel, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
      },
      copyExternalImageToTexture({ source }: { source: HTMLCanvasElement }, { texture: t, mipLevel = 0 }: { texture: Tex; mipLevel?: number }) {
        use(t)
        gl.texSubImage2D(gl.TEXTURE_2D, mipLevel, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source)
      },
      submit() {},
      async onSubmittedWorkDone() {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        if (!sync) return
        gl.flush()
        do await new Promise((r) => setTimeout(r))
        while (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED)
        gl.deleteSync(sync)
      },
    },
  }
  return {
    device: device as unknown as GPUDevice,
    context: { getCurrentTexture: () => ({ createView: () => screen }) } as unknown as GPUCanvasContext,
    format: CANVAS,
    /** The pixels of an rgba32float texture. */
    read(texture) {
      const t = texture as unknown as Tex
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame([t.createView()]))
      const out = new Float32Array(t.width * t.height * 4)
      gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.FLOAT, out)
      return out
    },
  }
}
