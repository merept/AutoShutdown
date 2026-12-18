import type { Dayjs } from 'dayjs'
import type { ReactNode } from 'react'
import type { AppSnapshot, CountdownEdit, HistoryEntry, PowerAction, Result, SavedSchedule, ScheduleRequest } from '../../../shared/contracts'
import type { PowerChoice } from '@/types/power-action'

export type RemainingTimeProps = {
  targetAt: number
  now: number
}

export type RemovableDurationButtonProps = {
  children: ReactNode
  details?: ReactNode
  removeLabel: string
  disabled: boolean
  onSelect: () => void
  onRemove: () => void
}

export type SchedulePanelProps = {
  mode: ScheduleRequest['mode']
  duration: Duration
  history?: HistoryEntry[]
  presets?: SavedSchedule[]
  onCountdownEdit: (edit: CountdownEdit) => Promise<Result<unknown>>
  onDurationSelect: (value: Duration) => void
  onScheduleOptionsSelect: (task: SavedSchedule) => boolean
  date: Dayjs | null
  now: number
  taskActive: boolean
  executing: boolean
  startedAt?: number
  targetAt?: number
  busy: boolean
  ready: boolean
  onDurationChange: (key: keyof Duration, value: number) => void
  onDateChange: (value: Dayjs | null) => void
  choice: PowerChoice
  onChoiceChange: (choice: PowerChoice) => void
  capabilities: AppSnapshot['powerCapabilities']
  taskAction?: PowerAction
  force: boolean
  recoverySummary: string
  skipWhenBusy: boolean
  onSkipWhenBusyChange: (enabled: boolean) => void
  onStart: () => void
  onCancel: () => void
}

export type SchedulePresetsProps = {
  mode: ScheduleRequest['mode']
  presets?: SavedSchedule[]
  history?: HistoryEntry[]
  ready: boolean
  onEdit: (edit: CountdownEdit) => Promise<Result<unknown>>
  onSelect: (seconds: number) => void
  onScheduleOptionsSelect: (task: SavedSchedule) => boolean
  capabilities: AppSnapshot['powerCapabilities']
}

export type TaskCountdownCardProps = {
  actionLabel: string
  now: number
  startedAt?: number
  targetAt?: number
  executing?: boolean
  header?: ReactNode
  children: ReactNode
}

export type Duration = Omit<Extract<ScheduleRequest, { mode: 'countdown' }>, 'mode' | 'action'>
