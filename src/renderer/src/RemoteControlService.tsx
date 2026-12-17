import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { AppSnapshot } from '../../shared/contracts'
import { remoteControlChannel, type RemoteControlAction, type RemoteControlMessage, type RemoteControlState } from './remote-control-channel'

type Send = (message: Record<string, unknown>) => void
type Identity = { deviceId: string; token: string }

export default function RemoteControlService() {
  const [enabled, setEnabled] = useState(false)
  const [online, setOnline] = useState(false)
  const [pin, setPin] = useState('')
  const [requests, setRequests] = useState<RemoteControlState['requests']>([])
  const [controllers, setControllers] = useState<RemoteControlState['controllers']>([])
  const [error, setError] = useState('')
  const send = useRef<Send | null>(null)
  const commands = useRef(new Map<string, Promise<{ ok: boolean; message?: string }>>())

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
      const endpoint = new URL('/device', window.location.href)
      endpoint.protocol = 'ws:'
      const connection = new WebSocket(endpoint)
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

  const channel = useRef<BroadcastChannel | null>(null)
  const handleAction = useEffectEvent((message: RemoteControlAction) => {
    switch (message.type) {
      case 'get':
        channel.current?.postMessage({
          type: 'state', state: { enabled, online, pin, requests, controllers, error }
        } satisfies RemoteControlMessage)
        break
      case 'toggle':
        if (enabled !== message.enabled) {
          toggle(message.enabled)
        }
        break
      case 'pair.open':
      case 'pair.revoke':
        if (online) {
          send.current?.(message)
        }
        break
      case 'pair.decide':
        if (online && requests.some(request => request.id === message.id)) {
          decide(message.id, message.accepted)
        }
        break
    }
  })

  useEffect(() => {
    const connection = new BroadcastChannel(remoteControlChannel)
    channel.current = connection
    connection.onmessage = ({ data }: MessageEvent<RemoteControlMessage>) => {
      if (data.type !== 'state') {
        handleAction(data)
      }
    }
    return () => {
      channel.current = null
      connection.close()
    }
  }, [])

  useEffect(() => {
    channel.current?.postMessage({
      type: 'state', state: { enabled, online, pin, requests, controllers, error }
    } satisfies RemoteControlMessage)
  }, [enabled, online, pin, requests, controllers, error])

  return null
}
