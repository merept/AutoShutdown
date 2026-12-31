import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import type { AppSnapshot } from '../../../../shared/contracts'
import type { RemoteConnectionStatus } from '@/types/layout'
import { remoteControlChannel } from '@/windows/remote-control/remote-control-channel'
import type { RemoteControlAction, RemoteControlMessage, RemoteControlState, Send, Identity, RemoteCommandResult } from '@/types/remote-control'
import { checkRemoteConnection } from './remote-server-probe'
import { createCliPairing, finishCliRequest, type CliRequestEvent } from './remote-cli-pairing'

function logRemoteEvent(event: string) {
  void invoke('log_remote_event', { event }).catch(() => {})
}

export default function RemoteControlService({ children }: {
  children?: (status: RemoteConnectionStatus) => ReactNode
}) {
  const [address, setAddress] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [savingToggle, setSavingToggle] = useState(false)
  const pendingToggle = useRef<symbol | null>(null)
  const [online, setOnline] = useState(false)
  const [pin, setPin] = useState('')
  const [requests, setRequests] = useState<RemoteControlState['requests']>([])
  const [controllers, setControllers] = useState<RemoteControlState['controllers']>([])
  const [error, setError] = useState('')
  const send = useRef<Send | null>(null)
  const commands = useRef(new Map<string, Promise<RemoteCommandResult>>())
  const [cliPairing] = useState(createCliPairing)
  const configured = Boolean(address)
  const connected = configured && enabled && online

  useEffect(() => {
    void invoke('set_remote_tray_connected', { connected }).catch(() => {})
  }, [connected])

  useEffect(() => {
    if (!pin) return
    const expiration = setTimeout(() => setPin(''), 120_000)
    return () => clearTimeout(expiration)
  }, [pin])

  useEffect(() => {
    if (!enabled || !address) return

    let stopped = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let unlisten: (() => void) | undefined
    let ready = false
    let reportedDisconnect = false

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
      const connection = new WebSocket(address)
      socket = connection
      send.current = message => {
        if (connection.readyState === WebSocket.OPEN) {
          connection.send(JSON.stringify(message))
        }
      }
      connection.onopen = () => send.current?.({
        type: 'hello', version: 1, ...identity,
      })
      connection.onmessage = event => {
        if (stopped || socket !== connection) return
        let message
        try {
          message = JSON.parse(event.data)
        } catch {
          connection.close()
          return
        }
        if (!message || (!ready && message.type !== 'ready')) return
        switch (message.type) {
          case 'ready':
            ready = true
            reportedDisconnect = false
            logRemoteEvent('connected')
            setOnline(true)
            setError('')
            refresh()
            send.current?.({ type: 'pair.list' })
            cliPairing.connect(address, message.pairCli === true, payload => send.current?.(payload))
            break
          case 'snapshot.request':
            refresh(message.id)
            break
          case 'pair.code':
            logRemoteEvent('pair_code_opened')
            setPin(message.pin)
            break
          case 'pair.pin-cleared':
            setPin('')
            break
          case 'pair.request':
            logRemoteEvent('pair_requested')
            setPin('')
            setRequests(previous => [...previous, { id: message.id, browser: message.browser }])
            break
          case 'pair.resolved':
            setRequests(previous => previous.filter(item => item.id !== message.id))
            break
          case 'pair.result':
            cliPairing.finish(message.requestId, {
              ok: message.ok === true,
              code: message.code ?? 'REMOTE_PAIRING',
              message: message.message ?? '',
              data: message.data
            })
            break
          case 'pair.controllers':
            setControllers(message.controllers)
            break
          case 'command': {
            const id = String(message.id)
            let execution = commands.current.get(id)
            if (!execution) {
              execution = invoke('remote_control_command', { address, expiresAt: message.expiresAt, request: message.request })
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
        if (!reportedDisconnect) {
          logRemoteEvent('disconnected')
          reportedDisconnect = true
        }
        ready = false
        cliPairing.disconnect()
        setOnline(false)
        setPin('')
        setRequests([])
        setControllers([])
        setError('远控服务连接已断开，正在重试。')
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
      address,
      deviceId: crypto.randomUUID(),
      token: crypto.randomUUID() + '-' + crypto.randomUUID(),
    }).then(identity => {
      if (!stopped) connect(identity)
    }).catch(error => {
      if (!stopped) {
        logRemoteEvent('identity_failed')
        setError(String(error))
      }
    })

    return () => {
      stopped = true
      ready = false
      cliPairing.disconnect()
      send.current = null
      clearTimeout(retry)
      socket?.close()
      unlisten?.()
    }
  }, [address, enabled, cliPairing])

  function toggle(next: boolean) {
    setOnline(false)
    setPin('')
    setRequests([])
    setControllers([])
    setError('')
    setEnabled(next)
  }

  async function saveToggle(next: boolean) {
    const request = Symbol()
    pendingToggle.current = request
    setSavingToggle(true)
    try {
      await invoke('set_remote_server_enabled', { address, enabled: next })
      if (pendingToggle.current === request) {
        toggle(next)
      }
    } catch (error) {
      if (pendingToggle.current === request) {
        setError(String(error))
      }
    } finally {
      if (pendingToggle.current === request) {
        pendingToggle.current = null
        setSavingToggle(false)
      }
    }
  }

  function decide(id: string, accepted: boolean) {
    send.current?.({ type: 'pair.decide', id, accepted })
    logRemoteEvent(accepted ? 'pair_approved' : 'pair_denied')
    setRequests(previous => previous.filter(item => item.id !== id))
  }

  const channel = useRef<BroadcastChannel | null>(null)
  const applyCliSettings = useEffectEvent((settings: { address: string; enabled: boolean }) => {
    if (address === settings.address && enabled === settings.enabled && !pendingToggle.current) return
    pendingToggle.current = null
    setSavingToggle(false)
    commands.current.clear()
    setAddress(settings.address)
    toggle(settings.enabled)
  })
  const handleAction = useEffectEvent((message: RemoteControlAction) => {
    switch (message.type) {
      case 'get':
        channel.current?.postMessage({
          type: 'state', state: { configured, enabled, savingToggle, online, pin, requests, controllers, error }
        } satisfies RemoteControlMessage)
        break
      case 'toggle':
        if (configured && enabled !== message.enabled && !pendingToggle.current) {
          void saveToggle(message.enabled)
        }
        break
      case 'server.changed':
        if (address !== message.address) {
          pendingToggle.current = null
          setSavingToggle(false)
          toggle(false)
          commands.current.clear()
          setAddress(message.address)
        }
        break
      case 'pair.open':
      case 'pair.rename':
      case 'pair.revoke':
        if (online) {
          send.current?.(message)
          if (message.type === 'pair.revoke') {
            logRemoteEvent('revoke_requested')
          }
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
    let active = true
    let addressChanged = false
    const settingsEvents = listen<{ address: string; enabled: boolean }>('remote-cli-settings', ({ payload }) => {
      if (!active) return
      addressChanged = true
      applyCliSettings(payload)
    }).catch(() => undefined)
    const cliEvents = listen<CliRequestEvent>('remote-cli-request', async ({ payload }) => {
      if (!active) return
      const { id, request, timeoutMs } = payload
      if (request.type === 'pairing') {
        cliPairing.enqueue(id, request, timeoutMs)
        return
      }
      try {
        await checkRemoteConnection(request.address, Math.min(3500, Math.max(0, timeoutMs - 150)))
        await finishCliRequest(id, { ok: true, code: 'REMOTE_PROBE_OK', message: '' })
      } catch (failure) {
        await finishCliRequest(id, {
          ok: false, code: 'REMOTE_PROBE_FAILED', message: failure instanceof Error ? failure.message : String(failure)
        })
      }
    }).catch(() => undefined)
    void cliEvents.then(unlisten => {
      if (active && unlisten) {
        return invoke('remote_cli_ready').catch(() => {})
      }
    })
    channel.current = connection
    connection.onmessage = ({ data }: MessageEvent<RemoteControlMessage>) => {
      if (data.type !== 'state') {
        if (data.type === 'server.changed') {
          addressChanged = true
        }
        handleAction(data)
      }
    }
    void invoke<{ address: string; enabled: boolean }>('remote_server_settings').then(settings => {
      if (active && !addressChanged) {
        setAddress(settings.address)
        setEnabled(Boolean(settings.address) && settings.enabled)
      }
    }).catch(error => {
      if (active && !addressChanged) setError(String(error))
    })
    return () => {
      active = false
      pendingToggle.current = null
      channel.current = null
      connection.close()
      void settingsEvents.then(unlisten => unlisten?.())
      void cliEvents.then(unlisten => unlisten?.())
    }
  }, [cliPairing])

  useEffect(() => {
    channel.current?.postMessage({
      type: 'state', state: { configured, enabled, savingToggle, online, pin, requests, controllers, error }
    } satisfies RemoteControlMessage)
  }, [configured, enabled, savingToggle, online, pin, requests, controllers, error])

  const status = configured ? (connected ? 'connected' : 'disconnected') : 'unconfigured'
  return children?.(status) ?? null
}
