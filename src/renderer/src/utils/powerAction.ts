import type { AppSnapshot, PowerAction } from '../../../shared/contracts'

export const powerLabels = { shutdown: '关机', restart: '重启', sleep: '睡眠', hibernate: '休眠' } satisfies Record<PowerAction, string>

export const powerChoices = {
  shutdown: { action: 'shutdown', force: false },
  restart: { action: 'restart', force: false },
  sleep: { action: 'sleep', force: false },
  hibernate: { action: 'hibernate', force: false },
  forceShutdown: { action: 'shutdown', force: true },
  forceRestart: { action: 'restart', force: true }
} as const

export type PowerChoice = keyof typeof powerChoices

export function powerLabel(action: PowerAction = 'shutdown', force = false) {
  return (force ? '强制' : '') + powerLabels[action]
}

export function supportsPowerAction(action: PowerAction, capabilities: AppSnapshot['powerCapabilities']) {
  if (action === 'sleep' || action === 'hibernate') {
    return capabilities?.[action] ?? true
  }
  return true
}
