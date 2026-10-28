import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createScheduler } from '../src/main/scheduler'

describe('任务状态机', () => {
  const shutdown = vi.fn<() => Promise<void>>()
  let s: ReturnType<typeof createScheduler>
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-28T12:00:00+08:00'))
    shutdown.mockResolvedValue(undefined)
    s = createScheduler({ shutdown, onChange: vi.fn() })
  })
  afterEach(() => { s?.dispose(); vi.useRealTimers() })
  const request = { mode: 'countdown', hours: 0, minutes: 0, seconds: 2 } as const
  it('到期仅执行一次', async () => {
    s.start(request)
    await vi.advanceTimersByTimeAsync(5000)
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(s.snapshot().status).toBe('executing')
    expect(() => s.cancel()).toThrow()
  })
  it('取消后不执行旧任务', async () => {
    s.start(request); s.cancel()
    await vi.advanceTimersByTimeAsync(4000)
    expect(shutdown).not.toHaveBeenCalled()
    expect(s.snapshot().status).toBe('idle')
  })
  it('活动任务拒绝再次创建', () => {
    s.start(request)
    expect(() => s.start(request)).toThrow()
  })
  it.each([
    { ...request, hours: -1 }, { ...request, seconds: 60 }, { ...request, minutes: 0.5 },
    { ...request, hours: Infinity }, { ...request, seconds: 0 },
    { mode: 'datetime', targetAt: Date.parse('2026-10-28T12:00:00+08:00') }, { mode: 'datetime', targetAt: NaN },
    { ...request, hours: 1e20 }
  ])('拒绝无效输入 %o', (value) => {
    expect(() => s.start(value as typeof request)).toThrow()
    expect(s.snapshot().status).toBe('idle')
  })
  it('跨天定时按完整时间判断', async () => {
    const targetAt = Date.now() + 86400000
    s.start({ mode: 'datetime', targetAt })
    expect(s.snapshot().task?.targetAt).toBe(targetAt)
    await vi.advanceTimersByTimeAsync(1000)
    expect(shutdown).not.toHaveBeenCalled()
  })
  it('睡眠错过后不补关机', async () => {
    s.start(request); s.suspend()
    await vi.advanceTimersByTimeAsync(4000)
    s.resume()
    await vi.advanceTimersByTimeAsync(2000)
    expect(shutdown).not.toHaveBeenCalled()
    expect(s.snapshot().status).toBe('missed')
  })
  it('恢复时目标未到则继续', async () => {
    s.start(request); s.suspend()
    await vi.advanceTimersByTimeAsync(1000); s.resume()
    await vi.advanceTimersByTimeAsync(1500)
    expect(shutdown).toHaveBeenCalledTimes(1)
  })
  it('向前调时触发到期', async () => {
    s.start(request); vi.setSystemTime(Date.now() + 10000)
    await vi.advanceTimersByTimeAsync(500)
    expect(shutdown).toHaveBeenCalledTimes(1)
  })
  it('向后调时延后执行', async () => {
    s.start(request); vi.setSystemTime(Date.now() - 10000)
    await vi.advanceTimersByTimeAsync(3000)
    expect(shutdown).not.toHaveBeenCalled()
  })
  it('命令失败不重试且允许新任务', async () => {
    shutdown.mockRejectedValueOnce(new Error('权限不足'))
    s.start(request); await vi.advanceTimersByTimeAsync(5000)
    expect(s.snapshot()).toMatchObject({ status: 'error', message: '权限不足' })
    expect(shutdown).toHaveBeenCalledTimes(1)
    s.start(request)
    expect(s.snapshot().status).toBe('running')
  })
  it('dispose 后不执行', async () => {
    s.start(request); s.dispose(); s.resume(); await vi.advanceTimersByTimeAsync(5000)
    expect(shutdown).not.toHaveBeenCalled()
  })
})
