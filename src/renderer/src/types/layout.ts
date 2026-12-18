import type { ReactNode } from 'react'
import type { ScheduleRequest, WindowState } from '../../../shared/contracts'

export type SidebarProps = {
  collapsed: boolean
  mode: ScheduleRequest['mode']
  settings: boolean
  busy: boolean
  taskActive: boolean
  onToggle: () => void
  onModeChange: (mode: ScheduleRequest['mode']) => void
  onSettings: () => void
}

export type TitleBarProps = {
  state?: WindowState
  onError?: (message: string) => void
  title?: string
  brandIcon?: ReactNode
  onRemoteControl?: () => void
  onClose: () => void
}
