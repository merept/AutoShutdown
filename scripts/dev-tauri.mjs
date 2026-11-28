import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { delimiter, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const env = { ...process.env }
const args = process.argv.slice(2)
const mockUpdate = args[0] === '--mock-update'
if (mockUpdate) {
  args.shift()
}
const tauriCli = 'node_modules/@tauri-apps/cli/tauri.js'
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
const config = {
  identifier: 'com.merept.autoshutdown.dev',
  build: { beforeDevCommand: `npm run dev:renderer -- --port ${port}`, devUrl: `http://127.0.0.1:${port}` },
  app: {
    windows: app.windows.map(window => ({ ...window, transparent: false })),
    security: { devCsp: app.security.devCsp.replace('ws://127.0.0.1:1420', `ws://127.0.0.1:${port}`) }
  }
}

let updateServer
if (mockUpdate) {
  const version = '1.0.0'
  const notes = [
    '• 优化启动时的更新检查体验。',
    '• 修复从系统托盘恢复窗口时偶尔无法显示的问题。',
    '• 调整深色模式下设置页的文字对比度。',
    '• 完善关机任务运行期间的提示。'
  ].join('\n')
  const name = 'AutoShutdown_1.0.0_x64_setup.exe'
  const source = [resolve('release/tauri/signed', version, name), resolve('release/tauri', name)].find(existsSync)
  if (!source) {
    throw new Error(`找不到模拟更新所需的安装包：${name}`)
  }

  mkdirSync('.test-tmp', { recursive: true })
  const temp = mkdtempSync(resolve('.test-tmp/mock-update-'))
  const key = resolve(temp, 'key')
  const installer = resolve(temp, name)
  const signerEnv = { ...env }
  delete signerEnv.TAURI_SIGNING_PRIVATE_KEY
  delete signerEnv.TAURI_SIGNING_PRIVATE_KEY_PATH
  delete signerEnv.TAURI_SIGNING_PRIVATE_KEY_PASSWORD

  function signer(...options) {
    const result = spawnSync(process.execPath, [tauriCli, 'signer', ...options], { env: signerEnv })
    if (result.error) {
      throw result.error
    }
    if (result.status !== 0) {
      throw new Error(`模拟更新的签名操作失败（${options[0]}，退出码 ${result.status}）`)
    }
  }

  let bytes, pubkey, signature
  try {
    copyFileSync(source, installer)
    signer('generate', '--ci', '-w', key, '-p', '')
    signer('sign', '-f', key, '-p', '', '--app-version', version, installer)
    bytes = readFileSync(installer)
    pubkey = readFileSync(`${key}.pub`, 'utf8').trim()
    signature = readFileSync(`${installer}.sig`, 'utf8').trim()
  } finally {
    for (const file of [key, `${key}.pub`, installer, `${installer}.sig`]) {
      if (existsSync(file)) {
        unlinkSync(file)
      }
    }
    rmdirSync(temp)
  }

  updateServer = createHttpServer(async (request, response) => {
    if (request.url === '/latest.json') {
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({
        version,
        notes,
        platforms: { 'windows-x86_64': { url: `${origin}/${name}`, signature } }
      }))
    } else if (request.url === `/${name}`) {
      response.setHeader('Content-Type', 'application/octet-stream')
      response.setHeader('Content-Length', bytes.length)
      const chunkSize = Math.ceil(bytes.length / 20)
      for (let offset = 0; offset < bytes.length && !response.destroyed; offset += chunkSize) {
        response.write(bytes.subarray(offset, offset + chunkSize))
        await delay(150)
      }
      response.end()
    } else {
      response.writeHead(404).end()
    }
  })

  await new Promise((done, reject) => updateServer.once('error', reject).listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${updateServer.address().port}`
  config.version = '0.9.0'
  env.VITE_MOCK_UPDATE_VERSION = config.version
  config.plugins = { updater: { endpoints: [`${origin}/latest.json`], pubkey, requireSignedVersion: true } }
  console.log(`模拟更新 ${config.version} → ${version}（${origin}/latest.json）`)
}

try {
  const child = spawn(process.execPath, [tauriCli, 'dev', '--config', JSON.stringify(config), ...args], {
    env, stdio: 'inherit'
  })

  process.exitCode = await new Promise((done, reject) => {
    child.once('error', reject).once('exit', status => done(status ?? 1))
  })
} finally {
  updateServer?.close()
}
