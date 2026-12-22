import type { ScheduleRequest } from '../../../shared/contracts'

export type PendingSchedule = {
  request: ScheduleRequest
  force: boolean
  skipWhenBusy: boolean
}

export type StablePreference = 'sleepRecovery' | 'checkForUpdatesOnStartup' | 'sidebarMode' | 'appTheme' | 'windowMaterial' | 'acrylicOpacity' | 'autoStart' | 'autoStartSilent'
