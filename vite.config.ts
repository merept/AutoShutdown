import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { version } from './package.json' with { type: 'json' }
import releaseHistory from './scripts/release-history'

const root = fileURLToPath(new URL('./src/renderer', import.meta.url))

export default defineConfig({
  root,
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url))
    }
  },
  plugins: [
    react(),
    tailwindcss(),
    releaseHistory(version),
    {
      name: 'autoshutdown-installer-assets',
      apply: 'build',

      writeBundle(_, bundle) {
        const assets = Object.keys(bundle)
          .filter((name) => /^assets\/index-[^/]+\.(js|css)$/i.test(name))
          .sort()
          .map((name) => name.slice('assets/'.length).replaceAll('$', () => '$$'))
        const lines = [
          '!macro SkipCurrentFrontendAsset',
          ...assets.map((name) => `  StrCmp $1 "${name}" nextAsset`),
          '!macroend',
          ''
        ]
        writeFileSync(new URL('./out/frontend-assets.nsh', import.meta.url), lines.join('\n'))
      }
    }
  ],
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true
  },
  build: {
    outDir: fileURLToPath(new URL('./out/tauri-renderer', import.meta.url)),
    emptyOutDir: true
  }
})
