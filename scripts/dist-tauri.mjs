import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const { productName, version } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const target = 'x86_64-pc-windows-msvc'
const options = ['--target', target, '--bundles', 'nsis', '--features', 'real-shutdown', '--ci', '--config', 'src-tauri/tauri.package.conf.json']
const bundleName = `${productName}_${version}_x64-setup.exe`
const buildDir = resolve(process.env.CARGO_TARGET_DIR ?? 'src-tauri/target', target, 'release')
const source = resolve(buildDir, 'bundle/nsis', bundleName)
const output = 'release/tauri'

function tauri(args) {
  const result = spawnSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', ...args], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

mkdirSync(output, { recursive: true })
if (process.argv.includes('--preview')) {
  tauri(['build', '--no-bundle', '--target', target, '--config', 'src-tauri/tauri.preview.conf.json'])
  const preview = resolve(output, 'preview')
  const frontend = resolve(preview, 'resources/frontend')
  mkdirSync(preview, { recursive: true })
  copyFileSync(resolve(buildDir, 'AutoShutdown-preview.exe'), resolve(preview, 'AutoShutdown-preview.exe'))
  rmSync(frontend, { recursive: true, force: true })
  mkdirSync(frontend, { recursive: true })
  cpSync('out/tauri-renderer', frontend, { recursive: true })
  process.exit(0)
}

tauri(['build', ...options])
copyFileSync(source, `${output}/${productName}_${version}_x64_online-setup.exe`)
tauri(['bundle', ...options, '--config', 'src-tauri/tauri.offline.conf.json'])
copyFileSync(source, `${output}/${productName}_${version}_x64_offline-setup.exe`)
