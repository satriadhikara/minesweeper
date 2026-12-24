import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

// Relative base, so the build works from any path on a static host.
export default defineConfig(({ command }) => ({
  base: './',
  build: { chunkSizeWarningLimit: 900 },
  // The game is static, so only the build needs to know about Cloudflare.
  plugins: command === 'build' ? [cloudflare()] : [],
}))
