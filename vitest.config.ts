import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { version } from './package.json' with { type: 'json' }
import releaseHistory from './scripts/release-history'

export default defineConfig({
  plugins: [releaseHistory(version)],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url))
    }
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
    clearMocks: true
  }
})
