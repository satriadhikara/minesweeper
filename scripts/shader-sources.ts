import { resolve } from 'node:path'

const NAMES = ['common', 'skybake', 'land', 'trees', 'world', 'grass', 'mesh', 'particles', 'post'] as const
type Sources = Record<(typeof NAMES)[number], string>

export const shaderSources = async () =>
  Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await Bun.file(resolve(import.meta.dir, `../src/shaders/${n}.wgsl`)).text()]))) as Sources
/** Tells whether webgl.json was made from the shaders as they are now. */
export const shaderHash = (s: Sources) => Bun.hash(NAMES.map((n) => s[n]).join('\0')).toString(36)
