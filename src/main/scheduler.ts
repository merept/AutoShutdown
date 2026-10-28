import { randomUUID } from 'node:crypto'
import type { ScheduleRequest, TaskSnapshot } from '../shared/contracts'

export function getTargetTime(request: ScheduleRequest, now = Date.now()): number {
  if (!request || typeof request !== 'object') throw new Error('关机时间无效')
  let targetAt: number
  if (request.mode === 'countdown') {
    const { hours, minutes, seconds } = request
    if (![hours, minutes, seconds].every(v => Number.isSafeInteger(v) && v >= 0)
      || minutes > 59 || seconds > 59) throw new Error('请输入有效的时、分、秒')
    targetAt = now + (hours * 3600 + minutes * 60 + seconds) * 1000
  } else if (request.mode === 'datetime') targetAt = request.targetAt
  else throw new Error('未知关机模式')
  if (!Number.isSafeInteger(targetAt) || !Number.isFinite(new Date(targetAt).getTime()) || targetAt <= now)
    throw new Error('关机时间必须晚于当前时间')
  return targetAt
}

export function createScheduler(options: { shutdown: () => Promise<void>; onChange: (s: TaskSnapshot) => void }) {
  let state: TaskSnapshot = { status: 'idle', task: null, message: null }
  let timer: ReturnType<typeof setInterval> | undefined
  let suspended = false
  let disposed = false
  const snapshot = (): TaskSnapshot => structuredClone(state)
  const publish = () => { options.onChange(snapshot()); return snapshot() }
  const clearTimer = () => { clearInterval(timer); timer = undefined }
  const tick = () => {
    if (suspended || state.status !== 'running' || !state.task || Date.now() < state.task.targetAt) return
    const id = state.task.id
    clearTimer(); state = { ...state, status: 'executing' }; publish()
    void options.shutdown().catch(error => {
      if (state.task?.id !== id) return
      state = { status: 'error', task: null, message: error instanceof Error ? error.message : '关机失败，请重试' }
      publish()
    })
  }
  return {
    start(request: ScheduleRequest): TaskSnapshot {
      if (disposed) throw new Error('软件正在退出，任务未启动')
      if (state.status === 'running' || state.status === 'executing') throw new Error('已有任务，请先取消')
      const targetAt = getTargetTime(request)
      state = { status: 'running', task: { id: randomUUID(), mode: request.mode, targetAt }, message: null }
      clearTimer(); if (!suspended) timer = setInterval(tick, 250)
      return publish()
    },
    cancel(): TaskSnapshot {
      if (state.status === 'executing') throw new Error('已提交关机请求，无法再取消')
      clearTimer(); state = { status: 'idle', task: null, message: null }
      return publish()
    },
    snapshot,
    suspend() { suspended = true; clearTimer() },
    resume() {
      if (disposed) return
      suspended = false
      if (state.status !== 'running' || !state.task) return
      if (Date.now() >= state.task.targetAt) {
        clearTimer(); state = { status: 'missed', task: null, message: '电脑睡眠期间已错过关机时间，任务已取消。' }; publish()
      } else { clearTimer(); timer = setInterval(tick, 250) }
    },
    dispose() { clearTimer(); suspended = true; disposed = true }
  }
}
