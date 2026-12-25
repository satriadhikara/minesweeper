import { expect, test } from 'bun:test'
import { shaderHash, shaderSources } from '../scripts/shader-sources'
import shaders from './shaders/webgl.json'

// If this fails, run `bun run shaders`.
test('the WebGL shaders were made from the current WGSL', async () => {
  expect(shaders.hash).toBe(shaderHash(await shaderSources()))
})
