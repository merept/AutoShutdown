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
const legacyCountdownPresets = [1800, 3600, 7200, 0, 0]
const legacyDatetimePresets = [43200, 64800, 86400, -1, -1]
const shutdownPreset = seconds => ({ seconds, action: 'shutdown', force: false, skipWhenBusy: false })
await writeFile(resolve(appDir, 'preferences.json'), JSON.stringify({
  countdownPresets: legacyCountdownPresets,
  datetimePresets: legacyDatetimePresets
}))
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
  AUTOSHUTDOWN_PREVIEW_PREFS_DIR: appDir,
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
  const migratedPreferences = JSON.parse(await readFile(resolve(appDir, 'preferences.json'), 'utf8'))
  assert.deepEqual(migratedPreferences.countdownPresets, legacyCountdownPresets.map(shutdownPreset))
  assert.deepEqual(migratedPreferences.datetimePresets, legacyDatetimePresets.map(shutdownPreset))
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
  const sendWindowMessage = (message, reason = 0) => {
    const target = message === 0x218
      ? '[Smoke.User32]::FindWindowW("Static", "AutoShutdown Scheduler ' + application.pid + '")'
      : '[IntPtr]' + handle
    return powershell(`Add-Type -Name User32 -Namespace Smoke -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr hwnd, uint message, UIntPtr reason, IntPtr data); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowW(string cls, string name);'; $target = ${target}; if ($target -eq [IntPtr]::Zero) { throw "window not found" }; [Smoke.User32]::SendMessageW($target, ${message}, [UIntPtr]::new([uint32]${reason}), [IntPtr]::Zero)`)
  }
  assert.equal((await snapshot()).value.task.status, 'idle')
  assert.deepEqual((await snapshot()).value.preferences.sleepRecovery, { mode: 'cancel', delayMinutes: 5 })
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
  const emulation = await context.newCDPSession(page)
  const checkNarrowSchedule = async check => {
    await emulation.send('Emulation.setDeviceMetricsOverride', {
      width: 520, height: 640, deviceScaleFactor: 1, mobile: false
    })
    try {
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(520)
      await check()
      const horizontalOverflow = await page.locator('.app-main').evaluate(element => element.scrollWidth - element.clientWidth)
      assert.ok(horizontalOverflow <= 1, `窄窗口内容横向溢出 ${horizontalOverflow}px`)
    } finally {
      await emulation.send('Emulation.clearDeviceMetricsOverride')
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
    }
  }
  await checkNarrowSchedule(async () => {
    await expect(page.getByRole('spinbutton', { name: '分钟' })).toBeVisible()
    await expect(button('开始关机任务')).toBeInViewport()
    await button('定时关机').click()
    const dateField = page.getByRole('textbox', { name: '关机日期和时间' })
    await dateField.click()
    const picker = page.locator('.ant-picker-dropdown:visible')
    await expect(picker).toBeVisible()
    await expect.poll(async () => {
      const box = await picker.boundingBox()
      return Boolean(box && box.x >= -1 && box.x + box.width <= 521)
    }).toBe(true)
    await dateField.press('Escape')
    await button('倒计时关机').click()
  })
  await capture('preview')
  const minutes = page.getByRole('spinbutton', { name: '分钟' })
  const minuteCard = page.locator('.time-card').filter({ has: minutes })
  const minuteBounds = await minutes.boundingBox()
  const minuteCenter = minuteBounds.x + minuteBounds.width / 2
  const minuteBaseline = minuteBounds.y + minuteBounds.height / 2
  await page.mouse.move(minuteCenter - 22, minuteBaseline)
  await page.mouse.down()
  await page.mouse.move(minuteCenter + 22, minuteBaseline, { steps: 6 })
  await page.mouse.up()
  assert.ok(await minutes.evaluate(input => input.selectionEnd > input.selectionStart))
  await minutes.hover()
  await minutes.focus()
  await expect(minuteCard).toHaveCSS('border-top-color', 'rgb(136, 173, 216)')
  await expect(minuteCard.locator('.ant-input-number')).toHaveCSS('box-shadow', 'none')
  await expect(async () => {
    await minutes.hover()
    await expect(minuteCard.locator('.ant-input-number-actions')).toHaveCSS('opacity', '1', { timeout: 500 })
  }).toPass({ timeout: 5000 })
  await expect(minuteCard.locator('.ant-input-number-action').first()).toHaveCSS('border-left-width', '0px')
  await capture('preview-countdown-focus')

  await button('设置').click()
  await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
  const selectionEvents = locator => locator.evaluate(element => ({
    contextMenuAllowed: element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    selectionAllowed: element.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }))
  }))
  assert.deepEqual(await selectionEvents(page.getByRole('heading', { name: '设置' })), {
    contextMenuAllowed: false, selectionAllowed: false
  })
  await button('查看更新日志').click()
  const releaseNotesDialog = page.getByRole('dialog', { name: /版本 .* 更新日志/ })
  const releaseText = releaseNotesDialog.locator('.release-notes')
  await expect(releaseText).toHaveCSS('user-select', 'text')
  assert.deepEqual(await selectionEvents(releaseText), { contextMenuAllowed: false, selectionAllowed: true })
  const firstReleaseWord = releaseText.locator('li strong').first()
  await firstReleaseWord.hover()
  const releaseWordBounds = await firstReleaseWord.boundingBox()
  const releaseX = releaseWordBounds.x + 2
  const releaseY = releaseWordBounds.y + releaseWordBounds.height / 2
  await page.mouse.move(releaseX, releaseY)
  await page.mouse.down()
  await page.mouse.move(releaseX + releaseWordBounds.width + 25, releaseY, { steps: 6 })
  await page.mouse.up()
  const releaseSelection = await page.evaluate(() => {
    const selection = window.getSelection()
    return {
      anchorInReleaseText: Boolean(selection.anchorNode?.parentElement?.closest('.release-notes li')),
      text: selection.toString().trim()
    }
  })
  assert.ok(releaseSelection.anchorInReleaseText && releaseSelection.text, JSON.stringify(releaseSelection))
  await releaseNotesDialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await expect(releaseNotesDialog).toBeHidden()
  const sidebarLayout = page.locator('.app-layout')
  await expect(sidebar.getByRole('button').first()).toHaveAccessibleName('折叠侧栏')
  await expect(button('折叠侧栏')).toHaveCSS('width', '40px')
  await expect(button('折叠侧栏')).toHaveCSS('height', '40px')
  await button('折叠侧栏').hover()
  await expect(page.locator('.hover-popover:visible')).toHaveText('折叠侧栏')
  await sidebarLayout.evaluate(element => {
    const sampleSidebarWidth = event => {
      if (event.propertyName !== 'grid-template-columns') return
      const transition = element.getAnimations().find(item => item.transitionProperty === event.propertyName)
      if (!transition) return
      transition.pause()
      transition.currentTime = transition.effect.getComputedTiming().duration / 2
      element.dataset.sidebarMidWidth = String(element.querySelector('.app-sidebar').getBoundingClientRect().width)
      transition.play()
      element.removeEventListener('transitionstart', sampleSidebarWidth)
    }
    element.addEventListener('transitionstart', sampleSidebarWidth)
  })
  await button('折叠侧栏').click()
  await expect(sidebarLayout).toHaveAttribute('data-sidebar-collapsed', 'true')
  await expect(sidebarLayout).toHaveAttribute('data-sidebar-mid-width', /.+/)
  const midpointWidth = Number(await sidebarLayout.getAttribute('data-sidebar-mid-width'))
  assert.ok(midpointWidth > 56 && midpointWidth < 164, `侧栏折叠应平滑过渡，实际中途宽度为 ${midpointWidth}px`)
  await expect(sidebar).toHaveCSS('width', '56px')
  for (const name of ['展开侧栏', '倒计时关机', '定时关机', '设置']) {
    const item = sidebar.getByRole('button', { name, exact: true })
    const itemBox = await item.boundingBox()
    const iconBox = await item.locator('.anticon').boundingBox()
    assert.equal(itemBox.width, itemBox.height)
    assert.ok(Math.abs(itemBox.x + itemBox.width / 2 - iconBox.x - iconBox.width / 2) < 1)
    assert.ok(Math.abs(itemBox.y + itemBox.height / 2 - iconBox.y - iconBox.height / 2) < 1)
  }
  assert.equal(JSON.parse(await readFile(resolve(appDir, 'preferences.json'), 'utf8')).sidebarMode, 'collapsed')
  await button('展开侧栏').click()
  await expect(sidebarLayout).toHaveAttribute('data-sidebar-collapsed', 'false')
  const shell = page.locator('.app-shell')
  const material = page.getByRole('combobox', { name: '窗口材质' })
  const expectAcrylic = selector => expect(page.locator(`${selector}:visible`).last())
    .toHaveCSS('backdrop-filter', 'blur(20px) saturate(1.35)')
  await expect(shell).toHaveAttribute('data-window-material', 'solid')
  await material.click()
  await page.locator('.ant-select-item-option-content').filter({ hasText: /^亚克力$/ }).click()
  await expect(shell).toHaveAttribute('data-window-material', 'acrylic')
  assert.equal(JSON.parse(await readFile(resolve(appDir, 'preferences.json'), 'utf8')).windowMaterial, 'acrylic')
  const opacity = page.getByRole('slider', { name: '不透明度' })
  const appearanceRows = await page.getByRole('region', { name: '外观' }).locator('.appearance-option')
    .evaluateAll(rows => rows.map(row => {
      const { y, height } = row.getBoundingClientRect()
      return y + height / 2
    }))
  assert.equal(appearanceRows.length, 3)
  assert.ok(Math.abs(appearanceRows[1] - appearanceRows[0] - (appearanceRows[2] - appearanceRows[1])) < 1)
  await opacity.press('End')
  await expect(opacity).toHaveAttribute('aria-valuenow', '100')
  await expect(shell).toHaveCSS('--acrylic-opacity', '100%')
  await expect.poll(async () => JSON.parse(await readFile(resolve(appDir, 'preferences.json'), 'utf8')).acrylicOpacity).toBe(100)
  assert.equal((await page.evaluate(() => window.shutdownApp.setAcrylicOpacity(60))).ok, true)
  const themeSelect = page.getByRole('combobox', { name: '应用主题' })
  const themeControl = page.locator('.ant-select').filter({ has: themeSelect })
  await themeSelect.click()
  await expect(themeControl).toHaveCSS('backdrop-filter', 'blur(12px) saturate(1.35)')
  await expect(themeControl.locator('.ant-select-content-has-value')).toHaveCSS('opacity', '1')
  await expectAcrylic('.ant-select-dropdown')
  await page.locator('.ant-select-item-option-content').filter({ hasText: /^深色$/ }).click()
  await expect(shell).toHaveAttribute('data-app-theme', 'dark')
  const sidebarItem = sidebar.getByRole('button', { name: '倒计时关机', exact: true })
  await expect(sidebarItem).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(sidebarItem).toHaveCSS('backdrop-filter', 'none')
  await sidebarItem.hover()
  await expect(sidebarItem).toHaveCSS('background-color', 'rgba(204, 222, 251, 0.14)')
  await expect(sidebarItem).toHaveCSS('backdrop-filter', 'none')
  await themeSelect.hover()
  await expect(sidebarItem).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(sidebarItem).toHaveCSS('backdrop-filter', 'none')
  await themeSelect.click()
  await page.locator('.ant-select-item-option-content').filter({ hasText: /^跟随系统$/ }).click()
  const minimize = button('最小化')
  const titlebarBlur = 'blur(12px) saturate(1.35)'
  const expectTitlebarHover = async item => {
    await item.hover()
    await expect(item).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(item.locator('.window-caption-icon')).toHaveCSS('scale', '1.15')
    await expect(page.locator('.hover-popover:visible')).toHaveCount(0)
  }
  await expectTitlebarHover(minimize)
  await expect(minimize).toHaveCSS('backdrop-filter', 'none')
  await page.mouse.down()
  try {
    await expect(minimize).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(minimize).toHaveCSS('backdrop-filter', titlebarBlur)
  } finally {
    await page.mouse.move(0, 100)
    await page.mouse.up()
  }
  await page.keyboard.press('Tab')
  const maximize = button('最大化')
  await maximize.focus()
  await expect(maximize).toHaveCSS('backdrop-filter', titlebarBlur)
  const close = button('关闭窗口')
  const redCloseIcon = /^rgb\((197, 27, 53|255, 120, 137)\)$/
  await expectTitlebarHover(close)
  await expect(close.locator('.window-caption-icon')).toHaveCSS('color', redCloseIcon)
  await button('倒计时关机').click()
  await page.evaluate(() => {
    const recordMenuOpacity = event => {
      if (event.animationName !== 'popup-exit' || !event.target.matches('.ant-dropdown')) return
      const animation = event.target.getAnimations().find(item => item.animationName === event.animationName)
      if (!animation) return
      animation.pause()
      animation.currentTime = animation.effect.getComputedTiming().duration / 2
      const wrapper = getComputedStyle(event.target)
      const surface = getComputedStyle(event.target.querySelector('.ant-dropdown-menu'))
      event.target.dataset.menuEntrance = `${wrapper.opacity}:${wrapper.animationDirection}:${surface.animationDirection}:${surface.backdropFilter}`
      animation.play()
      document.removeEventListener('animationstart', recordMenuOpacity)
    }
    document.addEventListener('animationstart', recordMenuOpacity)
  })
  await button('更多关机选项').click()
  await expectAcrylic('.ant-dropdown-menu')
  await expect(page.locator('.ant-dropdown:visible')).toHaveAttribute('data-menu-entrance', '1:reverse:reverse:blur(20px) saturate(1.35)')
  await page.evaluate(() => {
    const recordMenuExit = event => {
      if (event.animationName !== 'popup-surface-exit' || !event.target.matches('.ant-dropdown-menu')) return
      const animation = event.target.getAnimations().find(item => item.animationName === event.animationName)
      if (!animation) return
      const { duration } = animation.effect.getComputedTiming()
      animation.pause()
      animation.currentTime = duration / 2
      const opacity = Number(getComputedStyle(event.target).opacity)
      const wrapper = getComputedStyle(event.target.closest('.ant-dropdown'))
      document.body.dataset.menuExit = `${duration}:${opacity > 0 && opacity < 1}:${wrapper.opacity}:${wrapper.animationName}:${wrapper.animationDuration}`
      animation.play()
      document.removeEventListener('animationstart', recordMenuExit)
    }
    document.addEventListener('animationstart', recordMenuExit)
  })
  await button('更多关机选项').click()
  await expect(page.locator('body')).toHaveAttribute('data-menu-exit', '120:true:1:popup-exit:0.12s')
  await button('添加预设').click()
  await expectAcrylic('.ant-popover-container')
  await page.getByRole('combobox', { name: '预设电源动作' }).click()
  await expectAcrylic('.ant-select-dropdown')
  await button('定时关机').click()
  await page.locator('.time-card .ant-picker input').click()
  await expectAcrylic('.ant-picker-panel-container')
  await button('设置').click()
  await material.click()
  await page.locator('.ant-select-item-option-content').filter({ hasText: /^纯色$/ }).click()
  await expect(shell).toHaveAttribute('data-window-material', 'solid')
  await expectTitlebarHover(close)
  await expect(close.locator('.window-caption-icon')).toHaveCSS('color', redCloseIcon)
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
  await expect(page.getByRole('dialog', { name: '普通关机提醒' })).toBeVisible()
  await capture('preview-warning')
  await button('返回修改').click()
  await expect(page.getByRole('dialog')).toBeHidden()
  assert.equal((await snapshot()).value.task.status, 'idle')

  await button('更多关机选项').click()
  const busyProtection = page.getByRole('checkbox', { name: '全屏时跳过关机' })
  await expect(busyProtection).not.toBeChecked()
  await busyProtection.check()
  await expect(busyProtection).toBeVisible()
  await expect(busyProtection).toBeChecked()
  await button('开始关机任务').click()
  await button('修改睡眠恢复设置').click()
  await expect(page.getByRole('heading', { name: '睡眠期间错过任务时' })).toBeFocused()
  assert.equal((await snapshot()).value.task.status, 'idle')
  await button('倒计时关机').click()
  await button('更多关机选项').click()
  await expect(busyProtection).toBeChecked()
  await button('开始关机任务').click()
  await button('确认并开始').click()
  assert.equal((await snapshot()).value.task.task.skipWhenBusy, true)
  await expect(button('取消关机任务')).toBeEnabled()
  await expect(page.getByRole('dialog')).toBeHidden()
  const progress = page.getByRole('progressbar', { name: '任务剩余进度' })
  await expect(progress).toHaveCSS('--task-urgency', '0%')
  const initialProgress = await progress.evaluate(element => element.value)
  assert.ok(initialProgress > 90 && initialProgress <= 100)
  const progressFitsCard = await progress.evaluate(element => {
    const bar = element.getBoundingClientRect()
    const card = element.closest('.running-task').getBoundingClientRect()
    return Math.abs(card.width - bar.width) <= 2 && Math.abs(card.bottom - bar.bottom) <= 1
  })
  assert.ok(progressFitsCard, '进度条应贴合卡片底边并铺满宽度')
  await expect.poll(() => progress.evaluate(element => element.value)).toBeLessThan(initialProgress)
  await expect(page.locator('.running-task').getByRole('button', { name: '取消关机任务' })).toHaveCount(0)
  await checkNarrowSchedule(async () => {
    const task = page.getByRole('region', { name: '关机任务已启动' })
    await expect(task.getByText('预计执行', { exact: false })).toBeVisible()
    await expect(task.getByRole('button', { name: '取消关机任务' })).toBeInViewport()
  })
  await emulation.detach()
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
  await button('更多关机选项').click()
  await busyProtection.uncheck()
  await expect(busyProtection).toBeVisible()
  await button('更多关机选项').click()

  await button('2 小时').click()
  await expect(page.getByRole('spinbutton', { name: '小时' })).toHaveValue('2')
  await page.getByRole('group', { name: '倒计时历史' }).getByRole('button').first().click()
  await expect(minutes).toHaveValue('30')

  const addPreset = button('添加预设')
  const savePreset = page.locator('form button[type=submit]').filter({ hasText: '保存预设' })
  await addPreset.click()
  await page.getByRole('spinbutton', { name: '预设分钟' }).fill('30')
  await savePreset.click({ timeout: 5000 })
  await expect(page.getByText('该预设已存在')).toBeVisible()
  const presetMinutes = page.getByRole('spinbutton', { name: '预设分钟' })
  await presetMinutes.fill('7')
  await savePreset.click({ timeout: 5000 })
  await expect(button('7 分钟')).toBeVisible()
  await expect(savePreset).toBeHidden()
  await addPreset.click()
  await expect(presetMinutes).toBeVisible()
  await presetMinutes.fill('8')
  await page.getByRole('combobox', { name: '预设电源动作' }).click()
  await page.locator('.ant-select-item-option').getByText('强制重启', { exact: true }).click()
  await page.getByRole('checkbox', { name: '全屏时跳过', exact: true }).check()
  await savePreset.click({ timeout: 5000 })
  await expect(button('8 分钟')).toBeVisible()
  await expect(addPreset).toHaveCount(0)
  await button('8 分钟').click()
  await expect(button('开始强制重启任务')).toBeVisible()
  await button('30 分钟').click()
  await expect(button('开始关机任务')).toBeVisible()
  await button('删除预设 7 分钟 关机').focus()
  await button('删除预设 7 分钟 关机').press('Enter')
  await expect(addPreset).toBeVisible()

  const reminderOpened = context.waitForEvent('page')
  const starts = await page.evaluate(() => window.shutdownApp.start({
    mode: 'countdown', hours: 0, minutes: 0, seconds: 29
  }, false))
  assert.equal(starts.ok, true, JSON.stringify(starts))
  const reminderPage = await reminderOpened
  const more = reminderPage.getByRole('button', { name: '更多延后选项' })
  await expect(more).toBeEnabled()
  await expect(reminderPage.getByRole('banner')).toHaveText('即将关机')
  await expect(reminderPage.locator('.time-card')).toBeVisible()
  const reminderProgress = reminderPage.getByRole('progressbar', { name: '任务剩余进度' })
  const urgency = locator => locator.evaluate(element => parseFloat(getComputedStyle(element).getPropertyValue('--task-urgency')))
  const initialReminderUrgency = await urgency(reminderProgress)
  assert.ok(initialReminderUrgency > 50 && initialReminderUrgency < 100)
  assert.ok(await urgency(progress) > 50)
  await expect.poll(() => urgency(reminderProgress)).toBeGreaterThan(initialReminderUrgency)
  await expect(reminderProgress).toBeInViewport({ ratio: 1 })
  await expect(reminderPage.locator('.running-task-countdown')).toBeVisible()
  const reminderCancel = reminderPage.getByRole('button', { name: '取消任务', exact: true })
  await expect(reminderCancel).toBeInViewport()
  const actionCentered = await reminderCancel.evaluate(button => {
    const window = button.closest('.reminder-shell').getBoundingClientRect()
    const card = button.closest('main').querySelector('.running-task').getBoundingClientRect()
    const action = button.getBoundingClientRect()
    return Math.abs((action.top - card.bottom) - (window.bottom - action.bottom)) <= 1
  })
  assert.ok(actionCentered, '提醒窗口的按钮组应在卡片和窗口底边之间垂直居中')
  const mainBackground = await page.locator('.app-main').evaluate(element => getComputedStyle(element).backgroundColor)
  await expect(reminderPage.locator('.reminder-shell')).toHaveCSS('background-color', mainBackground)
  await expect(reminderPage.getByRole('banner')).toHaveCSS('background-color', mainBackground)
  const reminderClose = reminderPage.getByRole('button', { name: '关闭窗口', exact: true })
  await reminderClose.hover()
  await expect(reminderClose.locator('.window-caption-icon')).toHaveCSS('scale', '1.15')
  await expect(reminderPage.locator('.hover-popover:visible')).toHaveCount(0)
  const reminderShell = reminderPage.locator('.reminder-shell')
  assert.equal((await page.evaluate(() => window.shutdownApp.setWindowMaterial('acrylic'))).ok, true)
  await expect(reminderShell).toHaveAttribute('data-window-material', 'acrylic')
  await expect(reminderShell).not.toHaveCSS('background-color', mainBackground)
  await expect(reminderPage.getByRole('banner')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  assert.equal((await page.evaluate(() => window.shutdownApp.setWindowMaterial('solid'))).ok, true)
  await expect(reminderShell).toHaveCSS('background-color', mainBackground)
  await reminderPage.screenshot({ path: `${output}/preview-reminder.png`, animations: 'disabled' })
  const topmost = () => powershell(`Add-Type -Name ReminderWindow -Namespace Smoke -MemberDefinition 'public delegate bool Callback(IntPtr hwnd, IntPtr value); [DllImport("user32.dll")] public static extern bool EnumWindows(Callback callback, IntPtr value); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid); [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr hwnd, int index);'; $script:found = $false; [void][Smoke.ReminderWindow]::EnumWindows({ param($window, $unused) $owner = [uint32]0; [void][Smoke.ReminderWindow]::GetWindowThreadProcessId($window, [ref]$owner); if ($owner -eq ${application.pid} -and [Smoke.ReminderWindow]::IsWindowVisible($window) -and (([Smoke.ReminderWindow]::GetWindowLongW($window, -20) -band 8) -ne 0)) { $script:found = $true; return $false }; return $true }, [IntPtr]::Zero); $script:found`) === 'True'
  await expect.poll(topmost).toBe(true)
  const repeated = spawn(executable, [], { env })
  const repeatedExited = new Promise((resolve, reject) => {
    repeated.once('exit', resolve)
    repeated.once('error', reject)
  })
  try {
    assert.equal(await Promise.race([repeatedExited, delay(5000, 'timeout')]), 0)
    assert.equal((await snapshot()).value.task.task.id, starts.value.task.id)
  } finally {
    if (repeated.exitCode === null) {
      repeated.kill()
    }
  }
  await more.click()
  await reminderPage.getByRole('menuitem', { name: '延后 10 分钟' }).click()
  await expect.poll(async () => (await snapshot()).value.task.task.targetAt).toBe(starts.value.task.targetAt + 600_000)
  await button('取消关机任务').click()
  await expect(button('开始关机任务')).toBeEnabled()
  const persisted = JSON.parse(await readFile(resolve(appDir, 'preferences.json'), 'utf8'))
  assert.deepEqual(persisted.countdownHistory.slice(0, 2), [
    { seconds: 29, action: 'shutdown', force: false, skipWhenBusy: false },
    { seconds: 1800, action: 'shutdown', force: false, skipWhenBusy: true }
  ])
  assert.deepEqual(persisted.countdownPresets, [
    ...[1800, 3600, 7200].map(shutdownPreset),
    { seconds: 480, action: 'restart', force: true, skipWhenBusy: true },
    shutdownPreset(0)
  ])
  await button('删除历史 29 秒 关机').focus()
  await button('删除历史 29 秒 关机').press('Enter')
  await expect(button('00:00:29')).toHaveCount(0)
  await button('清空最近使用').click()
  await expect(page.getByRole('group', { name: '倒计时历史' })).toHaveCount(0)
  const cleared = JSON.parse(await readFile(resolve(appDir, 'preferences.json'), 'utf8'))
  assert.deepEqual(cleared.countdownHistory, [0, 0, 0, 0, 0])

  const finalTask = await page.evaluate(() => window.shutdownApp.start({
    mode: 'datetime', targetAt: Date.now() + 25_000
  }, false))
  assert.equal(finalTask.ok, true, JSON.stringify(finalTask))
  const cancelReminder = reminderPage.getByRole('button', { name: '取消任务', exact: true })
  await expect.poll(async () => {
    const log = await readFile(resolve(appDir, 'logs/autoshutdown.log'), 'utf8')
    return log.split('reminder stage=Final').length - 1
  }).toBe(2)
  await expect(cancelReminder).toBeEnabled()
  await cancelReminder.click()
  await expect.poll(async () => (await snapshot()).value.task.status).toBe('idle')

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
  const recordAlertEntry = () => page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (keyframes, options) {
      const animation = animate.call(this, keyframes, options)
      if (this.classList.contains('page-alert')) {
        window.alertEntry = { keyframes: animation.effect.getKeyframes(), timing: animation.effect.getTiming() }
        Element.prototype.animate = animate
      }
      return animation
    }
  })
  await recordAlertEntry()
  await button('开始关机任务').click()
  const invalidDate = page.getByRole('alert').filter({ hasText: '请选择晚于当前时间的关机日期和时间' })
  await expect(invalidDate).toBeVisible()
  const { keyframes, timing } = await page.evaluate(() => window.alertEntry)
  assert.equal(timing.direction, 'reverse')
  assert.equal(timing.duration, 300)
  assert.equal(keyframes[0].opacity, '1')
  assert.equal(keyframes[1].opacity, '0')
  for (const property of ['maxHeight', 'paddingTop', 'paddingBottom', 'marginBottom']) {
    assert.ok(Number.parseFloat(keyframes[0][property]) > 0)
    assert.equal(keyframes[1][property], '0px')
  }
  await invalidDate.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
  const alertBounds = await invalidDate.boundingBox()
  const formBounds = await page.locator('.mode-panel').boundingBox()
  assert.equal(formBounds.y - (alertBounds.y + alertBounds.height), 20)
  await capture('preview-datetime-error')
  await invalidDate.locator('button').click()
  await expect(invalidDate).toBeHidden()
  const datetimePresets = page.getByRole('group', { name: '定时关机预设' })
  for (const label of ['今日 12:00', '今日 18:00', '明日 00:00']) {
    await expect(datetimePresets.getByRole('button', { name: label, exact: true })).toBeVisible()
  }
  await addPreset.click()
  await savePreset.click()
  await expect(button('今日 00:00')).toBeVisible()
  await button('今日 00:00').click()
  await button('开始关机任务').click()
  await expect(invalidDate).toBeVisible()
  await button('倒计时关机').click()
  await expect(invalidDate).toBeHidden()
  await button('定时关机').click()
  await expect(invalidDate).toBeHidden()
  await addPreset.click()
  await page.getByRole('combobox', { name: '预设日期' }).click()
  await page.getByText('明日', { exact: true }).click()
  for (const [unit, value] of [['时', '23'], ['分', '59'], ['秒', '59']]) {
    await page.getByRole('spinbutton', { name: `预设${unit}` }).fill(value)
  }
  await page.getByRole('combobox', { name: '预设电源动作' }).click()
  await page.locator('.ant-select-item-option').getByText('重启', { exact: true }).click()
  await savePreset.click()
  await expect(addPreset).toHaveCount(0)
  await button('明日 23:59:59').click()
  await expect(dateInput).toHaveValue(/ 23:59:59$/)
  await expect(button('开始重启任务')).toBeVisible()
  const storedPresets = JSON.parse(await readFile(resolve(appDir, 'preferences.json'), 'utf8'))
  assert.deepEqual(storedPresets.datetimePresets, [
    ...[43200, 64800, 86400, 0].map(shutdownPreset),
    { ...shutdownPreset(172799), action: 'restart' }
  ])
  assert.deepEqual(storedPresets.countdownPresets, persisted.countdownPresets)
  await button('删除预设 今日 00:00 关机').press('Enter')
  await expect(addPreset).toBeVisible()

  const simulated = await page.evaluate(() => window.shutdownApp.start({ mode: 'datetime', targetAt: Date.now() + 1200 }, false))
  assert.equal(simulated.ok, true, JSON.stringify(simulated))
  await expect(page.getByText('模拟关机已触发，电脑仍在运行。')).toBeVisible()

  await button('更多关机选项').click()
  const forceOption = page.getByRole('menuitem', { name: '强制关机' })
  const actionDividers = page.getByRole('menu').getByRole('separator')
  await expect(actionDividers).toHaveCount(2)
  for (const divider of await actionDividers.all()) {
    await expect(divider).toHaveCSS('margin-left', '12px')
    await expect(divider).toHaveCSS('margin-right', '12px')
  }
  await expect(forceOption.locator('[data-icon="thunderbolt"]')).toBeVisible()
  await expect(forceOption).toHaveClass(/ant-dropdown-menu-item-danger/)
  await forceOption.click()
  await expect(button('开始强制关机任务')).toBeEnabled()
  await expect(button('开始强制关机任务').locator('[data-icon="thunderbolt"]')).toBeVisible()
  assert.notEqual((await snapshot()).value.task.status, 'running')
  await button('开始强制关机任务').click()
  const forcedDialog = page.getByRole('dialog', { name: '强制关机提醒' })
  await expect(forcedDialog.getByRole('checkbox', { name: '不再提示' })).toHaveCount(0)
  await forcedDialog.getByRole('button', { name: '确认并开始' }).click()
  await expect(page.getByText('强制关机任务已启动')).toBeVisible()
  assert.equal((await snapshot()).value.task.task.force, true)
  await button('取消强制关机任务').click()
  await button('更多关机选项').click()
  await page.getByRole('menuitem', { name: '关机', exact: true }).click()

  const forced = await page.evaluate(() => window.shutdownApp.start({
    mode: 'datetime', targetAt: Date.now() + 2500
  }, false, true))
  assert.equal(forced.ok, true, JSON.stringify(forced))
  await expect(reminderPage.getByRole('banner')).toHaveText('即将强制关机')
  await expect(page.getByText('模拟强制关机已触发，电脑仍在运行。')).toBeVisible()


  const { powerCapabilities } = (await snapshot()).value
  for (const [action, label, available] of [
    ['restart', '重启', true],
    ['sleep', '睡眠', powerCapabilities.sleep],
    ['hibernate', '休眠', powerCapabilities.hibernate]
  ]) {
    const scheduled = await page.evaluate(action => window.shutdownApp.start({
      mode: 'datetime', targetAt: Date.now() + 1250, action
    }, false), action)
    assert.equal(scheduled.ok, available, JSON.stringify(scheduled))
    if (available) {
      assert.equal(scheduled.value.task.action, action)
      await expect(page.getByText(`模拟${label}已触发，电脑仍在运行。`)).toBeVisible()
    }
  }

  sendWindowMessage(0x218, 4)
  const sleeping = await page.evaluate(() => window.shutdownApp.start({ mode: 'datetime', targetAt: Date.now() + 750 }, false))
  assert.equal(sleeping.ok, true, JSON.stringify(sleeping))
  await delay(1000)
  assert.equal((await snapshot()).value.task.status, 'running')
  await recordAlertEntry()
  sendWindowMessage(0x218, 18)
  const missedWarning = page.getByText('电脑睡眠期间已错过关机时间，任务已取消。')
  await expect(missedWarning).toBeVisible()
  assert.equal(await page.evaluate(() => window.alertEntry.timing.direction), 'reverse')
  await button('设置').click()
  await expect(missedWarning).toHaveCount(0)
  const recovery = mode => page.evaluate(mode => window.shutdownApp.setSleepRecovery({ mode, delayMinutes: 1 }), mode)
  assert.equal((await recovery('delay')).ok, true)
  await expect(page.getByRole('radio', { name: '恢复后延迟执行' })).toBeChecked()
  const invalidRecovery = await page.evaluate(() => window.shutdownApp.setSleepRecovery({ mode: 'delay', delayMinutes: 121 }))
  assert.equal(invalidRecovery.ok, false)
  sendWindowMessage(0x218, 4)
  const delayedOnResume = await page.evaluate(() => window.shutdownApp.start({
    mode: 'datetime', targetAt: Date.now() + 750
  }, false))
  assert.equal(delayedOnResume.ok, true, JSON.stringify(delayedOnResume))
  assert.equal((await recovery('immediate')).ok, true)
  assert.equal((await page.evaluate(() => window.shutdownApp.closeWindow('tray'))).ok, true)
  await expect.poll(isVisible).toBe(false)
  await delay(1000)
  const resumedAt = Date.now()
  sendWindowMessage(0x218, 18)
  const delayedTask = (await snapshot()).value.task
  assert.equal(delayedTask.status, 'running')
  assert.equal(delayedTask.task.id, delayedOnResume.value.task.id)
  assert.deepEqual(delayedTask.task.sleepRecovery, { mode: 'delay', delayMinutes: 1 })
  assert.ok(delayedTask.task.targetAt >= resumedAt + 60_000)
  assert.ok(delayedTask.task.targetAt <= Date.now() + 60_000)
  await expect.poll(topmost).toBe(false)
  const reopened = spawn(executable, [], { env })
  try {
    await expect.poll(isVisible).toBe(true)
  } finally {
    if (reopened.exitCode === null) {
      reopened.kill()
    }
  }
  assert.equal((await page.evaluate(() => window.shutdownApp.cancel())).ok, true)

  sendWindowMessage(0x218, 4)
  const immediateOnResume = await page.evaluate(() => window.shutdownApp.start({
    mode: 'datetime', targetAt: Date.now() + 750
  }, false, true))
  assert.equal(immediateOnResume.ok, true, JSON.stringify(immediateOnResume))
  await delay(1000)
  sendWindowMessage(0x218, 18)
  await expect(page.getByText('模拟强制关机已触发，电脑仍在运行。')).toBeVisible()
  assert.equal((await recovery('cancel')).ok, true)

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
  const notified = await page.evaluate(() => window.shutdownApp.start({ mode: 'datetime', targetAt: Date.now() + 240_000 }, false))
  assert.equal(notified.ok, true, JSON.stringify(notified))
  await expect.poll(async () => readFile(resolve(appDir, 'logs/autoshutdown.log'), 'utf8')).toContain('reminder stage=FiveMinutes')
  assert.equal((await page.evaluate(() => window.shutdownApp.cancel())).ok, true)

  const dismissed = await page.evaluate(() => window.shutdownApp.start({
    mode: 'datetime', targetAt: Date.now() + 25_000
  }, false))
  assert.equal(dismissed.ok, true, JSON.stringify(dismissed))
  await expect.poll(topmost).toBe(true)
  await reminderPage.getByRole('button', { name: '关闭窗口', exact: true }).click()
  await expect.poll(topmost).toBe(false)
  assert.equal((await snapshot()).value.task.task.id, dismissed.value.task.id)
  assert.equal((await page.evaluate(() => window.shutdownApp.cancel())).ok, true)

  const pendingExit = await page.evaluate(() => window.shutdownApp.start({ mode: 'datetime', targetAt: Date.now() + 60000 }, false))
  assert.equal(pendingExit.ok, true, JSON.stringify(pendingExit))
  await expect.poll(async () => readFile(resolve(appDir, 'logs/autoshutdown.log'), 'utf8')).toContain('reminder stage=OneMinute')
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
  const log = await readFile(resolve(appDir, 'logs/autoshutdown.log'), 'utf8')
  for (const event of ['app_started', 'second_instance_forwarded', 'task_delayed', 'task_cancelled', 'task_missed reason=sleep', 'reminder stage=OneMinute']) {
    assert.ok(log.includes(event), event)
  }
  assert.deepEqual(errors, [])
  console.log('PASS: WebView2 界面、设置、两种输入框焦点、关机提醒、窗口询问和二次确认、预设与历史、置顶提醒与延后、单实例、模拟到期与休眠处理。')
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
