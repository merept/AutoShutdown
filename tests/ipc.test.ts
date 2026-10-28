import { expect, it, vi } from 'vitest'
import { isTrustedSender, createStartHandler } from '../src/main/ipc'
import { createScheduler } from '../src/main/scheduler'
const webContents = { mainFrame: { url: 'file:///app/index.html' } }
it('只信任指定窗口的主 frame 和准确页面来源', () => {
  expect(isTrustedSender({ sender: webContents, senderFrame: webContents.mainFrame }, webContents, 'file:///app/index.html')).toBe(true)
  expect(isTrustedSender({ sender: {}, senderFrame: webContents.mainFrame }, webContents, 'file:///app/index.html')).toBe(false)
  expect(isTrustedSender({ sender: webContents, senderFrame: { url: 'file:///app/index.html' } }, webContents, 'file:///app/index.html')).toBe(false)
  expect(isTrustedSender({ sender: webContents, senderFrame: webContents.mainFrame }, webContents, 'https://other.test')).toBe(false)
})
it('等待偏好写入期间的第二次创建不能叠加', async () => {
  let release!: () => void
  const scheduler = createScheduler({ shutdown: vi.fn(), onChange: vi.fn() })
  const update = () => new Promise<void>(resolve => { release = resolve })
  const start = createStartHandler(scheduler, update)
  const request = { mode: 'countdown', hours: 0, minutes: 1, seconds: 0 } as const
  const first = start(request, true)
  await expect(start(request, false)).rejects.toThrow()
  release(); await first
  expect(scheduler.snapshot().status).toBe('running')
  scheduler.dispose()
})
it('无效请求和偏好写入失败都不启动', async () => {
  const scheduler = createScheduler({ shutdown: vi.fn(), onChange: vi.fn() })
  const update = vi.fn().mockRejectedValue(new Error('write failed'))
  const start = createStartHandler(scheduler, update)
  await expect(start({ mode: 'datetime', targetAt: 0 }, true)).rejects.toThrow()
  expect(update).not.toHaveBeenCalled()
  await expect(start({ mode: 'countdown', hours: 0, minutes: 1, seconds: 0 }, true)).rejects.toThrow('write failed')
  expect(scheduler.snapshot().status).toBe('idle')
})
it('退出期间等待中的创建请求不能恢复计时器', async () => {
  let release!: () => void
  const scheduler = createScheduler({ shutdown: vi.fn(), onChange: vi.fn() })
  const start = createStartHandler(scheduler, () => new Promise<void>(resolve => { release = resolve }))
  const pending = start({ mode: 'countdown', hours: 0, minutes: 1, seconds: 0 }, true)
  scheduler.dispose(); release()
  await expect(pending).rejects.toThrow()
  expect(scheduler.snapshot().status).toBe('idle')
})
