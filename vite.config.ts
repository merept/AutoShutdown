import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = fileURLToPath(new URL('./src/renderer', import.meta.url))

export default defineConfig(({ mode }) => ({
  root,
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url))
    }
  },
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    proxy: {
      '/device': {
        target: loadEnv(mode, root, 'REMOTE_').REMOTE_API_TARGET ?? 'http://127.0.0.1:8080',
        ws: true
      }
    }
  },
  build: {
    outDir: fileURLToPath(new URL('./out/tauri-renderer', import.meta.url)),
    emptyOutDir: true
  }
}))
