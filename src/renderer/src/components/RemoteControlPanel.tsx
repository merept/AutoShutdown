import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useRef, useState } from 'react'
import { KeyOutlined, SafetyOutlined, UserOutlined } from '@ant-design/icons'
import { Alert, Avatar, Badge, Button, Card, ConfigProvider, Empty, Popconfirm, Space, Switch, Typography, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import type { AppSnapshot, AppTheme } from '../../../shared/contracts'
import TitleBar from './TitleBar'
import './remote-control.css'

type Send = (message: Record<string, unknown>) => void
type PairRequest = { id: string; browser: string }
type Controller = { id: string; label: string }

type Identity = { deviceId: string; token: string }
const colorScheme = '(prefers-color-scheme: dark)'

export default function RemoteControlPanel() {
  const [enabled, setEnabled] = useState(false)
  const [online, setOnline] = useState(false)
  const [pin, setPin] = useState('')
  const [requests, setRequests] = useState<PairRequest[]>([])
  const [controllers, setControllers] = useState<Controller[]>([])
  const [error, setError] = useState('')
  const [appTheme, setAppTheme] = useState<AppTheme>('system')
  const [systemDark, setSystemDark] = useState(() => matchMedia(colorScheme).matches)
  const send = useRef<Send | null>(null)
  const commands = useRef(new Map<string, Promise<{ ok: boolean; message?: string }>>())
  const dark = appTheme === 'dark' || (appTheme === 'system' && systemDark)

  useEffect(() => {
    let active = true
    let received = false
    const media = matchMedia(colorScheme)
    const onChange = () => setSystemDark(media.matches)
    media.addEventListener('change', onChange)
    const unsubscribe = window.shutdownApp.onSnapshot(snapshot => {
      received = true
      setAppTheme(snapshot.preferences.appTheme)
    })
    void window.shutdownApp.getSnapshot().then(result => {
      if (active && !received && result.ok) {
        setAppTheme(result.value.preferences.appTheme)
      }
    })
    return () => {
      active = false
      unsubscribe()
      media.removeEventListener('change', onChange)
    }
  }, [])

  useEffect(() => {
    if (!pin) return
    const expiration = setTimeout(() => setPin(''), 120_000)
    return () => clearTimeout(expiration)
  }, [pin])

  useEffect(() => {
    if (!enabled) return

    let stopped = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let unlisten: (() => void) | undefined
    let ready = false

    function publish(snapshot: AppSnapshot, id?: string) {
      if (!ready) return
      const { countdownPresets, countdownHistory, datetimePresets, datetimeHistory } = snapshot.preferences
      send.current?.({
        type: 'snapshot',
        id,
        snapshot: {
          task: snapshot.task,
          powerCapabilities: snapshot.powerCapabilities,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          countdownPresets, countdownHistory, datetimePresets, datetimeHistory,
        },
      })
    }

    function refresh(id?: string) {
      void invoke<AppSnapshot>('snapshot').then(snapshot => publish(snapshot, id))
        .catch(() => setError('无法读取桌面任务状态。'))
    }

    function connect(identity: Identity) {
      const connection = new WebSocket('ws://127.0.0.1:8080/device')
      socket = connection
      send.current = message => {
        if (connection.readyState === WebSocket.OPEN) {
          connection.send(JSON.stringify(message))
        }
      }
      connection.onopen = () => send.current?.({
        type: 'hello', version: 1, name: 'AutoShutdown 桌面端', ...identity,
      })
      connection.onmessage = event => {
        if (stopped || socket !== connection) return
        const message = JSON.parse(event.data)
        switch (message.type) {
          case 'ready':
            ready = true
            setOnline(true)
            setError('')
            refresh()
            send.current?.({ type: 'pair.list' })
            break
          case 'snapshot.request':
            refresh(message.id)
            break
          case 'pair.code':
            setPin(message.pin)
            break
          case 'pair.request':
            setPin('')
            setRequests(previous => [...previous, { id: message.id, browser: message.browser }])
            break
          case 'pair.controllers':
            setControllers(message.controllers)
            break
          case 'command': {
            const id = String(message.id)
            let execution = commands.current.get(id)
            if (!execution) {
              execution = invoke('remote_control_command', { expiresAt: message.expiresAt, request: message.request })
                .then(() => ({ ok: true }))
                .catch(error => ({ ok: false, message: String(error) }))
              commands.current.set(id, execution)
              if (commands.current.size > 128) {
                const oldest = commands.current.keys().next().value
                if (oldest) commands.current.delete(oldest)
              }
            }
            void execution.then(result => {
              if (!stopped && socket === connection) {
                send.current?.({ type: 'result', id, result })
                refresh()
              }
            })
            break
          }
        }
      }
      connection.onclose = () => {
        if (stopped) return
        ready = false
        setOnline(false)
        setPin('')
        setRequests([])
        retry = setTimeout(() => connect(identity), 2500)
      }
    }

    void listen<AppSnapshot>('app:snapshot-changed', ({ payload }) => publish(payload))
      .then(dispose => {
        if (stopped) {
          dispose()
        } else {
          unlisten = dispose
        }
      })
    void invoke<Identity>('remote_device_identity', {
      deviceId: crypto.randomUUID(),
      token: crypto.randomUUID() + '-' + crypto.randomUUID(),
    }).then(identity => {
      if (!stopped) connect(identity)
    }).catch(error => {
      if (!stopped) setError(String(error))
    })

    return () => {
      stopped = true
      ready = false
      send.current = null
      clearTimeout(retry)
      socket?.close()
      unlisten?.()
    }
  }, [enabled])

  function toggle(next: boolean) {
    setOnline(false)
    setPin('')
    setRequests([])
    setControllers([])
    setError('')
    setEnabled(next)
  }

  function decide(id: string, accepted: boolean) {
    send.current?.({ type: 'pair.decide', id, accepted })
    setRequests(previous => previous.filter(item => item.id !== id))
  }

  const status = online ? '已连接本机服务端' : enabled ? '正在连接本机服务端' : '远控已关闭'
  return (
    <ConfigProvider locale={zhCN} theme={{
      algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
      token: { colorPrimary: '#1677ff', borderRadius: 10, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' }
    }}>
      <div className="app-shell remote-window" data-app-theme={dark ? 'dark' : 'light'}>
        <TitleBar
          title="远程控制"
          brandIcon={<UserOutlined className="text-lg text-[#1677ff]" />}
          onClose={() => void invoke('hide_remote_window').catch(() => setError('无法关闭远程控制窗口。'))}
        />
        <main className="remote-window-content">
          <Card size="small" className="remote-connection-card">
            <div className="remote-window-row">
              <Space size={12}>
                <Avatar shape="square" size={40} icon={<SafetyOutlined />} className="remote-connection-icon" />
                <div>
                  <Typography.Text strong>本机远控</Typography.Text>
                  <div><Badge status={online ? 'success' : enabled ? 'processing' : 'default'} text={status} /></div>
                </div>
              </Space>
              <Switch aria-label="本机远控" checked={enabled} onChange={toggle} />
            </div>
          </Card>
          {error && <Alert type="error" title={error} showIcon />}
          <Card size="small" title="设备配对" extra={
            <Button size="small" type={pin ? 'default' : 'primary'} icon={<KeyOutlined />} disabled={!online}
              onClick={() => send.current?.({ type: 'pair.open' })}>
              {pin ? '重新生成 PIN' : '生成配对 PIN'}
            </Button>
          }>
            {pin ? (
              <div className="remote-pin" aria-live="polite">
                <Typography.Text type="secondary">配对 PIN · 两分钟内有效</Typography.Text>
                <Typography.Text className="remote-pin-value" copyable={{ text: pin }}>{pin}</Typography.Text>
              </div>
            ) : requests.length === 0 && (
              <Typography.Text type="secondary">
                {online ? '生成 PIN 后，在远控网页输入并确认授权。' : '开启远控并连接服务后即可配对。'}
              </Typography.Text>
            )}
            {requests.map(request => (
              <Alert key={request.id} className="remote-pair-request" type="info" showIcon
                title={`浏览器 ${request.browser} 请求控制`}
                action={<Space size={6}>
                  <Button size="small" onClick={() => decide(request.id, false)}>拒绝</Button>
                  <Button size="small" type="primary" onClick={() => decide(request.id, true)}>允许控制</Button>
                </Space>}
              />
            ))}
          </Card>
          <Card size="small" title="已授权浏览器" extra={<Typography.Text type="secondary">{controllers.length}</Typography.Text>}>
            {controllers.length ? (
              <ul className="remote-controller-list">
                {controllers.map(controller => (
                  <li key={controller.id} className="remote-window-row">
                    <Space>
                      <Avatar size="small" icon={<UserOutlined />} />
                      <Typography.Text>{`浏览器 ${controller.label}`}</Typography.Text>
                    </Space>
                    <Popconfirm title="撤销此浏览器的控制权限？" okText="撤销" cancelText="返回"
                      onConfirm={() => send.current?.({ type: 'pair.revoke', browser: controller.id })}>
                      <Button type="text" size="small" danger disabled={!online}>撤销授权</Button>
                    </Popconfirm>
                  </li>
                ))}
              </ul>
            ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已授权浏览器" />}
          </Card>
        </main>
      </div>
    </ConfigProvider>
  )
}
