import type { ScheduleRequest } from '../shared/contracts'
import type { createScheduler } from './scheduler'
import { getTargetTime } from './scheduler'
export function isTrustedSender(event: { sender: unknown; senderFrame: unknown }, contents: { mainFrame: { url: string } }, url: string) {
  return event.sender === contents && event.senderFrame === contents.mainFrame && contents.mainFrame.url === url
}
export function createStartHandler(scheduler: ReturnType<typeof createScheduler>, update: (value: { skipWarning: boolean }) => Promise<unknown>) {
  let busy = false
  return async (request: ScheduleRequest, skip: boolean) => {
    if (busy || ['running', 'executing'].includes(scheduler.snapshot().status)) throw new Error('已有任务或正在提交，请稍候')
    if (typeof skip !== 'boolean') throw new Error('提醒偏好无效')
    getTargetTime(request)
    busy = true
    try { await update({ skipWarning: skip }); return scheduler.start(request) }
    finally { busy = false }
  }
}
