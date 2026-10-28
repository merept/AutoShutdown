// @vitest-environment jsdom
import './setup'
import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../src/renderer/src/App'
import type { AppSnapshot, ShutdownAppAPI } from '../src/shared/contracts'
let api: ShutdownAppAPI
let value: AppSnapshot
let exitListener: () => void
beforeEach(() => {
  value = { task: { status: 'idle', task: null, message: null }, preferences: { skipWarning: false, trayHintSeen: false }, window: { maximized: false } }
  api = {
    getSnapshot: vi.fn(async () => ({ ok: true as const, value })),
    start: vi.fn(async () => ({ ok: true as const, value: value.task })),
    cancel: vi.fn(async () => ({ ok: true as const, value: value.task })),
    restoreWarning: vi.fn(async () => ({ ok: true as const, value: { ...value.preferences, skipWarning: false } })),
    windowAction: vi.fn(async () => ({ ok: true as const, value: { maximized: false } })),
    confirmExit: vi.fn(async () => ({ ok: true as const, value: null })),
    onSnapshot: vi.fn(() => vi.fn()), onExitRequested: vi.fn(cb => { exitListener = cb; return vi.fn() })
  }
  window.shutdownApp = api
})
it('返回修改不启动，确认时传递不再提示', async () => {
  const user = userEvent.setup(); render(<App />)
  await user.click(await screen.findByRole('button', { name: '开始关机任务' }))
  await user.click(screen.getByRole('button', { name: '返回修改' }))
  expect(api.start).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '开始关机任务' }))
  await user.click(screen.getByRole('checkbox', { name: '不再提示' }))
  await user.click(screen.getByRole('button', { name: '确认并开始' }))
  await waitFor(() => expect(api.start).toHaveBeenCalledWith({ mode: 'countdown', hours: 0, minutes: 30, seconds: 0 }, true))
})
it('已关闭提醒时直接提交，仍可恢复提醒', async () => {
  value.preferences.skipWarning = true
  const user = userEvent.setup(); render(<App />)
  await user.click(await screen.findByRole('button', { name: '开始关机任务' }))
  expect(api.start).toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '恢复关机提醒' }))
  await waitFor(() => expect(api.restoreWarning).toHaveBeenCalled())
})
it('提交失败显示错误，不伪装为运行中', async () => {
  value.preferences.skipWarning = true
  api.start = vi.fn(async () => ({ ok: false as const, error: '无法保存偏好' }))
  const user = userEvent.setup(); render(<App />)
  await user.click(await screen.findByRole('button', { name: '开始关机任务' }))
  expect(await screen.findByText('无法保存偏好')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '开始关机任务' })).toBeInTheDocument()
})
it('运行中可以取消，窗口按钮通过有限接口调用', async () => {
  value.task = { status: 'running', task: { id: 'a', mode: 'countdown', targetAt: Date.now() + 60000 }, message: null }
  const user = userEvent.setup(); render(<App />)
  await user.click(await screen.findByRole('button', { name: '取消关机任务' }))
  expect(api.cancel).toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '最小化' }))
  expect(api.windowAction).toHaveBeenCalledWith('minimize')
})
it('退出必须确认，组件卸载清理订阅', async () => {
  const off = vi.fn(); api.onSnapshot = vi.fn(() => off)
  const user = userEvent.setup(); const view = render(<App />)
  await screen.findByRole('button', { name: '开始关机任务' })
  const { act } = await import('@testing-library/react')
  act(() => exitListener())
  await user.click(screen.getByRole('button', { name: '继续运行' }))
  expect(api.confirmExit).not.toHaveBeenCalled()
  act(() => exitListener())
  await user.click(screen.getByRole('button', { name: '取消任务并退出' }))
  expect(api.confirmExit).toHaveBeenCalled()
  view.unmount(); expect(off).toHaveBeenCalled()
})
