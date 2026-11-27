import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, resolve } from 'node:path'

const env = { ...process.env }
const toolchain = resolve('.test-tmp/tauri-toolchain')
const cargoBin = resolve(toolchain, 'cargo/bin')

if (process.platform === 'win32' && existsSync(resolve(cargoBin, 'cargo.exe'))) {
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH'
  env[pathKey] = [cargoBin, env[pathKey]].filter(Boolean).join(delimiter)
  env.CARGO_HOME = resolve(toolchain, 'cargo')
  env.RUSTUP_HOME = resolve(toolchain, 'rustup')
}

env.WEBVIEW2_USER_DATA_FOLDER ??= resolve('.test-tmp', `webview-dev-${randomUUID()}`)
env.AUTOSHUTDOWN_PREVIEW_PREFS_DIR ??= resolve('.test-tmp', 'preview-prefs', 'dev')
if (process.platform === 'win32') {
  const buildTemp = resolve('.test-tmp/tauri-build-temp')
  mkdirSync(buildTemp, { recursive: true })
  env.TEMP = buildTemp
  env.TMP = buildTemp
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ??= '--disable-gpu'
}
const port = await new Promise((done, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(error => error ? reject(error) : done(port))
  })
})
const { app } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const config = JSON.stringify({
  identifier: 'com.merept.autoshutdown.dev',
  build: { beforeDevCommand: `npm run dev:renderer -- --port ${port}`, devUrl: `http://127.0.0.1:${port}` },
  app: {
    windows: app.windows.map(window => ({ ...window, transparent: false })),
    security: { devCsp: app.security.devCsp.replace('ws://127.0.0.1:1420', `ws://127.0.0.1:${port}`) }
  }
})
const result = spawnSync(process.execPath, [
  'node_modules/@tauri-apps/cli/tauri.js', 'dev', '--config', config, ...process.argv.slice(2)
], { env, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
