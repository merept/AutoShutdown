// @vitest-environment jsdom
import './setup'
import { beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import App from '../src/renderer/src/App'
import type { AppSnapshot, ShutdownAppAPI } from '../src/shared/contracts'
import { version } from '../package.json'
import releaseNotes from '../RELEASE.md?raw'
let api: ShutdownAppAPI
let value: AppSnapshot
let exitListener: () => void
const defaultRecovery = { mode: 'cancel', delayMinutes: 5 } as const

beforeEach(() => {
  localStorage.clear()
  value = { task: { status: 'idle', task: null, message: null }, preferences: { skipWarning: false, trayHintSeen: false, closeBehavior: 'ask', appTheme: 'system', sleepRecovery: defaultRecovery, checkForUpdatesOnStartup: false, autoStart: false, autoStartSilent: false }, window: { maximized: false } }

  api = {
    updates: {
      check: vi.fn(async () => ({ ok: true as const, value: null })),
      install: vi.fn(async () => ({ ok: true as const, value: null })),
      setCheckOnStartup: vi.fn(async enabled => ({ ok: true as const, value: { ...value.preferences, checkForUpdatesOnStartup: enabled } }))
    },
    getSnapshot: vi.fn(async () => ({ ok: true as const, value })),
    start: vi.fn(async () => ({ ok: true as const, value: value.task })),
    cancel: vi.fn(async () => ({ ok: true as const, value: value.task })),
    restoreWarning: vi.fn(async () => ({ ok: true as const, value: { ...value.preferences, skipWarning: false } })),
    setCloseBehavior: vi.fn(async behavior => ({ ok: true as const, value: { ...value.preferences, closeBehavior: behavior } })),
    setSidebarMode: vi.fn(async sidebarMode => ({ ok: true as const, value: { ...value.preferences, sidebarMode } })),
    setAcrylicOpacity: vi.fn(async acrylicOpacity => ({ ok: true as const, value: { ...value.preferences, acrylicOpacity } })),
    setWindowMaterial: vi.fn(async windowMaterial => ({ ok: true as const, value: { ...value.preferences, windowMaterial } })),
    setAppTheme: vi.fn(async theme => ({ ok: true as const, value: { ...value.preferences, appTheme: theme } })),
    setSleepRecovery: vi.fn(async sleepRecovery => ({ ok: true as const, value: { ...value.preferences, sleepRecovery } })),
    setAutoStart: vi.fn(async autoStart => ({ ok: true as const, value: { ...value.preferences, autoStart } })),
    setAutoStartSilent: vi.fn(async autoStartSilent => ({ ok: true as const, value: { ...value.preferences, autoStartSilent } })),
    windowAction: vi.fn(async () => ({ ok: true as const, value: { maximized: false } })),
    closeWindow: vi.fn<ShutdownAppAPI['closeWindow']>(async action => ({ ok: true, value: action === 'request' ? 'ask' : action === 'exit' ? 'confirmExit' : 'done' })),
    confirmExit: vi.fn(async () => ({ ok: true as const, value: null })),
    onSnapshot: vi.fn(() => vi.fn()),

    onExitRequested: vi.fn(cb => {
      exitListener = cb
      return vi.fn()
    }),

    onWindowCloseRequested: vi.fn(() => vi.fn())
  }

  window.shutdownApp = api
})

it('勾选全屏避让后将选项传给本次任务', async () => {
  value.preferences.skipWarning = true
  render(<App />)
  const moreOptions = await screen.findByRole('button', { name: '更多关机选项' })
  expect(screen.queryByRole('checkbox', { name: '全屏时跳过关机' })).not.toBeInTheDocument()
  await userEvent.click(moreOptions)
  const menu = await screen.findByRole('menu')
  const option = within(menu).getByRole('checkbox', { name: '全屏时跳过关机' })
  const [, divider] = within(menu).getAllByRole('separator')
  expect(divider.compareDocumentPosition(option) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(option).not.toBeChecked()
  await userEvent.click(option)
  expect(option).toBeChecked()
  expect(moreOptions).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(option.closest('[role="menuitem"]')!)
  expect(moreOptions).toHaveAttribute('aria-expanded', 'true')
  expect(option).not.toBeChecked()
  await userEvent.click(option)
  await userEvent.click(screen.getByRole('button', { name: '定时关机' }))
  await userEvent.click(screen.getByRole('button', { name: '更多关机选项' }))
  expect(await screen.findByRole('checkbox', { name: '全屏时跳过关机' })).toBeChecked()
  await userEvent.click(screen.getByRole('button', { name: '倒计时关机' }))
  await userEvent.click(screen.getByRole('button', { name: '开始关机任务' }))
  expect(api.start).toHaveBeenCalledWith({ mode: 'countdown', hours: 0, minutes: 30, seconds: 0 }, true, false, true)
})

it('从设置切换纯色和亚克力窗口材质', async () => {
  const user = userEvent.setup()
  const { container } = render(<App />)
  const shell = container.querySelector('.app-shell')
  await user.click(await screen.findByRole('button', { name: '设置' }))
  const selector = screen.getByRole('combobox', { name: '窗口材质' })
  expect(shell).toHaveAttribute('data-window-material', 'solid')

  await user.click(selector)
  await user.click(await screen.findByText('亚克力', { selector: '.ant-select-item-option-content' }))
  expect(api.setWindowMaterial).toHaveBeenCalledWith('acrylic')
  await waitFor(() => expect(shell).toHaveAttribute('data-window-material', 'acrylic'))

  await user.click(selector)
  await user.click(await screen.findByText('纯色', { selector: '.ant-select-item-option-content' }))
  expect(api.setWindowMaterial).toHaveBeenCalledWith('solid')
  await waitFor(() => expect(shell).toHaveAttribute('data-window-material', 'solid'))
})

it('外观设置后台保存时保持可交互，不透明度只在滑动结束后保存', async () => {
  const user = userEvent.setup()
  let finishTheme = () => {}
  let finishMaterial = () => {}
  let finishOpacity = () => {}
  vi.mocked(api.setAppTheme).mockImplementationOnce(appTheme => new Promise(resolve => {
    finishTheme = () => resolve({ ok: true, value: { ...value.preferences, appTheme } })
  }))
  vi.mocked(api.setWindowMaterial).mockImplementationOnce(windowMaterial => new Promise(resolve => {
    finishMaterial = () => resolve({ ok: true, value: { ...value.preferences, windowMaterial } })
  }))
  vi.mocked(api.setAcrylicOpacity).mockImplementationOnce(acrylicOpacity => new Promise(resolve => {
    finishOpacity = () => resolve({ ok: true, value: { ...value.preferences, acrylicOpacity } })
  }))
  const { container } = render(<App />)
  const shell = container.querySelector<HTMLElement>('.app-shell')!
  await user.click(await screen.findByRole('button', { name: '设置' }))
  const theme = screen.getByRole('combobox', { name: '应用主题' })
  const material = screen.getByRole('combobox', { name: '窗口材质' })
  const sleep = screen.getByRole('radio', { name: '恢复后立即执行' })
  expect(screen.queryByRole('slider', { name: '不透明度' })).toBeNull()
  await user.click(theme)
  await user.click(await screen.findByText('深色', { selector: '.ant-select-item-option-content' }))
  expect(shell).toHaveAttribute('data-app-theme', 'dark')
  expect(material).toBeEnabled()

  await user.click(material)
  await user.click(await screen.findByText('亚克力', { selector: '.ant-select-item-option-content' }))
  const slider = await screen.findByRole('slider', { name: '不透明度' })
  expect(theme).toBeEnabled()
  expect(sleep).toBeEnabled()
  await act(async () => finishTheme())
  await act(async () => finishMaterial())
  expect(shell).toHaveAttribute('data-window-material', 'acrylic')
  expect(document.documentElement.style.getPropertyValue('--acrylic-opacity')).toBe('')

  fireEvent.keyDown(slider, { key: 'End', keyCode: 35 })
  expect(slider).toHaveAttribute('aria-valuenow', '100')
  expect(document.documentElement.style.getPropertyValue('--acrylic-opacity')).toBe('100%')
  expect(shell).toHaveAttribute('data-window-material', 'acrylic')
  expect(shell).toHaveAttribute('data-popup-material', 'acrylic')
  expect(api.setAcrylicOpacity).not.toHaveBeenCalled()
  fireEvent.keyUp(slider, { key: 'End', keyCode: 35 })
  await waitFor(() => expect(api.setAcrylicOpacity).toHaveBeenCalledWith(100))
  expect(sleep).toBeEnabled()
  expect(theme).toBeEnabled()
  expect(material).toBeEnabled()
  await act(async () => finishOpacity())
  expect(document.documentElement.style.getPropertyValue('--acrylic-opacity')).toBe('100%')
})

it('从侧栏顶部切换折叠并通过图标导航', async () => {
  let finishSave = () => {}
  vi.mocked(api.setSidebarMode).mockImplementationOnce(sidebarMode => new Promise(resolve => {
    finishSave = () => resolve({ ok: true, value: { ...value.preferences, sidebarMode } })
  }))
  const user = userEvent.setup()
  const { container } = render(<App />)
  const sidebar = await screen.findByRole('complementary', { name: '侧栏' })
  const toggle = within(sidebar).getByRole('button', { name: '折叠侧栏' })
  expect(within(sidebar).getAllByRole('button')[0]).toBe(toggle)
  await user.click(toggle)
  expect(api.setSidebarMode).toHaveBeenCalledWith('collapsed')
  const layout = container.querySelector('.app-layout')
  expect(layout).toHaveAttribute('data-sidebar-collapsed', 'true')
  const schedule = within(sidebar).getByRole('button', { name: '定时关机' })
  expect(schedule).toBeEnabled()
  await user.click(schedule)
  expect(schedule).toHaveAttribute('aria-pressed', 'true')

  await user.click(screen.getByRole('button', { name: '展开侧栏' }))
  expect(layout).toHaveAttribute('data-sidebar-collapsed', 'false')
  expect(api.setSidebarMode).toHaveBeenCalledTimes(1)
  await act(async () => finishSave())
  expect(api.setSidebarMode).toHaveBeenLastCalledWith('expanded')
  expect(layout).toHaveAttribute('data-sidebar-collapsed', 'false')
  expect(within(sidebar).getByRole('button', { name: '折叠侧栏' })).toBeVisible()
})

it('启动时恢复保存的折叠状态', async () => {
  value.preferences.sidebarMode = 'collapsed'
  const { container } = render(<App />)
  expect(await screen.findByRole('button', { name: '展开侧栏' })).toHaveAttribute('aria-expanded', 'false')
  expect(container.querySelector('.app-layout')).toHaveAttribute('data-sidebar-collapsed', 'true')
})

it('在设置页提供三种睡眠恢复策略', async () => {
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: '设置' }))
  expect(screen.getByRole('radio', { name: '取消任务' })).toBeChecked()
  expect(screen.getByRole('radio', { name: '恢复后立即执行' })).toBeEnabled()
  expect(screen.getByRole('radio', { name: '恢复后延迟执行' })).toBeEnabled()
  await userEvent.click(screen.getByRole('radio', { name: '恢复后延迟执行' }))
  const minutes = screen.getByRole('spinbutton', { name: '恢复后延迟' })
  await userEvent.clear(minutes)
  await userEvent.type(minutes, '10')
  expect(api.setSleepRecovery).toHaveBeenLastCalledWith({ mode: 'delay', delayMinutes: 5 })
  await userEvent.tab()
  expect(api.setSleepRecovery).toHaveBeenLastCalledWith({ mode: 'delay', delayMinutes: 10 })
  await userEvent.click(screen.getByRole('radio', { name: '恢复后立即执行' }))
  expect(screen.getByText('系统恢复后即执行，锁屏期间也可能关机。')).toBeInTheDocument()
  expect(api.setSleepRecovery).toHaveBeenLastCalledWith({ mode: 'immediate', delayMinutes: 10 })
})

it('开机自启开启后显示静默运行勾选框', async () => {
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: '设置' }))
  const autoStart = screen.getByRole('checkbox', { name: '登录 Windows 后自动启动' })
  expect(autoStart).not.toBeChecked()
  expect(screen.queryByRole('checkbox', { name: '静默运行' })).not.toBeInTheDocument()

  await userEvent.click(autoStart)
  expect(api.setAutoStart).toHaveBeenLastCalledWith(true)
  const silent = screen.getByRole('checkbox', { name: '静默运行' })
  expect(silent).not.toBeChecked()

  await userEvent.click(silent)
  expect(api.setAutoStartSilent).toHaveBeenLastCalledWith(true)
})

it('可离线查看当前版本的更新日志', async () => {
  vi.mocked(api.updates!.check).mockResolvedValue({ ok: false, error: 'offline' })
  const user = userEvent.setup()
  render(<ConfigProvider theme={{ token: { motion: false } }}><App /></ConfigProvider>)
  await user.click(await screen.findByRole('button', { name: '设置' }))
  await user.click(screen.getByRole('button', { name: '查看更新日志' }))
  const dialog = within(await screen.findByRole('dialog', { name: `版本 ${version} 更新日志` }))
  expect(dialog.getAllByRole('list')[0].closest('.release-notes-selectable')).not.toBeNull()
  const items = releaseNotes.match(/^- .+/gm) ?? []
  expect(dialog.getAllByRole('listitem')).toHaveLength(items.length)
  expect(api.updates!.check).not.toHaveBeenCalled()
  await user.click(dialog.getByText(/^关\s*闭$/))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: `版本 ${version} 更新日志` })).not.toBeInTheDocument())
})

it('可离线切换历史版本，且仅重置日志栏的滚动位置', async () => {
  vi.mocked(api.updates!.check).mockResolvedValue({ ok: false, error: 'offline' })
  const user = userEvent.setup()
  render(<ConfigProvider theme={{ token: { motion: false } }}><App /></ConfigProvider>)
  await user.click(await screen.findByRole('button', { name: '设置' }))
  await user.click(screen.getByRole('button', { name: '查看更新日志' }))
  await user.click(screen.getByRole('button', { name: '查看历史更新' }))

  const dialog = within(screen.getByRole('dialog', { name: '历史更新日志' }))
  const versions = dialog.getByRole('navigation', { name: '历史版本' })
  expect(versions.style.getPropertyValue('--release-history-accent')).toBe('#1677ff')
  expect(within(versions).getByRole('group', { name: '2.x' })).toBeInTheDocument()
  const olderGroup = within(versions).getByRole('group', { name: '1.x' })
  const first = within(versions).getByRole('button', { pressed: true })
  const [olderVersion] = within(olderGroup).getAllByRole('button')
  const initialNotes = dialog.getByRole('region', { name: `版本 ${first.textContent}` })
  expect(first).toHaveAttribute('aria-pressed', 'true')
  versions.scrollTop = 10
  initialNotes.scrollTop = 20

  await user.click(olderVersion)
  expect(dialog.getByRole('navigation', { name: '历史版本' })).toBe(versions)
  expect(versions.scrollTop).toBe(10)
  expect(first).toHaveAttribute('aria-pressed', 'false')
  expect(olderVersion).toHaveAttribute('aria-pressed', 'true')
  expect(olderVersion).toHaveFocus()
  expect(dialog.getByRole('region', { name: `版本 ${olderVersion.textContent}` }).scrollTop).toBe(0)
  expect(api.updates!.check).not.toHaveBeenCalled()

  await user.click(within(olderGroup).getByRole('button', { name: '1.1.0' }))
  const legacyNotes = within(dialog.getByRole('region', { name: '版本 1.1.0' }))
  const firstLegacyItem = legacyNotes.getAllByRole('listitem')[0]
  expect(within(firstLegacyItem).getByRole('strong')).toHaveTextContent(/^新增$/)
  expect(firstLegacyItem).toHaveTextContent(/^新增：倒计时/)

  await user.click(within(olderGroup).getByRole('button', { name: '1.0.2' }))
  const unlabelledNotes = within(dialog.getByRole('region', { name: '版本 1.0.2' }))
  expect(unlabelledNotes.queryByRole('strong')).not.toBeInTheDocument()

  await user.click(dialog.getByRole('button', { name: '返回当前版本' }))
  expect(screen.getByRole('dialog', { name: `版本 ${version} 更新日志` })).toBeInTheDocument()
})

it('手动检查在弹窗显示更新说明，并按版本号请求安装', async () => {
  const notes = '• 修复窗口恢复问题\n• 优化更新检查'
  vi.mocked(api.updates.check).mockResolvedValueOnce({ ok: true, value: { version: '1.0.0', notes } })
  const user = userEvent.setup()
  render(<App />)
  await user.click(screen.getByRole('button', { name: '设置' }))
  await user.click(screen.getByRole('button', { name: '检查更新' }))
  const prompt = within(await screen.findByRole('dialog', { name: '发现新版本 1.0.0' }))
  const list = within(prompt.getByRole('region', { name: '更新内容' })).getByRole('list')
  expect(list.closest('.release-notes-selectable')).not.toBeNull()
  expect(within(list).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    '修复窗口恢复问题',
    '优化更新检查'
  ])
  await user.click(prompt.getByRole('button', { name: '下载并安装' }))
  expect(api.updates.install).toHaveBeenCalledWith('1.0.0', expect.any(Function))
})

it('从启动更新弹窗安装时立即切换到关于区，并显示下载进度和失败原因', async () => {
  value.preferences.checkForUpdatesOnStartup = true
  vi.mocked(api.updates.check).mockResolvedValueOnce({ ok: true, value: { version: '1.0.0', notes: null } })
  let finishInstall!: (result: Awaited<ReturnType<ShutdownAppAPI['updates']['install']>>) => void

  vi.mocked(api.updates.install).mockImplementationOnce(() => new Promise(resolve => {
    finishInstall = resolve
  }))

  const user = userEvent.setup()
  render(<ConfigProvider theme={{ token: { motion: false } }}><App /></ConfigProvider>)
  const prompt = within(await screen.findByRole('dialog', { name: '发现新版本 1.0.0' }))
  await user.click(prompt.getByRole('button', { name: '下载并安装' }))

  expect(screen.getByRole('heading', { name: '设置' })).toBeVisible()
  const progress = screen.getByRole('progressbar', { name: '更新进度' })
  expect(progress).not.toHaveAttribute('aria-valuenow')
  const check = screen.getByRole('button', { name: '检查更新' })
  expect(check).toBeDisabled()
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '发现新版本 1.0.0' })).not.toBeInTheDocument())

  const [, report] = vi.mocked(api.updates.install).mock.calls[0]
  act(() => report({ stage: 'downloading', percent: 45 }))
  expect(progress).toHaveAttribute('aria-valuenow', '45')
  expect(screen.getByText('45%')).toBeVisible()

  act(() => report({ stage: 'installing' }))
  expect(screen.getByText('正在安装更新…')).toBeVisible()
  await act(async () => finishInstall({ ok: false, error: '安装更新失败。' }))
  expect(screen.queryByRole('progressbar', { name: '更新进度' })).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('安装更新失败。')
  expect(check).toBeEnabled()
})

it.each([null, ' \n '])('启动检查兼容无有效更新说明的清单（%j）', async notes => {
  value.preferences.checkForUpdatesOnStartup = true
  vi.mocked(api.updates.check).mockResolvedValueOnce({ ok: true, value: { version: '1.0.0', notes } })
  render(<App />)
  const prompt = within(await screen.findByRole('dialog', { name: '发现新版本 1.0.0' }))
  expect(prompt.queryByRole('region', { name: '更新内容' })).not.toBeInTheDocument()
  expect(prompt.getByRole('button', { name: '下载并安装' })).toBeEnabled()
})

it('启动检查发现新版本时显示说明，并在有关机任务时禁用安装', async () => {
  value.preferences.checkForUpdatesOnStartup = true
  value.task = { status: 'running', task: { id: 'a', mode: 'countdown', force: false, sleepRecovery: defaultRecovery, skipWhenBusy: false, startedAt: Date.now(), targetAt: Date.now() + 60000 }, message: null }
  vi.mocked(api.updates.check).mockResolvedValueOnce({ ok: true, value: { version: '1.0.0', notes: '- **优化**更新检查' } })
  render(<App />)
  const prompt = within(await screen.findByRole('dialog', { name: '发现新版本 1.0.0' }))
  const item = within(prompt.getByRole('region', { name: '更新内容' })).getByRole('listitem')
  expect(item).toHaveTextContent('优化更新检查')
  expect(within(item).getByRole('strong')).toHaveTextContent('优化')
  expect(prompt.getByRole('button', { name: '下载并安装' })).toBeDisabled()
})

it('侧栏切换关机模式并保留倒计时输入', async () => {
  const user = userEvent.setup()
  render(<App />)
  expect(screen.getByRole('banner')).toHaveTextContent('自动关机')
  const sidebar = within(screen.getByRole('complementary', { name: '侧栏' }))
  await user.click(sidebar.getByRole('button', { name: '设置' }))
  expect(screen.getByRole('heading', { name: '本机数据' })).toBeVisible()
  expect(screen.getByRole('button', { name: '恢复关机提醒' })).toBeDisabled()
  expect(screen.getByRole('radio', { name: '每次都询问' })).toBeChecked()
  await user.click(screen.getByRole('radio', { name: '最小化到托盘' }))
  expect(api.setCloseBehavior).toHaveBeenCalledWith('tray')
  await user.click(sidebar.getByRole('button', { name: '倒计时关机' }))
  const countdown = screen.getByRole('button', { name: '倒计时关机' })
  const datetime = screen.getByRole('button', { name: '定时关机' })
  expect(countdown).toHaveAttribute('aria-pressed', 'true')
  const hours = await screen.findByRole('spinbutton', { name: '小时' })
  await user.clear(hours)
  await user.type(hours, '2')
  await user.click(datetime)
  expect(datetime).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('textbox', { name: '关机日期和时间' })).toBeVisible()
  await user.click(countdown)
  expect(screen.getByRole('spinbutton', { name: '小时' })).toHaveValue('2')
})

it('关闭询问中的直接关闭可触发二次确认并改选托盘', async () => {
  value.task = { status: 'running', task: { id: 'a', mode: 'countdown', force: false, sleepRecovery: defaultRecovery, skipWhenBusy: false, startedAt: Date.now(), targetAt: Date.now() + 60000 }, message: null }
  const user = userEvent.setup()
  render(<App />)
  await user.click(screen.getByRole('button', { name: '关闭窗口' }))
  const prompt = within(await screen.findByRole('dialog', { name: '关闭窗口' }))
  await user.click(prompt.getByRole('button', { name: '退出' }))
  const confirmation = within(await screen.findByRole('dialog', { name: '结束关机任务？' }))
  expect(confirmation.getByText(/退出“自动关机”会结束当前关机任务/)).toBeInTheDocument()
  await user.click(confirmation.getByRole('button', { name: '最小化到托盘' }))
  expect(api.closeWindow).toHaveBeenLastCalledWith('tray')
  expect(api.setCloseBehavior).not.toHaveBeenCalled()
})

it.each([['最小化到托盘', 'tray'], ['退出', 'exit']] as const)('询问时勾选不再提示会记住%s', async (label, action) => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(screen.getByRole('button', { name: '关闭窗口' }))
  const prompt = within(await screen.findByRole('dialog', { name: '关闭窗口' }))
  await user.click(prompt.getByRole('checkbox', { name: '不再提示' }))
  await user.click(prompt.getByRole('button', { name: label }))
  expect(api.setCloseBehavior).toHaveBeenCalledOnce()
  expect(api.setCloseBehavior).toHaveBeenCalledWith(action)
  expect(api.closeWindow).toHaveBeenLastCalledWith(action)
  expect(vi.mocked(api.setCloseBehavior).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.closeWindow).mock.invocationCallOrder[1])
})

it('保存关闭设置时选项保持可用，最后一次选择生效', async () => {
  let finishFirstSave!: (result: Awaited<ReturnType<ShutdownAppAPI['setCloseBehavior']>>) => void

  vi.mocked(api.setCloseBehavior).mockImplementationOnce(() => new Promise(resolve => {
    finishFirstSave = resolve
  }))

  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '设置' }))
  const tray = screen.getByRole('radio', { name: '最小化到托盘' })
  const ask = screen.getByRole('radio', { name: '每次都询问' })
  await waitFor(() => expect(tray).toBeEnabled())
  await user.click(tray)
  expect(tray).toBeEnabled()
  expect(tray).toBeChecked()
  await user.click(ask)
  expect(ask).toBeChecked()
  finishFirstSave({ ok: true, value: { ...value.preferences, closeBehavior: 'tray' } })
  await waitFor(() => expect(api.setCloseBehavior).toHaveBeenLastCalledWith('ask'))
  expect(ask).toBeChecked()
})

it('从确认弹窗定位到睡眠恢复设置且保留任务草稿', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '更多关机选项' }))
  await user.click(await screen.findByRole('checkbox', { name: '全屏时跳过关机' }))
  await user.click(screen.getByRole('button', { name: '开始关机任务' }))
  const dialog = screen.getByRole('dialog', { name: '普通关机提醒' })
  await user.click(within(dialog).getByRole('button', { name: '修改睡眠恢复设置' }))
  expect(await screen.findByRole('heading', { name: '睡眠期间错过任务时' })).toBeVisible()
  expect(api.start).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '倒计时关机' }))
  await user.click(screen.getByRole('button', { name: '更多关机选项' }))
  expect(await screen.findByRole('checkbox', { name: '全屏时跳过关机' })).toBeChecked()
  expect(screen.getByRole('spinbutton', { name: '分钟' })).toHaveValue('30')
})

it('返回修改不启动，确认时传递不再提示', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '开始关机任务' }))
  await user.click(screen.getByRole('button', { name: '返回修改' }))
  expect(api.start).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '开始关机任务' }))
  await user.click(screen.getByRole('checkbox', { name: '不再提示' }))
  await user.click(screen.getByRole('button', { name: '确认并开始' }))
  await waitFor(() => expect(api.start).toHaveBeenCalledWith({ mode: 'countdown', hours: 0, minutes: 30, seconds: 0 }, true, false, false))
})

it('已关闭提醒时直接提交，仍可恢复提醒', async () => {
  value.preferences.skipWarning = true
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '开始关机任务' }))
  expect(api.start).toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '设置' }))
  await user.click(screen.getByRole('button', { name: '恢复关机提醒' }))
  await waitFor(() => expect(api.restoreWarning).toHaveBeenCalled())
})

it('提交失败显示错误，不伪装为运行中', async () => {
  value.preferences.skipWarning = true
  api.start = vi.fn(async () => ({ ok: false as const, error: '无法保存偏好' }))
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '开始关机任务' }))
  expect(await screen.findByText('无法保存偏好')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '开始关机任务' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '设置' }))
  expect(screen.queryByText('无法保存偏好')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '倒计时关机' }))
  expect(screen.queryByText('无法保存偏好')).not.toBeInTheDocument()
})

it('切换页面关闭顶部任务警告，下一次任务警告仍会显示', async () => {
  const missed = { status: 'missed', task: null, message: '睡眠期间已错过关机。' } as const
  value.task = missed
  let publish!: (snapshot: AppSnapshot) => void
  api.onSnapshot = vi.fn(listener => {
    publish = listener
    return vi.fn()
  })
  const user = userEvent.setup()
  render(<App />)
  expect(await screen.findByText(missed.message)).toBeVisible()
  await user.click(screen.getByRole('button', { name: '倒计时关机' }))
  expect(screen.getByText(missed.message)).toBeVisible()
  await user.click(screen.getByRole('button', { name: '定时关机' }))
  expect(screen.queryByText(missed.message)).not.toBeInTheDocument()
  act(() => publish({ ...value, preferences: { ...value.preferences } }))
  await user.click(screen.getByRole('button', { name: '设置' }))
  await user.click(screen.getByRole('button', { name: '倒计时关机' }))
  expect(screen.queryByText(missed.message)).not.toBeInTheDocument()
  act(() => publish({ ...value, task: { status: 'idle', task: null, message: null } }))
  act(() => publish({ ...value, task: missed }))
  expect(await screen.findByText(missed.message)).toBeVisible()
})

it('运行中可以取消，窗口按钮通过有限接口调用', async () => {
  value.task = { status: 'running', task: { id: 'a', mode: 'countdown', force: false, sleepRecovery: defaultRecovery, skipWhenBusy: false, startedAt: Date.now(), targetAt: Date.now() + 60000 }, message: null }
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '取消关机任务' }))
  expect(api.cancel).toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '最小化' }))
  expect(api.windowAction).toHaveBeenCalledWith('minimize')
})

it('退出必须确认，组件卸载清理订阅', async () => {
  const off = vi.fn()
  api.onSnapshot = vi.fn(() => off)
  const user = userEvent.setup()
  const view = render(<App />)
  await screen.findByRole('button', { name: '开始关机任务' })
  const { act } = await import('@testing-library/react')
  act(() => exitListener())
  await user.click(screen.getByRole('button', { name: '继续运行' }))
  expect(api.confirmExit).not.toHaveBeenCalled()
  act(() => exitListener())
  await user.click(screen.getByRole('button', { name: '取消任务并退出' }))
  expect(api.confirmExit).toHaveBeenCalled()
  view.unmount()
  expect(off).toHaveBeenCalled()
})

it('定时预设按本地日期填入，过期提示在切页后清除', async () => {
  value.preferences.datetimePresets = [0, 43200, 64800, 86400].map(seconds => ({
    seconds, action: 'shutdown', force: false, skipWhenBusy: false
  }))
  value.preferences.datetimePresets[3] = { seconds: 86400, action: 'restart', force: true, skipWhenBusy: true }
  const user = userEvent.setup()
  render(<App />)
  await user.click(screen.getByRole('button', { name: '定时关机' }))
  expect(screen.getByRole('button', { name: '删除预设 今日 12:00 关机' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '明日 00:00' }))
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const expected = [
    tomorrow.getFullYear(),
    String(tomorrow.getMonth() + 1).padStart(2, '0'),
    String(tomorrow.getDate()).padStart(2, '0')
  ].join('-')
  expect(screen.getByRole('textbox', { name: '关机日期和时间' })).toHaveValue(expected + ' 00:00:00')
  expect(screen.getByRole('button', { name: '开始强制重启任务' })).toBeEnabled()
  expect(api.start).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '添加预设' }))
  expect(screen.getByRole('spinbutton', { name: '预设时' })).toHaveAttribute('aria-valuemax', '23')
  await user.click(screen.getByRole('combobox', { name: '预设日期' }))
  await user.click(screen.getByText('明日', { exact: true }))
  await waitFor(() => expect(screen.getByRole('spinbutton', { name: '预设分' })).toBeVisible())
  expect(screen.getByRole('spinbutton', { name: '预设秒' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: '倒计时关机' }))
  await user.click(screen.getByRole('button', { name: '定时关机' }))
  await user.click(screen.getByRole('button', { name: '今日 00:00' }))
  await user.click(screen.getByRole('button', { name: '开始关机任务' }))
  const expired = '请选择晚于当前时间的关机日期和时间'
  expect(screen.getByText(expired)).toBeVisible()
  expect(api.start).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '设置' }))
  expect(screen.queryByText(expired)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '定时关机' }))
  expect(screen.queryByText(expired)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '开始关机任务' }))
  expect(screen.getByText(expired)).toBeVisible()
  await user.click(screen.getByRole('button', { name: '倒计时关机' }))
  expect(screen.queryByText(expired)).not.toBeInTheDocument()
})

it('倒计时预设回填时长和电源选项，默认预设恢复普通关机', async () => {
  value.preferences.countdownPresets = [
    { seconds: 1800, action: 'shutdown', force: false, skipWhenBusy: false },
    { seconds: 420, action: 'restart', force: true, skipWhenBusy: true }
  ]
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '7 分钟' }))
  expect(screen.getByRole('button', { name: '删除预设 7 分钟 强制重启' })).toBeInTheDocument()
  expect(screen.getByRole('spinbutton', { name: '分钟' })).toHaveValue('7')
  expect(screen.getByRole('button', { name: '开始强制重启任务' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: '更多关机选项' }))
  expect(await screen.findByRole('checkbox', { name: '全屏时跳过强制重启' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: '30 分钟' }))
  expect(screen.getByRole('button', { name: '开始关机任务' })).toBeEnabled()
  expect(api.start).not.toHaveBeenCalled()
})

it('强制关机必须确认，即使普通关机提醒已关闭', async () => {
  value.preferences.skipWarning = true
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '更多关机选项' }))
  await user.click(await screen.findByRole('menuitem', { name: '强制关机' }))
  expect(api.start).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '开始强制关机任务' }))
  const dialog = await screen.findByRole('dialog', { name: '强制关机提醒' })
  expect(within(dialog).queryByRole('checkbox', { name: '不再提示' })).not.toBeInTheDocument()
  expect(api.start).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: '确认并开始' }))
  expect(api.start).toHaveBeenCalledWith({ mode: 'countdown', hours: 0, minutes: 30, seconds: 0 }, false, true, false)
})

it('恢复上次倒计时输入并可逐项归零', async () => {
  value.preferences.countdownDraft = [1, 12, 34]
  const user = userEvent.setup()
  render(<App />)
  const hours = screen.getByRole('spinbutton', { name: '小时' })
  await waitFor(() => expect(hours).toHaveValue('1'))
  await user.click(screen.getByRole('button', { name: '清空分钟' }))
  expect(hours).toHaveValue('1')
  expect(screen.getByRole('spinbutton', { name: '分钟' })).toHaveValue('0')
  expect(screen.getByRole('spinbutton', { name: '秒' })).toHaveValue('34')
})

it('定时历史复用今日和明日格式并只填入表单', async () => {
  value.preferences.datetimeHistory = [0, 172799, -1, -1, -1]
  const user = userEvent.setup()
  render(<App />)
  await user.click(screen.getByRole('button', { name: '定时关机' }))
  const history = within(await screen.findByRole('group', { name: '定时关机历史' }))
  expect(history.getByRole('button', { name: '今日 00:00' })).toBeVisible()
  expect(history.getByRole('button', { name: '删除历史 今日 00:00' })).toBeInTheDocument()
  await user.click(history.getByRole('button', { name: '明日 23:59:59' }))
  expect((screen.getByRole('textbox', { name: '关机日期和时间' }) as HTMLInputElement).value).toMatch(/ 23:59:59$/)
  expect(api.start).not.toHaveBeenCalled()
})

it('选择强制重启历史会同步主按钮与全屏避让，并继续要求确认', async () => {
  value.preferences.countdownHistory = [{ seconds: 1200, action: 'restart', force: true, skipWhenBusy: true }]
  const user = userEvent.setup()
  render(<App />)
  const entry = await screen.findByRole('button', { name: '00:20:00' })
  const remove = screen.getByRole('button', { name: '删除历史 20 分钟 强制重启' })
  await user.hover(remove)
  expect((await screen.findByText('删除历史 20 分钟 强制重启')).closest('.ant-popover')).toBeInTheDocument()
  await user.hover(entry)
  expect((await screen.findByText('强制重启')).closest('.ant-popover')).toBeInTheDocument()
  await user.click(entry)
  await user.unhover(entry)
  expect(api.start).not.toHaveBeenCalled()
  const start = screen.getByRole('button', { name: '开始强制重启任务' })
  expect(start).toBeEnabled()
  await user.click(start)
  const dialog = (await screen.findByText('强制重启提醒')).closest<HTMLElement>('[role="dialog"]')!
  await user.click(within(dialog).getByRole('button', { name: '确认并开始' }))
  expect(api.start).toHaveBeenCalledWith({ mode: 'countdown', hours: 0, minutes: 20, seconds: 0, action: 'restart' }, false, true, true)
})

it('旧版的最近一次任务结果不出现在最近使用区域', async () => {
  value.preferences.countdownHistory = [1200]
  Object.assign(value.preferences, {
    lastTaskResult: { action: 'restart', force: false, outcome: 'missed', at: Date.now() }
  })
  render(<App />)
  const history = await screen.findByRole('group', { name: '倒计时历史' })
  expect(within(history).getByRole('button', { name: '00:20:00' })).toBeVisible()
  expect(screen.queryByRole('status', { name: '最近一次' })).not.toBeInTheDocument()
})

it.each([['强制关机', '关机'], ['强制重启', '重启'], ['睡眠', '睡眠'], ['休眠', '休眠']])('选择%s后重新启动恢复为%s', async (selected, restored) => {
  const user = userEvent.setup()
  const first = render(<App />)
  await user.click(await screen.findByRole('button', { name: '更多关机选项' }))
  await user.click(await screen.findByRole('menuitem', { name: selected }))
  expect(screen.getByRole('button', { name: `开始${selected}任务` })).toBeEnabled()
  expect(api.start).not.toHaveBeenCalled()
  first.unmount()
  render(<App />)
  await waitFor(() => expect(screen.getByRole('button', { name: `开始${restored}任务` })).toBeEnabled())
})

it('强制重启必须确认，并将重启动作传给调度器', async () => {
  value.preferences.skipWarning = true
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '更多关机选项' }))
  await user.click(await screen.findByRole('menuitem', { name: '强制重启' }))
  await user.click(screen.getByRole('button', { name: '开始强制重启任务' }))
  const dialog = await screen.findByRole('dialog', { name: '强制重启提醒' })
  expect(api.start).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: '确认并开始' }))
  expect(api.start).toHaveBeenCalledWith({ mode: 'countdown', hours: 0, minutes: 30, seconds: 0, action: 'restart' }, false, true, false)
})

it('已保存的休眠不可用时改用关机，并禁用休眠选项', async () => {
  localStorage.setItem('powerAction', 'hibernate')
  value.powerCapabilities = { sleep: true, hibernate: false }
  const user = userEvent.setup()
  render(<App />)
  await waitFor(() => expect(screen.getByRole('button', { name: '开始关机任务' })).toBeEnabled())
  await user.click(screen.getByRole('button', { name: '更多关机选项' }))
  expect(await screen.findByRole('menuitem', { name: '休眠（设备不可用）' })).toHaveAttribute('aria-disabled', 'true')
})

it('电源菜单用分割线区分强制动作，并将选中图标同步到主按钮', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '更多关机选项' }))
  const menu = await screen.findByRole('menu')
  const [divider] = within(menu).getAllByRole('separator')
  const restart = within(menu).getByRole('menuitem', { name: '重启' })
  const forceRestart = within(menu).getByRole('menuitem', { name: '强制重启' })
  expect(restart.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(divider.compareDocumentPosition(forceRestart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  const menuIcon = forceRestart.querySelector('[data-icon]')
  expect(menuIcon).toHaveAttribute('data-icon', 'redo')
  await user.click(forceRestart)
  const main = screen.getByRole('button', { name: '开始强制重启任务' })
  expect(main.querySelector('[data-icon]')).toHaveAttribute('data-icon', 'redo')
})

it('保存睡眠策略和启动更新时立即显示新值，文案不进入禁用态', async () => {
  vi.mocked(api.setSleepRecovery).mockImplementationOnce(() => new Promise(() => {}))
  vi.mocked(api.updates.setCheckOnStartup).mockImplementationOnce(() => new Promise(() => {}))
  const user = userEvent.setup()
  render(<App />)
  await user.click(await screen.findByRole('button', { name: '设置' }))
  const recovery = screen.getByRole('radio', { name: '恢复后立即执行' })
  const startupUpdate = screen.getByRole('checkbox', { name: '每次启动时检查更新' })
  await user.click(recovery)
  expect(recovery).toBeEnabled()
  expect(recovery).toBeChecked()
  expect(screen.getByText('系统恢复后即执行，锁屏期间也可能关机。')).toBeVisible()
  await user.click(startupUpdate)
  expect(startupUpdate).toBeEnabled()
  expect(startupUpdate).toBeChecked()
})
