import type { ScheduleRequest, WindowState } from '../../../shared/contracts'

export type RemoteConnectionStatus = 'unconfigured' | 'disconnected' | 'connected'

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
  onRemoteControl?: () => void
  remoteConnection?: RemoteConnectionStatus
  onClose: () => void
}
