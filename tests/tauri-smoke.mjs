import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'

const output = 'release/tauri'
await mkdir('.test-tmp', { recursive: true })
await mkdir(output, { recursive: true })
const profile = await mkdtemp(resolve('.test-tmp/webview2-'))
const appDir = await mkdtemp(resolve('.test-tmp/tauri-install-layout-'))
await cp(process.argv[2] ?? `${output}/preview`, appDir, { recursive: true })
const executable = resolve(appDir, 'AutoShutdown-preview.exe')
const index = resolve(appDir, 'resources/frontend/index.html')
const html = await readFile(index, 'utf8')
await writeFile(index, html.replace('</head>', '<meta name="tauri-smoke" content="external-frontend"></head>'))

const port = await new Promise((resolve, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(error => error ? reject(error) : resolve(port))
  })
})

const env = {
  ...process.env,
  WEBVIEW2_USER_DATA_FOLDER: profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`
}
const application = spawn(executable, [], { env })

const launch = Promise.race([
  new Promise((_, reject) => application.once('error', reject).once('exit', code => reject(new Error(`预览版过早退出（${code}）`)))),
  (async () => {
    const endpoint = `http://127.0.0.1:${port}`
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(`${endpoint}/json/version`)).ok) return await chromium.connectOverCDP(endpoint, { timeout: 5000 })
      } catch {
      }
      await delay(250)
    }
    throw new Error('无法连接预览版的 WebView2')
  })()
])

function powershell(command) {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim()
}

let browser
try {
  browser = await launch
  const [context] = browser.contexts()
  const findPage = () => context.pages().find(page => page.url().startsWith('http://tauri.localhost'))
  await expect.poll(findPage).toBeDefined()
  const page = findPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  page.on('console', entry => {
    if (entry.type() === 'error') {
      errors.push(entry.text())
    }
  })

  const button = name => page.getByRole('button', { name, exact: true })
  const capture = name => page.screenshot({ path: `${output}/${name}.png`, animations: 'disabled' })
  const snapshot = () => page.evaluate(() => window.shutdownApp.getSnapshot())

  await expect(button('开始关机任务')).toBeEnabled()
  await expect(page.locator('meta[name="tauri-smoke"]')).toHaveAttribute('content', 'external-frontend')
  const handle = Number(powershell(`(Get-Process -Id ${application.pid}).MainWindowHandle`))
  assert.ok(handle)
  const isVisible = () => powershell(`Add-Type -Name User32 -Namespace Smoke -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);'; [Smoke.User32]::IsWindowVisible([IntPtr]${handle})`) === 'True'
  const sendWindowMessage = (message, reason = 0) => powershell(`Add-Type -Name User32 -Namespace Smoke -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr hwnd, uint message, UIntPtr reason, IntPtr data);'; [Smoke.User32]::SendMessageW([IntPtr]${handle}, ${message}, [UIntPtr]::new([uint32]${reason}), [IntPtr]::Zero)`)
  assert.equal((await snapshot()).value.task.status, 'idle')
  const restore = await page.evaluate(() => window.shutdownApp.restoreWarning())
  assert.equal(restore.ok, true, JSON.stringify(restore))
  await expect(page.getByRole('banner')).toHaveText('自动关机')
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  assert.ok(width >= 900 && width > height, `预览窗口尺寸为 ${width} × ${height}`)
  await expect(button('倒计时关机')).toHaveAttribute('aria-pressed', 'true')
  const backgrounds = await page.evaluate(() => ['.titlebar', '.app-sidebar'].map(selector => getComputedStyle(document.querySelector(selector)).backgroundColor))
  assert.equal(backgrounds[0], backgrounds[1])
  const sidebar = page.getByRole('complementary', { name: '侧栏' })
  await expect(sidebar.getByRole('button', { name: '设置' })).toBeVisible()
  await expect(sidebar.getByText('本机数据')).toHaveCount(0)
  await expect(page.locator('.time-card')).toHaveCount(3)
  await expect(page.getByText('一次设置一个任务，开始后可随时取消')).toHaveCount(0)
  await capture('preview')
  const minutes = page.getByRole('spinbutton', { name: '分钟' })
  const minuteCard = page.locator('.time-card').filter({ has: minutes })
  await minutes.hover()
  await minutes.focus()
  await expect(minuteCard).toHaveCSS('border-top-color', 'rgb(136, 173, 216)')
  await expect(minuteCard.locator('.ant-input-number')).toHaveCSS('box-shadow', 'none')
  await expect(minuteCard.locator('.ant-input-number-actions')).toHaveCSS('opacity', '1')
  await expect(minuteCard.locator('.ant-input-number-action').first()).toHaveCSS('border-left-width', '0px')
  await capture('preview-countdown-focus')

  await button('设置').click()
  await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
  await expect(page.getByRole('button', { name: '恢复关机提醒' })).toBeDisabled()
  await expect(page.getByRole('heading', { name: '本机数据' })).toBeVisible()
  const closeHeading = await page.getByRole('heading', { name: '关闭窗口时' }).boundingBox()
  const closeChoices = await page.locator('.settings-options').boundingBox()
  assert.ok(closeChoices.y - (closeHeading.y + closeHeading.height) >= 10)
  await page.getByRole('radio', { name: '每次都询问' }).click()
  await expect.poll(async () => (await snapshot()).value.preferences.closeBehavior).toBe('ask')
  await capture('preview-settings')
  await button('倒计时关机').click()

  await button('开始关机任务').click()
  await expect(page.getByRole('dialog', { name: '强制关机提醒' })).toBeVisible()
  await capture('preview-warning')
  await button('返回修改').click()
  await expect(page.getByRole('dialog')).toBeHidden()
  assert.equal((await snapshot()).value.task.status, 'idle')

  await button('开始关机任务').click()
  await button('确认并开始').click()
  await expect(button('取消关机任务')).toBeEnabled()
  await expect(page.getByRole('dialog')).toBeHidden()
  await capture('preview-running')
  sendWindowMessage(0x10)
  const inquiry = page.getByRole('dialog', { name: '关闭窗口' })
  await expect(inquiry).toBeVisible()
  await expect(inquiry.getByRole('checkbox', { name: '不再提示' })).not.toBeChecked()
  await button('退出').click()
  await expect(page.getByRole('dialog', { name: '结束关机任务？' })).toBeVisible()
  assert.equal((await snapshot()).value.preferences.closeBehavior, 'ask')
  await capture('preview-close-confirmation')
  await button('最小化到托盘').click()
  await expect.poll(isVisible).toBe(false)
  const second = spawn(executable, [], { env })
  try {
    await expect.poll(isVisible).toBe(true)
    assert.equal((await snapshot()).value.task.status, 'running')
  } finally {
    if (second.exitCode === null) {
      second.kill()
    }
  }
  await button('取消关机任务').click()
  await expect(button('开始关机任务')).toBeEnabled()

  await button('最大化').click()
  await expect(button('还原')).toBeVisible()
  await button('还原').click()
  await expect(button('最大化')).toBeVisible()

  await button('定时关机').click()
  await expect(button('定时关机')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.mode-panel')).toHaveCSS('animation-name', 'show-mode')
  await expect(page.locator('.time-card')).toHaveCount(1)
  const dateInput = page.getByRole('textbox', { name: '关机日期和时间' })
  await expect(dateInput).toBeVisible()
  await expect(page.getByText('按电脑当前本地时区设置')).toHaveCount(0)
  await capture('preview-datetime')
  await dateInput.click()
  await expect(page.locator('.time-card')).toHaveCSS('border-top-color', 'rgb(136, 173, 216)')
  await expect(page.locator('.time-card .ant-picker')).toHaveCSS('box-shadow', 'none')
  await capture('preview-datetime-focus')
  await dateInput.press('Escape')
  await button('开始关机任务').click()
  const invalidDate = page.getByRole('alert').filter({ hasText: '请选择晚于当前时间的关机日期和时间' })
  await expect(invalidDate).toBeVisible()
  const alertBounds = await invalidDate.boundingBox()
  const formBounds = await page.locator('.mode-panel').boundingBox()
  assert.equal(formBounds.y - (alertBounds.y + alertBounds.height), 20)
  await capture('preview-datetime-error')
  await invalidDate.locator('button').click()
  await expect(invalidDate).toBeHidden()
  const simulated = await page.evaluate(() => window.shutdownApp.start({ mode: 'datetime', targetAt: Date.now() + 1200 }, false))
  assert.equal(simulated.ok, true, JSON.stringify(simulated))
  await expect(page.getByText('模拟关机已触发，电脑仍在运行。')).toBeVisible()

  sendWindowMessage(0x218, 4)
  const sleeping = await page.evaluate(() => window.shutdownApp.start({ mode: 'datetime', targetAt: Date.now() + 750 }, false))
  assert.equal(sleeping.ok, true, JSON.stringify(sleeping))
  await delay(1000)
  assert.equal((await snapshot()).value.task.status, 'running')
  sendWindowMessage(0x218, 18)
  await expect(page.getByText('电脑睡眠期间已错过关机时间，任务已取消。')).toBeVisible()
  await button('设置').click()
  const trayChoice = page.getByRole('radio', { name: '最小化到托盘' })
  const askChoice = page.getByRole('radio', { name: '每次都询问' })
  await expect(page.getByRole('radio', { name: '退出“自动关机”' })).toBeVisible()
  await trayChoice.click()
  await expect(trayChoice).toBeEnabled()
  await expect(trayChoice).toBeChecked()
  await expect.poll(async () => (await snapshot()).value.preferences.closeBehavior).toBe('tray')
  await askChoice.click()
  await expect(askChoice).toBeChecked()
  await expect.poll(async () => (await snapshot()).value.preferences.closeBehavior).toBe('ask')
  const pendingExit = await page.evaluate(() => window.shutdownApp.start({ mode: 'datetime', targetAt: Date.now() + 60000 }, false))
  assert.equal(pendingExit.ok, true, JSON.stringify(pendingExit))
  await button('关闭窗口').click()
  await expect(inquiry).toBeVisible()
  await inquiry.getByRole('checkbox', { name: '不再提示' }).check()
  await capture('preview-close-inquiry')
  await inquiry.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '结束关机任务？' })).toBeVisible()
  assert.equal((await snapshot()).value.preferences.closeBehavior, 'exit')
  const exited = new Promise(resolve => application.once('exit', resolve))

  await button('退出').click().catch(error => {
    if (!page.isClosed()) {
      throw error
    }
  })

  assert.equal(await Promise.race([exited, delay(5000, 'timeout')]), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: WebView2 界面、设置、两种输入框焦点、关机提醒、窗口询问和二次确认、托盘恢复、模拟到期与休眠处理。')
} catch (error) {
  const page = browser?.contexts().flatMap(context => context.pages()).find(page => page.url().startsWith('http://tauri.localhost'))
  if (page) {
    console.error(await page.locator('body').innerText().catch(() => ''))
  }
  throw error
} finally {
  if (browser) {
    await browser.close().catch(() => {
    })
  }
  if (application.exitCode === null) {
    application.kill()
  }
}
