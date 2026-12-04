import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const { productName } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const target = 'x86_64-pc-windows-msvc'
const options = ['--target', target, '--bundles', 'nsis', '--features', 'real-shutdown', '--ci', '--config', 'src-tauri/tauri.package.conf.json']
const bundleName = `${productName}_${version}_x64-setup.exe`
const buildDir = resolve(process.env.CARGO_TARGET_DIR ?? 'src-tauri/target', target, 'release')
const source = resolve(buildDir, 'bundle/nsis', bundleName)
const output = 'release/tauri'
const releaseUrl = 'https://github.com/merept/AutoShutdown/releases'
const giteeReleaseUrl = 'https://gitee.com/merept/AutoShutdown/releases'

function tauri(args) {
  const result = spawnSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', ...args], { stdio: 'inherit' })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

mkdirSync(output, { recursive: true })
if (process.argv.includes('--preview')) {
  tauri(['build', '--no-bundle', '--target', target, '--config', 'src-tauri/tauri.preview.conf.json'])
  const preview = resolve(output, 'preview')
  const frontend = resolve(preview, 'resources/frontend')
  mkdirSync(preview, { recursive: true })
  copyFileSync(resolve(buildDir, 'AutoShutdown-preview.exe'), resolve(preview, 'AutoShutdown-preview.exe'))
  copyFileSync(resolve(buildDir, 'autoshutdown-cli.exe'), resolve(preview, 'autoshutdown-cli.exe'))
  rmSync(frontend, { recursive: true, force: true })
  mkdirSync(frontend, { recursive: true })
  cpSync('out/tauri-renderer', frontend, { recursive: true })
  process.exit(0)
}

const signed = process.argv.includes('--signed')
const notesFlag = process.argv.indexOf('--notes-file')
const notesPath = process.argv[notesFlag + 1]
if (notesFlag !== -1 && (!signed || !notesPath || notesPath.startsWith('--'))) {
  throw new Error('Use --notes-file <path> with --signed.')
}
const notes = notesFlag === -1 ? '' : readFileSync(notesPath, 'utf8').trim()
const installerDir = signed ? `${output}/signed/${version}` : output
const installer = `${productName}_${version}_x64_setup.exe`
const offlineInstaller = `${productName}_${version}_x64_WebView2_setup.exe`
if (signed) {
  const pubkey = process.env.TAURI_UPDATER_PUBLIC_KEY?.trim()
  if (!pubkey || !process.env.TAURI_SIGNING_PRIVATE_KEY) {
    throw new Error('Set TAURI_UPDATER_PUBLIC_KEY and TAURI_SIGNING_PRIVATE_KEY before building a signed release.')
  }
  options.push('--config', JSON.stringify({
    bundle: { createUpdaterArtifacts: true },
    plugins: {
      updater: {
        pubkey,
        requireSignedVersion: true,
        endpoints: [
          `${releaseUrl}/latest/download/latest.json`,
          `${giteeReleaseUrl}/download/latest/latest.json`
        ]
      }
    }
  }))
}

mkdirSync(installerDir, { recursive: true })
tauri(['build', ...options])
copyFileSync(source, `${installerDir}/${installer}`)
const signature = signed ? readFileSync(`${source}.sig`, 'utf8').trim() : null
tauri(['bundle', ...options, '--config', 'src-tauri/tauri.offline.conf.json'])
copyFileSync(source, `${installerDir}/${offlineInstaller}`)

if (signature !== null) {
  for (const [dir, url] of [[installerDir, releaseUrl], [`${installerDir}/gitee`, giteeReleaseUrl]]) {
    const manifest = {
      version,
      ...(notes ? { notes } : {}),
      platforms: {
        'windows-x86_64': { signature, url: `${url}/download/v${version}/${installer}` }
      }
    }
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${dir}/latest.json`, `${JSON.stringify(manifest, null, 2)}\n`)
  }
}
