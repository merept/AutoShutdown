import { _electron as electron } from '@playwright/test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

// 开发构建 app.isPackaged 为 false，到期只能进入模拟分支。
const packaged = process.argv.includes('--packaged')
const application = await electron.launch(packaged
  ? { executablePath: resolve('release/win-unpacked/AutoShutdown.exe'), args: [] }
  : { args: [resolve('out/main/index.js')] })
try {
  assert.equal(await application.evaluate(({ app }) => app.isPackaged), packaged)
  const page = await application.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.getByRole('button', { name: '开始关机任务', exact: true }).waitFor()
  await page.waitForFunction(() => !document.querySelector('button[aria-label="开始关机任务"]').disabled)
  await page.evaluate(() => window.shutdownApp.restoreWarning())
  const capture = async name => {
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))))
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.screenshot({ path: `docs/screenshots/${name}.png` })
  }
  await mkdir('docs/screenshots', { recursive: true })
  await capture('main')
  await page.getByRole('button', { name: '开始关机任务', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  await capture('warning')
  await page.getByRole('button', { name: '返回修改', exact: true }).click()
  await page.locator('.ant-modal-wrap').waitFor({ state: 'hidden' })
  assert.equal((await page.evaluate(() => window.shutdownApp.getSnapshot())).value.task.status, 'idle')
  if (packaged) {
    assert.deepEqual(errors, [])
    console.log('PASS: 正式目录版启动、preload 通信与风险弹窗；未创建任务或执行关机。')
    process.exitCode = 0
  } else {
  await page.getByRole('button', { name: '开始关机任务', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  await page.getByRole('button', { name: '确认并开始', exact: true }).click()
  await page.locator('.ant-modal-wrap').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '取消关机任务', exact: true }).waitFor()
  await page.locator('.ant-modal-wrap').waitFor({ state: 'hidden' })
  await capture('running')
  await page.evaluate(() => window.shutdownApp.setCloseBehavior('ask'))
  await page.getByRole('button', { name: '关闭窗口', exact: true }).click()
  await page.getByRole('button', { name: '最小化到托盘', exact: true }).click()
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false)
  await application.evaluate(({ app }) => app.emit('second-instance'))
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true)
  assert.equal((await page.evaluate(() => window.shutdownApp.getSnapshot())).value.task.status, 'running')
  await page.getByRole('button', { name: '取消关机任务', exact: true }).click()
  await page.getByRole('button', { name: '开始关机任务', exact: true }).waitFor()
  await page.getByRole('button', { name: '最大化', exact: true }).click()
  await page.getByRole('button', { name: '还原', exact: true }).waitFor()
  await page.getByRole('button', { name: '还原', exact: true }).click()
  await page.getByText('定时关机', { exact: true }).click()
  await page.getByRole('textbox', { name: '关机日期和时间' }).fill('2026-12-31 23:59:59')
  await page.getByRole('textbox', { name: '关机日期和时间' }).press('Enter')
  await capture('datetime')
  assert.deepEqual(errors, [])
  console.log('PASS: Electron 真实窗口、提醒确认/取消、创建/取消、托盘隐藏/恢复、最大化/还原、定时输入；未执行真实关机。')
  }
} catch (error) {
  const page = await application.firstWindow()
  console.error(await page.locator('body').innerText())
  console.error(await page.evaluate(() => window.shutdownApp.getSnapshot()))
  await page.screenshot({ path: 'docs/screenshots/failure.png', animations: 'disabled' })
  throw error
} finally { await application.close() }
