import { Input } from 'antd'
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { remoteControlChannel } from '@/windows/remote-control/remote-control-channel'
import type { RemoteControlMessage } from '@/types/remote-control'

const deploymentGuide = 'https://github.com/merept/AutoShutdown/blob/master/README.md#自部署远程控制'

function checkConnection(address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address)

    function finish(error?: string) {
      clearTimeout(timeout)
      socket.onopen = null
      socket.onmessage = null
      socket.onerror = null
      socket.onclose = null
      socket.close()
      if (error) {
        reject(new Error(error))
      } else {
        resolve()
      }
    }

    const unavailable = '无法连接远控服务，请检查地址、证书和反向代理设置。'
    const timeout = setTimeout(() => finish('远控服务连接超时，请检查地址和网络。'), 5000)
    socket.onopen = () => socket.send(JSON.stringify({ type: 'probe', version: 1 }))
    socket.onerror = () => finish(unavailable)
    socket.onclose = () => finish(unavailable)

    socket.onmessage = event => {
      try {
        const response = JSON.parse(event.data)
        finish(response?.type === 'probe.ready' && response.version === 1 ? undefined : '此地址未提供兼容的远控服务。')
      } catch {
        finish('此地址未提供兼容的远控服务。')
      }
    }
  })
}

export default function RemoteServerSetting() {
  const [saved, setSaved] = useState<string>()
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean; visible: boolean }>({
    text: '', visible: false
  })

  useEffect(() => {
    let active = true
    void invoke<string>('remote_server_address').then(address => {
      if (active) {
        setSaved(address)
        setDraft(address)
      }
    }).catch(error => {
      if (active) setFeedback({ text: String(error), error: true, visible: true })
    })
    return () => {
      active = false
    }
  }, [])

  async function save() {
    if (saved === undefined || saving || draft === saved) return
    setSaving(true)
    setFeedback({ text: '正在验证并保存…', visible: true })
    try {
      const address = await invoke<string>('normalize_remote_server_address', { address: draft })
      if (address) {
        await checkConnection(address)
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
        部署远控后填写服务端地址，留空时可关闭远控。{' '}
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
          placeholder="https://remote.example.com"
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
