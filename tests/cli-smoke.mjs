import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
await mkdir('.test-tmp', { recursive: true })
const root = await mkdtemp(resolve('.test-tmp/cli-install-layout-'))
await cp(process.argv[2] ?? 'release/tauri/preview', root, { recursive: true })
const cli = resolve(root, 'autoshutdown-cli.exe')
const gui = resolve(root, 'AutoShutdown-preview.exe')
const env = { ...process.env, AUTOSHUTDOWN_PREVIEW_PREFS_DIR: root, WEBVIEW2_USER_DATA_FOLDER: resolve(root, 'webview') }
const shellOptions = { env, windowsHide: true, timeout: 12000 }
const readLog = () => readFile(resolve(root, 'logs/autoshutdown.log'), 'utf8')
const preferences = resolve(root, 'preferences.json')
const readPreferences = async () => JSON.parse(await readFile(preferences, 'utf8'))
let pid

async function call(args, expectedExit = 0) {
  let stdout
  try {
    ({ stdout } = await run(cli, [...args, '--json'], shellOptions))
    assert.equal(expectedExit, 0)
  } catch (error) {
    assert.equal(error.code, expectedExit, error.stderr || String(error))
    stdout = error.stdout
  }
  return JSON.parse(stdout)
}

try {
  await writeFile(preferences, JSON.stringify({ countdownHistory: [30, 60, 0, 0, 0] }))
  assert.equal((await call(['status'])).code, 'APP_STOPPED')
  assert.equal((await call(['cancel'], 3)).code, 'TASK_NOT_FOUND')
  assert.equal((await call(['schedule', 'restart', '--in', '30s', '--force'], 2)).code, 'INVALID_ARGUMENT')
  const created = await call(['schedule', 'restart', '--in', '30s', '--skip-when-fullscreen', '--force', '--yes'])
  assert.equal(created.code, 'TASK_SCHEDULED')
  pid = Number((await readLog()).match(/app_started pid=(\d+)/)?.[1])
  assert.ok(pid)
  assert.equal(created.data.task.action, 'restart')
  assert.equal(created.data.task.skipWhenBusy, true)
  assert.equal((await call(['status'])).data.task.id, created.data.task.id)
  assert.equal((await call(['schedule', 'shutdown', '--in', '30s'], 3)).code, 'TASK_ACTIVE')
  assert.equal((await call(['cancel', '--id', 'stale-id'], 3)).code, 'TASK_NOT_FOUND')
  assert.equal((await call(['cancel', '--id', created.data.task.id])).code, 'TASK_CANCELLED')
  const cancelled = await readPreferences()
  assert.deepEqual(cancelled.countdownHistory.slice(0, 2), [
    { seconds: 30, action: 'restart', force: true, skipWhenBusy: true },
    60
  ])
  await run(gui, ['--shortcut', 'schedule', 'shutdown', '--in', '2s'], shellOptions)
  const deadline = Date.now() + 7000
  let snapshot
  do {
    snapshot = await call(['status'])
    if (snapshot.data.status === 'error') break
    await delay(150)
  } while (Date.now() < deadline)
  assert.match(snapshot.data.message, /模拟关机已触发/)
  const log = await readLog()
  assert.match(log, /task_execution_error/)
  assert.match(log, /reminder stage=Final/)
  assert.doesNotMatch(log, /main_webview_created|reminder_window_failed/)
  await assert.rejects(access(env.WEBVIEW2_USER_DATA_FOLDER), { code: 'ENOENT' })
  console.log('PASS: CLI 冷启动、请求回执、任务冲突、按 ID 取消、快捷方式调度和无 WebView 到期。')
} finally {
  pid ||= Number((await readLog().catch(() => '')).match(/app_started pid=(\d+)/)?.[1])
  if (pid) {
    try {
      process.kill(pid)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
}
