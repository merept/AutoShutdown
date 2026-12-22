// @vitest-environment jsdom
import './setup'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import RemoteControlService from '../src/renderer/src/windows/remote-control/RemoteControlService'
import RemoteControlPanel from '../src/renderer/src/windows/remote-control/RemoteControlPanel'
import RemoteServerSetting from '../src/renderer/src/components/settings/RemoteServerSetting'

const address = 'wss://remote.example.test/device'
let savedAddress = address
let savedEnabled = false

vi.mock('@tauri-apps/api/core', async importOriginal => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  invoke: vi.fn(async (command: string, args?: { address?: string; enabled?: boolean }) => {
    if (command === 'normalize_remote_server_address') return address
    if (command === 'remote_server_address') {
      if (args?.address !== undefined && args.address !== savedAddress) {
        savedAddress = args.address
        savedEnabled = false
      }
      return savedAddress
    }
    if (command === 'remote_server_settings') return { address: savedAddress, enabled: savedEnabled }
    if (command === 'set_remote_server_enabled') {
      savedEnabled = Boolean(args?.enabled)
    }
    if (command === 'remote_device_identity') return { deviceId: 'test-device', token: 'test-token' }
    if (command === 'snapshot') return { preferences: {} }
  })
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {})
}))

it('开关状态在程序重启时恢复，关闭远控窗口时保持原连接', async () => {
  const sockets: PreviewSocket[] = []

  class PreviewSocket {
    static OPEN = 1
    readyState = PreviewSocket.OPEN
    onmessage?: (event: { data: string }) => void
    send = vi.fn()
    close = vi.fn()

    constructor() {
      sockets.push(this)
    }
  }

  vi.stubGlobal('WebSocket', PreviewSocket)
  vi.stubGlobal('shutdownApp', {
    getSnapshot: vi.fn(async () => ({ ok: false })),
    onSnapshot: vi.fn(() => () => {})
  })

  let service = render(<RemoteControlService />)
  let panel = render(<RemoteControlPanel />)
  try {
    const user = userEvent.setup()
    const toggle = screen.getByRole('switch', { name: '本机远控' })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).not.toBeChecked()
    await user.click(toggle)
    await waitFor(() => expect(sockets).toHaveLength(1))
    const [socket] = sockets
    await act(async () => socket.onmessage?.({ data: JSON.stringify({ type: 'ready' }) }))
    await screen.findByText('已连接远控服务端')

    panel.unmount()
    expect(socket.close).not.toHaveBeenCalled()
    panel = render(<RemoteControlPanel />)
    await screen.findByText('已连接远控服务端')
    expect(sockets).toHaveLength(1)
    expect(screen.getByRole('switch', { name: '本机远控' })).toBeChecked()

    service.unmount()
    panel.unmount()
    expect(savedEnabled).toBe(true)
    service = render(<RemoteControlService />)
    panel = render(<RemoteControlPanel />)
    await waitFor(() => expect(sockets).toHaveLength(2))
    expect(screen.getByRole('switch', { name: '本机远控' })).toBeChecked()
    await user.click(screen.getByRole('switch', { name: '本机远控' }))
    await waitFor(() => expect(sockets[1].close).toHaveBeenCalledOnce())

    service.unmount()
    panel.unmount()
    expect(savedEnabled).toBe(false)
    service = render(<RemoteControlService />)
    panel = render(<RemoteControlPanel />)
    await waitFor(() => expect(screen.getByRole('switch', { name: '本机远控' })).toBeEnabled())
    expect(screen.getByRole('switch', { name: '本机远控' })).not.toBeChecked()
    expect(sockets).toHaveLength(2)
  } finally {
    panel.unmount()
    service.unmount()
    savedEnabled = false
    vi.unstubAllGlobals()
  }
})

it('地址验证通过前禁用远控，保存时保留输入内容并在完成后启用开关', async () => {
  savedAddress = ''
  const probes: ProbeSocket[] = []

  class ProbeSocket {
    onmessage?: (event: { data: string }) => void
    close = vi.fn()

    constructor(readonly url: string) {
      probes.push(this)
    }
  }

  vi.stubGlobal('WebSocket', ProbeSocket)
  vi.stubGlobal('shutdownApp', {
    getSnapshot: vi.fn(async () => ({ ok: false })),
    onSnapshot: vi.fn(() => () => {})
  })

  const view = render(<>
    <RemoteControlService />
    <RemoteControlPanel />
    <RemoteServerSetting />
  </>)
  try {
    const input = screen.getByLabelText('远控服务端地址')
    const toggle = screen.getByRole('switch', { name: '本机远控' })
    await screen.findByText('请先在设置中配置远控服务端地址')
    expect(toggle).toBeDisabled()
    await waitFor(() => expect(input).toBeEnabled())
    fireEvent.change(input, { target: { value: 'https://remote.example.test' } })
    fireEvent.blur(input)
    await waitFor(() => expect(probes).toHaveLength(1))
    expect(probes[0].url).toBe(address)
    expect(input).toHaveValue('https://remote.example.test')
    expect(toggle).toBeDisabled()
    expect(savedAddress).toBe('')

    await act(async () => probes[0].onmessage?.({ data: JSON.stringify({ type: 'probe.ready', version: 1 }) }))
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(input).toHaveValue(address)
    expect(savedAddress).toBe(address)
  } finally {
    view.unmount()
    savedAddress = address
    vi.unstubAllGlobals()
  }
})
