import { CalendarOutlined, ClockCircleOutlined, SettingOutlined } from '@ant-design/icons'
import type { ScheduleRequest } from '../../../shared/contracts'

const scheduleModes = [
  { value: 'countdown', label: '倒计时关机', Icon: ClockCircleOutlined },
  { value: 'datetime', label: '定时关机', Icon: CalendarOutlined }
] as const

type SidebarProps = {
  mode: ScheduleRequest['mode']
  settings: boolean
  busy: boolean
  taskActive: boolean
  onModeChange: (mode: ScheduleRequest['mode']) => void
  onSettings: () => void
}

export default function Sidebar({ mode, settings, busy, taskActive, onModeChange, onSettings }: SidebarProps) {
  return (
    <aside className="app-sidebar" aria-label="侧栏">
      <nav className="schedule-menu" aria-label="关机模式">
        {scheduleModes.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            className="schedule-menu-item"
            aria-pressed={!settings && mode === value}
            disabled={busy || (taskActive && mode !== value)}
            onClick={() => onModeChange(value)}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <footer className="sidebar-footer">
        <button type="button" className="schedule-menu-item w-full" aria-pressed={settings} onClick={onSettings}>
          <SettingOutlined aria-hidden="true" />
          <span>设置</span>
        </button>
      </footer>
    </aside>
  )
}
