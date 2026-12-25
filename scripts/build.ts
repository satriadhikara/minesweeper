import { rm } from 'node:fs/promises'
import { basename, extname, resolve } from 'node:path'
import type { BunPlugin } from 'bun'

const outdir = resolve(import.meta.dir, '../dist')

/**
 * Bun inlines the fonts into the stylesheet, which holds up the first paint and
 * sends alphabets the page never uses. As files, the browser fetches only what it needs.
 */
const fontFiles: BunPlugin = {
  name: 'font-files',
  setup(build) {
    build.onResolve({ filter: /\.woff2?$/ }, async ({ path, importer }) => {
      const font = Bun.file(resolve(importer, '..', path))
      const ext = extname(path)
      const name = `${basename(path, ext)}-${Bun.hash(await font.bytes()).toString(36)}${ext}`
      await Bun.write(`${outdir}/${name}`, font)
      return { path: `./${name}`, external: true }
    })
  },
}

await rm(outdir, { recursive: true, force: true })
const { outputs } = await Bun.build({
  entrypoints: [resolve(import.meta.dir, '../index.html')],
  outdir,
  minify: true,
  // Keeps the WebGL fallback out of the way of browsers that do not need it.
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [fontFiles],
})
for (const { path, size } of outputs) console.log(`${(size / 1024).toFixed(1).padStart(7)} KB  dist/${basename(path)}`)
