import { Input } from 'antd'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useEffectEvent, useState } from 'react'
import { remoteControlChannel } from '@/windows/remote-control/remote-control-channel'
import type { RemoteControlMessage } from '@/types/remote-control'
import { checkRemoteConnection } from '@/windows/remote-control/remote-server-probe'

const deploymentGuide = 'https://github.com/merept/AutoShutdown/blob/master/README.md#自部署远程控制'

export default function RemoteServerSetting() {
  const [saved, setSaved] = useState<string>()
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean; visible: boolean }>({
    text: '', visible: false
  })
  const applyCliAddress = useEffectEvent((address: string) => {
    setDraft(current => saved === undefined || current === saved ? address : current)
    setSaved(address)
  })

  useEffect(() => {
    let active = true
    let changed = false
    const subscription = listen<{ address: string }>('remote-cli-settings', ({ payload }) => {
      if (!active) return
      changed = true
      applyCliAddress(payload.address)
    }).catch(() => undefined)
    void invoke<string>('remote_server_address').then(address => {
      if (active && !changed) {
        setSaved(address)
        setDraft(address)
      }
    }).catch(error => {
      if (active) setFeedback({ text: String(error), error: true, visible: true })
    })
    return () => {
      active = false
      void subscription.then(unlisten => unlisten?.())
    }
  }, [])

  async function save() {
    if (saved === undefined || saving || draft === saved) return
    setSaving(true)
    setFeedback({ text: '正在验证并保存…', visible: true })
    try {
      const address = await invoke<string>('normalize_remote_server_address', { address: draft })
      if (address) {
        await checkRemoteConnection(address)
      }
      const value = await invoke<string>('remote_server_address', { address })
      setDraft(value)
      setSaved(value)
      setFeedback({ text: value ? '已保存，可在远程控制窗口开启远控。' : '已清除服务端地址。', visible: true })
      const channel = new BroadcastChannel(remoteControlChannel)
      channel.postMessage({ type: 'server.changed', address: value } satisfies RemoteControlMessage)
      channel.close()
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : String(error), error: true, visible: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="settings-row" aria-labelledby="remote-settings-heading">
      <h2 id="remote-settings-heading">远程控制</h2>
      <p>
        可填写域名或域名加端口，省略协议时默认使用 WSS。留空可关闭远控。{' '}
        <a className="remote-settings-guide" href={deploymentGuide} onClick={event => {
          event.preventDefault()
          void invoke('open_remote_deployment_guide').catch(() => {
            setFeedback({ text: '无法打开部署指南。', error: true, visible: true })
          })
        }}>查看部署指南</a>
      </p>
      <div className="settings-options">
        <Input
          aria-label="远控服务端地址"
          placeholder="remote.example.com 或 remote.example.com:8443"
          value={draft}
          disabled={saved === undefined}
          readOnly={saving}
          status={feedback.visible && feedback.error ? 'error' : undefined}
          aria-describedby={feedback.visible ? 'remote-server-status' : undefined}
          onChange={event => {
            setDraft(event.target.value)
            setFeedback(previous => previous.visible ? { ...previous, visible: false } : previous)
          }}
          onBlur={() => void save()}
        />
        <div className="remote-settings-feedback" data-visible={feedback.visible}>
          <div className="remote-settings-feedback-content" aria-hidden={!feedback.visible}>
            <p id="remote-server-status" role="status">{feedback.text}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
