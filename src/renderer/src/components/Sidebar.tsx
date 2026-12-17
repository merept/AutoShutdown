import { CalendarOutlined, ClockCircleOutlined, MenuFoldOutlined, MenuUnfoldOutlined, SettingOutlined } from '@ant-design/icons'
import type { ScheduleRequest } from '../../../shared/contracts'
import HoverPopover from './HoverPopover'

const scheduleModes = [
  { value: 'countdown', label: '倒计时关机', Icon: ClockCircleOutlined },
  { value: 'datetime', label: '定时关机', Icon: CalendarOutlined }
] as const

type SidebarProps = {
  collapsed: boolean
  mode: ScheduleRequest['mode']
  settings: boolean
  busy: boolean
  taskActive: boolean
  onToggle: () => void
  onModeChange: (mode: ScheduleRequest['mode']) => void
  onSettings: () => void
}

export default function Sidebar({ collapsed, mode, settings, busy, taskActive, onToggle, onModeChange, onSettings }: SidebarProps) {
  const toggleLabel = collapsed ? '展开侧栏' : '折叠侧栏'

  return (
    <aside id="desktop-sidebar" className="app-sidebar" aria-label="侧栏">
      <div className="schedule-menu">
        <HoverPopover content={toggleLabel} placement="right">
          <button
            type="button"
            className="schedule-menu-item sidebar-toggle"
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            aria-controls="desktop-sidebar"
            aria-disabled={busy}
            onClick={onToggle}
          >
            {collapsed ? <MenuUnfoldOutlined aria-hidden="true" /> : <MenuFoldOutlined aria-hidden="true" />}
          </button>
        </HoverPopover>
        <nav className="schedule-menu" aria-label="关机模式">
          {scheduleModes.map(({ value, label, Icon }) => (
            <HoverPopover key={value} content={collapsed ? label : null} placement="right" trigger={['hover', 'focus']}>
              <button
                type="button"
                className="schedule-menu-item"
                aria-pressed={!settings && mode === value}
                disabled={busy || (taskActive && mode !== value)}
                onClick={() => onModeChange(value)}
              >
                <Icon aria-hidden="true" />
                <span className="schedule-menu-label">{label}</span>
              </button>
            </HoverPopover>
          ))}
        </nav>
      </div>
      <footer className="sidebar-footer">
        <HoverPopover content={collapsed ? '设置' : null} placement="right" trigger={['hover', 'focus']}>
          <button type="button" className="schedule-menu-item" aria-pressed={settings} onClick={onSettings}>
            <SettingOutlined aria-hidden="true" />
            <span className="schedule-menu-label">设置</span>
          </button>
        </HoverPopover>
      </footer>
    </aside>
  )
}
