/**
 * Translates the WGSL shaders to GLSL for the WebGL fallback, into src/shaders/webgl.json.
 * Run it after every change to a shader. It needs naga: cargo install naga-cli
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { shaderHash, shaderSources } from './shader-sources'

const naga = process.env.NAGA ?? 'naga'
/** Texels in a row of a texture that stands in for a storage buffer. Matches webgl.ts. */
const ROW = 1024
/** WebGL has no compute shaders and no sample masks, and cannot read multisampled depth. These have a twin that ends in GL. */
const SKIP = ['volume', 'plant', 'treeFS', 'softPuffFS']

const sources = await shaderSources()
const { common, ...modules } = sources
const floats: Record<string, number> = { f32: 1, vec2f: 2, vec3f: 3, vec4f: 4, mat4x4f: 16 }
const swizzle = 'xyzw'

/** WebGL 2 has no storage buffers either, so arrays are read out of float textures. */
function withoutStorage(src: string) {
  const readers: string[] = []
  const names: string[] = []
  src = src.replace(/var<storage, read> (\w+): array<(\w+)>;/g, (_, name: string, type: string) => {
    names.push(name)
    const body = type in floats ? `v: ${type}` : new RegExp(`struct ${type} \\{([^}]*)\\}`).exec(src)![1].replace(/\/\/.*/g, '')
    let at = 0
    const fields = [...body.matchAll(/\w+: (\w+)/g)].map(([, t]) => {
      const n = floats[t], from = at
      if (!n || from % (n === 3 ? 4 : Math.min(n, 4))) throw new Error(`${type}: cannot lay out a ${t} at ${from}`)
      at += n
      const part = (o: number, k: number) => `t${o >> 2}.${swizzle.slice(o % 4, (o % 4) + k)}`
      return n === 16 ? `mat4x4f(${[0, 4, 8, 12].map((o) => part(from + o, 4)).join(', ')})` : part(from, n)
    })
    if (at % 4) throw new Error(`${type} does not fill whole texels`)
    const texels = Array.from({ length: at / 4 }, (_, i) => `  let t${i} = textureLoad(${name}T_, vec2u((k + ${i}u) % ${ROW}u, (k + ${i}u) / ${ROW}u), 0);`)
    readers.push(`fn ${name}_at(i: u32) -> ${type} {\n  let k = i * ${at / 4}u;\n${texels.join('\n')}\n  return ${type in floats ? fields[0] : `${type}(${fields.join(', ')})`};\n}`)
    return `var ${name}T_: texture_2d<f32>;`
  })
  for (const name of names) {
    const use = new RegExp(`\\b${name}\\[`)
    for (let m; (m = use.exec(src));) {
      const open = m.index + name.length
      let end = open, depth = 0
      do {
        if (src[end] === '[') depth++
        if (src[end] === ']') depth--
        end++
      } while (depth)
      src = `${src.slice(0, m.index)}${name}_at(u32(${src.slice(open + 1, end - 1)}))${src.slice(end)}`
    }
  }
  return `${src}\n${readers.join('\n')}`
}

/** Which sampler each texture is read with, as [group, binding] numbers. WebGL pairs them up. */
function samplers(src: string) {
  const at = Object.fromEntries([...src.matchAll(/@group\((\d+)\) @binding\((\d+)\) var(?:<[^>]*>)? (\w+)/g)].map(([, g, b, n]) => [n, `${g}_${b}`]))
  return Object.fromEntries([...src.matchAll(/textureSample\w*\((\w+), (\w+)/g)].map(([, t, s]) => [at[t], at[s]]))
}

const dir = await mkdtemp(join(tmpdir(), 'shaders-'))
const jobs = Object.entries(modules).flatMap(([name, own]) => {
  // Variables, not constants, so naga does not fold them. webgl.ts fills them in.
  const src = withoutStorage(`var<private> LITE: bool = false;\nvar<private> SHADOW_SIZE: f32 = 2048.0;\n${common}${own}`)
  const file = join(dir, `${name}.wgsl`)
  const entries = [...src.matchAll(/@(vertex|fragment) fn (\w+)/g)].filter(([, , e]) => !SKIP.includes(e) && (e !== 'fullscreen' || name === 'post'))
  const ready = Bun.write(file, src)
  return entries.map(([, stage, entry]) => async () => {
    await ready
    const out = join(dir, `${entry}.${stage === 'vertex' ? 'vert' : 'frag'}`)
    const p = Bun.spawn([naga, '--profile', 'es300', '--compact', '--entry-point', entry, file, out], { stdout: 'pipe', stderr: 'pipe' })
    if (await p.exited) throw new Error(`${name}/${entry}: ${await new Response(p.stderr).text()}`)
    const code = (await Bun.file(out).text()).replace(/^\s+/gm, '').replace(/\n+/g, '\n')
    return [entry, { code, samplers: samplers(common + own) }] as const
  })
})
try {
  const done = await Promise.all(jobs.map((job) => job()))
  const out = resolve(import.meta.dir, '../src/shaders/webgl.json')
  await Bun.write(out, `${JSON.stringify({ hash: shaderHash(sources), entries: Object.fromEntries(done) }, null, 1)}\n`)
  console.log(`${done.length} shaders, ${(Bun.file(out).size / 1024).toFixed(0)} KB`)
} finally {
  await rm(dir, { recursive: true })
}
