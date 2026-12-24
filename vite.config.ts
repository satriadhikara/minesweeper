import { defineConfig } from 'vite'

// Relative base, so the build works from any path on a static host.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 900 } })
