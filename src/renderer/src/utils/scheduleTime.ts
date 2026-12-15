import dayjs from 'dayjs'
import type { ScheduleRequest } from '../../../shared/contracts'

export type Duration = Omit<Extract<ScheduleRequest, { mode: 'countdown' }>, 'mode' | 'action'>

export function durationInSeconds({ hours, minutes, seconds }: Duration) {
  return hours * 3600 + minutes * 60 + seconds
}

export function formatShutdownTime(value: number) {
  return dayjs(value).format('YYYY年M月D日 HH:mm:ss')
}

export function remainingTimeParts(targetAt: number, now: number) {
  const total = Math.max(0, Math.ceil((targetAt - now) / 1000))
  const totalDays = Math.floor(total / 86400)
  const time = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
  return {
    years: Math.floor(totalDays / 365),
    days: totalDays % 365,
    clock: time.map(value => String(value).padStart(2, '0')).join(':')
  }
}

export function formatRemainingTime(targetAt: number, now: number) {
  const { years, days, clock } = remainingTimeParts(targetAt, now)
  return `${years ? `${years} 年 ` : ''}${years || days ? `${days} 天 ` : ''}${clock}`
}
