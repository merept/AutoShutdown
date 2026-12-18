import { powerLabel } from '@/utils/powerAction'
import { useEffect, useState } from 'react'
import { EllipsisOutlined } from '@ant-design/icons'
import { Alert, Button, ConfigProvider, Dropdown, Space, theme } from 'antd'
import { invoke } from '@tauri-apps/api/core'
import type { AppSnapshot } from '../../../../shared/contracts'
import TitleBar from '@/components/layout/TitleBar'
import TaskCountdownCard from '@/components/schedule/TaskCountdownCard'
import { acrylicStyle } from '@/utils/acrylic'

export default function ReminderWindow() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const task = snapshot?.task.status === 'running' ? snapshot.task.task : null
  const appTheme = snapshot?.preferences.appTheme ?? 'system'
  const material = snapshot?.preferences.windowMaterial ?? 'solid'
  const dark = appTheme === 'dark' || (appTheme === 'system' && systemDark)

  useEffect(() => {
    let active = true
    const unsubscribe = window.shutdownApp.onSnapshot(value => {
      setSnapshot(value)
      setNow(Date.now())
      setError('')
    })

    void window.shutdownApp.getSnapshot().then(result => {
      if (active && result.ok) {
        setSnapshot(current => current ?? result.value)
      }
    })

    const media = matchMedia('(prefers-color-scheme: dark)')
    const syncTheme = () => setSystemDark(media.matches)
    media.addEventListener('change', syncTheme)
    const timer = setInterval(() => setNow(Date.now()), 200)
    return () => {
      active = false
      unsubscribe()
      clearInterval(timer)
      media.removeEventListener('change', syncTheme)
    }
  }, [])

  async function act(minutes?: number) {
    if (!task || busy) return
    setBusy(true)
    setError('')
    try {
      await invoke('reminder_action', { id: task.id, targetAt: task.targetAt, minutes })
    } catch (failure) {
      setError(typeof failure === 'string' ? failure : '操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const shutdown = powerLabel(task?.action, task?.force)
  const disabled = !task || now >= task.targetAt || busy
  return (
    <ConfigProvider theme={{ algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm }}>
      <div
        className="app-shell reminder-shell flex flex-col"
        data-app-theme={dark ? 'dark' : 'light'}
        data-window-material={material}
        data-popup-material={material}
        style={acrylicStyle(snapshot?.preferences.acrylicOpacity)}
      >
        <TitleBar title={`即将${shutdown}`} onClose={() => void invoke('dismiss_reminder').catch(() => {
          setError('无法关闭提醒窗口，请重试')
        })} />
        <main className="reminder-content">
          <div className="reminder-body">
            <TaskCountdownCard
              actionLabel={shutdown}
              now={now}
              startedAt={task?.startedAt}
              targetAt={task?.targetAt}
            >
              <Alert
                className="running-task-warning"
                type="warning"
                showIcon
                title={`${task?.force ? '请立即保存工作' : '请保存工作'}。关闭此窗口后，${shutdown}任务会继续。`}
              />
            </TaskCountdownCard>
            {error && <Alert type="error" showIcon title={error} />}
          </div>
          <Space wrap className="reminder-actions">
            <Button danger disabled={disabled} onClick={() => void act()}>取消任务</Button>
            <Space.Compact>
              <Button type="primary" disabled={disabled} onClick={() => void act(5)}>延后 5 分钟</Button>
              <Dropdown
                disabled={disabled}
                placement="bottomRight"
                trigger={['click']}
                menu={{
                  items: [5, 10, 30].map(minutes => ({ key: String(minutes), label: `延后 ${minutes} 分钟` })),
                  onClick: ({ key }) => void act(Number(key))
                }}
              >
                <Button
                  type="primary"
                  disabled={disabled}
                  aria-label="更多延后选项"
                  icon={<EllipsisOutlined />}
                />
              </Dropdown>
            </Space.Compact>
          </Space>
        </main>
      </div>
    </ConfigProvider>
  )
}
