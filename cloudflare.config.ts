import { defineConfig } from 'cf/config'

// Static files only, so there is no Worker code.
export default defineConfig({
  worker: {
    name: 'minesweeper',
    compatibilityDate: '2026-12-24',
    domains: ['minesweeper.satriadhikara.com'],
    // Pull request previews are served on workers.dev.
    previewUrls: true,
  },
})
