import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import { CheckOutlined, CloseOutlined, EditOutlined, KeyOutlined, SafetyOutlined, UserOutlined } from '@ant-design/icons'
import { Alert, Avatar, Badge, Button, Card, ConfigProvider, Empty, Input, Popconfirm, Space, Switch, Typography, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import type { AppTheme, WindowMaterial } from '../../../../shared/contracts'
import { remoteControlChannel } from '@/windows/remote-control/remote-control-channel'
import TitleBar from '@/components/layout/TitleBar'
import RemotePairingCode from './RemotePairingCode'
import { useAcrylicOpacity } from '@/utils/acrylic'
import '@/styles/remote-control.css'
import type { RemoteControlAction, RemoteControlMessage, RemoteControlState } from '@/types/remote-control'

const colorScheme = '(prefers-color-scheme: dark)'

export default function RemoteControlPanel() {
  const [editing, setEditing] = useState<{ id: string; alias: string }>()
  const aliasEditor = useRef<HTMLSpanElement>(null)
  const [state, setState] = useState<RemoteControlState | null>(null)
  const [windowError, setWindowError] = useState('')
  const channel = useRef<BroadcastChannel | null>(null)
  const { configured, enabled, savingToggle, online, pairingSupported, pin, requests, controllers, error } = state ?? {
    configured: false, enabled: false, savingToggle: false, online: false, pairingSupported: false, pin: '', requests: [], controllers: [], error: ''
  }
  const [appTheme, setAppTheme] = useState<AppTheme>('system')
  const [material, setMaterial] = useState<WindowMaterial>('solid')
  const [opacity, setOpacity] = useState<number | null>()
  useAcrylicOpacity(opacity)
  const [systemDark, setSystemDark] = useState(() => matchMedia(colorScheme).matches)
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
      setMaterial(snapshot.preferences.windowMaterial ?? 'solid')
      setOpacity(snapshot.preferences.acrylicOpacity)
    })
    void window.shutdownApp.getSnapshot().then(result => {
      if (active && !received && result.ok) {
        setAppTheme(result.value.preferences.appTheme)
        setMaterial(result.value.preferences.windowMaterial ?? 'solid')
        setOpacity(result.value.preferences.acrylicOpacity)
      }
    })
    return () => {
      active = false
      unsubscribe()
      media.removeEventListener('change', onChange)
    }
  }, [])

  useEffect(() => {
    const connection = new BroadcastChannel(remoteControlChannel)
    channel.current = connection
    connection.onmessage = ({ data }: MessageEvent<RemoteControlMessage>) => {
      if (data.type === 'state') {
        setState(data.state)
      }
    }
    connection.postMessage({ type: 'get' } satisfies RemoteControlAction)
    return () => {
      channel.current = null
      connection.close()
    }
  }, [])

  function send(action: RemoteControlAction) {
    channel.current?.postMessage(action)
  }

  const editingBrowser = editing?.id

  useEffect(() => {
    if (!editingBrowser) return

    function cancelAlias() {
      setEditing(undefined)
    }

    function cancelOutside(event: PointerEvent) {
      const target = event.target
      if (target instanceof Element && target.closest('.input-context-menu')) return
      if (target instanceof Node && !aliasEditor.current?.contains(target)) {
        cancelAlias()
      }
    }

    document.addEventListener('pointerdown', cancelOutside, true)
    window.addEventListener('blur', cancelAlias)
    return () => {
      document.removeEventListener('pointerdown', cancelOutside, true)
      window.removeEventListener('blur', cancelAlias)
    }
  }, [editingBrowser])

  function saveAlias() {
    if (!editing || !online) return
    send({ type: 'pair.rename', browser: editing.id, alias: editing.alias.trim() })
    setEditing(undefined)
  }

  const status = !state ? '正在读取远控设置' : !configured ? '请先在设置中配置远控服务端地址'
    : online ? '已连接远控服务端' : enabled ? '正在连接远控服务端' : '远控已关闭'
  return (
    <ConfigProvider locale={zhCN} theme={{
      algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
      token: { colorPrimary: '#1677ff', borderRadius: 10, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif' }
    }}>
      <div
        className="app-shell remote-window"
        data-app-theme={dark ? 'dark' : 'light'}
        data-window-material={material}
        data-popup-material={material}
      >
        <TitleBar
          title="远程控制"
          onClose={() => void invoke('close_remote_window').catch(() => setWindowError('无法关闭远程控制窗口。'))}
        />
        <main className="remote-window-content">
          <Card size="small" className="remote-connection-card">
            <div className="remote-window-row">
              <Space size={12}>
                <Avatar
                  shape="square"
                  size={40}
                  icon={<SafetyOutlined />}
                  className="remote-connection-icon"
                />
                <div>
                  <Typography.Text strong>本机远控</Typography.Text>
                  <div><Badge status={online ? 'success' : enabled ? 'processing' : 'default'} text={status} /></div>
                </div>
              </Space>
              <Switch
                aria-label="本机远控"
                checked={enabled}
                disabled={!configured}
                loading={savingToggle}
                onChange={next => send({ type: 'toggle', enabled: next })}
              />
            </div>
          </Card>
          {(windowError || error) && <Alert type="error" title={windowError || error} showIcon />}
          <Card size="small" title="设备配对" extra={
            <Button
              size="small"
              type={pin ? 'default' : 'primary'}
              icon={<KeyOutlined />}
              disabled={!online || !pairingSupported}
              onClick={() => send({ type: 'pair.open' })}
            >
              {pin ? '重新生成 PIN' : '生成配对 PIN'}
            </Button>
          }>
            {online && !pairingSupported ? (
              <Alert type="warning" showIcon title="设备配对需要支持配对会话的服务端版本，请更新远控服务端。" />
            ) : pin ? (
              <RemotePairingCode key={pin} pin={pin} onError={setWindowError} />
            ) : requests.length === 0 && (
              <Typography.Text type="secondary">
                {online ? '生成 PIN 后，在远控网页输入并在此确认授权。' : '开启远控并连接服务后即可配对。'}
              </Typography.Text>
            )}
            {requests.map(request => (
              <Alert
                key={request.id}
                className="remote-pair-request"
                type="info"
                showIcon
                title={`浏览器 ${request.browser} 请求控制`}
                action={<Space size={6}>
                  <Button size="small" onClick={() => send({ type: 'pair.decide', id: request.id, accepted: false })}>拒绝</Button>
                  <Button size="small" type="primary" onClick={() => send({ type: 'pair.decide', id: request.id, accepted: true })}>允许控制</Button>
                </Space>}
              />
            ))}
          </Card>
          <Card size="small" title="已授权浏览器">
            {controllers.length ? (
              <ul className="remote-controller-list">
                {controllers.map(controller => (
                  <li key={controller.id} className="remote-window-row">
                    <div className="remote-browser-name">
                      <Avatar size="small" icon={<UserOutlined />} />
                      {editing?.id === controller.id ? (
                        <span className="remote-browser-alias-editor" ref={aliasEditor}>
                          <Input size="small" autoFocus maxLength={40} aria-label="浏览器别名" value={editing.alias}
                            placeholder={`浏览器 ${controller.label}`} onPressEnter={saveAlias}
                            onKeyDown={event => {
                              if (event.key === 'Escape') setEditing(undefined)
                            }}
                            onChange={event => setEditing({ id: controller.id, alias: event.target.value })} />
                          <Button size="small" type="text" danger icon={<CloseOutlined />} aria-label="取消修改浏览器别名" onClick={() => setEditing(undefined)} />
                          <Button size="small" variant="text" color="green" icon={<CheckOutlined />} aria-label="保存浏览器别名" disabled={!online} onClick={saveAlias} />
                        </span>
                      ) : (
                        <>
                          <Typography.Text ellipsis title={controller.alias || `浏览器 ${controller.label}`}>
                            {controller.alias || `浏览器 ${controller.label}`}
                          </Typography.Text>
                          <Button size="small" type="text" disabled={!online} icon={<EditOutlined />} aria-label="编辑浏览器别名"
                            onClick={() => setEditing({ id: controller.id, alias: controller.alias ?? '' })} />
                        </>
                      )}
                    </div>
                    <Popconfirm
                      placement="topRight"
                      arrow={false}
                      title="撤销此浏览器的控制权限？"
                      description="已接收的任务仍会在本机继续执行。"
                      okText="撤销"
                      cancelText="返回"
                      onConfirm={() => send({ type: 'pair.revoke', browser: controller.id })}
                    >
                      <Button
                        type="text"
                        size="small"
                        danger
                        disabled={!online}
                      >撤销授权</Button>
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
