// @vitest-environment jsdom
import './setup'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import RemoteControlService from '../src/renderer/src/windows/remote-control/RemoteControlService'
import RemoteControlPanel from '../src/renderer/src/windows/remote-control/RemoteControlPanel'

vi.mock('@tauri-apps/api/core', async importOriginal => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  invoke: vi.fn(async (command: string) => {
    if (command === 'remote_device_identity') return { deviceId: 'test-device', token: 'test-token' }
    if (command === 'snapshot') return { preferences: {} }
  })
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {})
}))

it('关闭并重开远控设置窗口时保持原连接，关闭远控开关才断开', async () => {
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

  const service = render(<RemoteControlService />)
  let panel = render(<RemoteControlPanel />)
  try {
    const user = userEvent.setup()
    const toggle = screen.getByRole('switch', { name: '本机远控' })
    await waitFor(() => expect(toggle).toBeEnabled())
    await user.click(toggle)
    await waitFor(() => expect(sockets).toHaveLength(1))
    const [socket] = sockets
    await act(async () => socket.onmessage?.({ data: JSON.stringify({ type: 'ready' }) }))
    await screen.findByText('已连接本机服务端')

    panel.unmount()
    expect(socket.close).not.toHaveBeenCalled()
    panel = render(<RemoteControlPanel />)
    await screen.findByText('已连接本机服务端')
    expect(sockets).toHaveLength(1)
    expect(screen.getByRole('switch', { name: '本机远控' })).toBeChecked()
    await user.click(screen.getByRole('switch', { name: '本机远控' }))
    await waitFor(() => expect(socket.close).toHaveBeenCalledOnce())
  } finally {
    panel.unmount()
    service.unmount()
    vi.unstubAllGlobals()
  }
})
