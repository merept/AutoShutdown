// @vitest-environment jsdom
import './setup'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import RemoteControlService from '../src/renderer/src/windows/remote-control/RemoteControlService'
import RemoteControlPanel from '../src/renderer/src/windows/remote-control/RemoteControlPanel'
import RemoteServerSetting from '../src/renderer/src/components/settings/RemoteServerSetting'
import TitleBar from '../src/renderer/src/components/layout/TitleBar'
import { openInputContextMenu } from '../src/renderer/src/utils/input-context-menu'
import { remoteControlChannel } from '../src/renderer/src/windows/remote-control/remote-control-channel'
import type { RemoteControlMessage } from '../src/renderer/src/types/remote-control'
import { createCliPairing } from '../src/renderer/src/windows/remote-control/remote-cli-pairing'

const address = 'wss://remote.example.test/device'
const pairingLink = 'https://remote.example.test/?pin=12345678'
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
    if (command === 'remote_pairing_link') return pairingLink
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

it('旧服务端拒绝交互式配对，仍可使用旧版配对命令', () => {
  const pairing = createCliPairing()
  const send = vi.fn()
  pairing.connect(address, true, false, send)
  pairing.enqueue(1, { type: 'pairing', address, action: { operation: 'session_open' } }, 5000)
  expect(invoke).toHaveBeenCalledWith('finish_remote_cli_request', {
    id: 1, result: expect.objectContaining({ ok: false, code: 'REMOTE_PAIRING_UNSUPPORTED' })
  })
  expect(send).not.toHaveBeenCalled()
  pairing.enqueue(2, { type: 'pairing', address, action: { operation: 'open' } }, 5000)
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'pair.cli', action: { operation: 'open' } }))
  pairing.disconnect()
})

it('使用别名输入框的右键菜单后可以继续编辑，点击外部仍可取消', async () => {
  vi.stubGlobal('shutdownApp', {
    getSnapshot: vi.fn(async () => ({ ok: false })),
    onSnapshot: vi.fn(() => () => {})
  })
  const channel = new BroadcastChannel(remoteControlChannel)
  const execCommand = vi.fn(() => true)
  const originalExecCommand = document.execCommand
  document.execCommand = execCommand
  document.addEventListener('contextmenu', openInputContextMenu, true)
  const panel = render(<RemoteControlPanel />)
  try {
    channel.postMessage({
      type: 'state',
      state: {
        enabled: true, savingToggle: false, configured: true, online: true, pairingSupported: true,
        pin: '', requests: [], controllers: [{ id: 'browser', label: '1', alias: '原别名' }], error: ''
      }
    } satisfies RemoteControlMessage)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: '编辑浏览器别名' }))
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: '浏览器别名' })
    fireEvent.change(input, { target: { value: '待保存的别名' } })
    fireEvent.contextMenu(input, { button: 2 })
    expect(screen.getByText('删除')).toBeDisabled()
    await user.click(screen.getByText('全选'))
    expect(execCommand).toHaveBeenCalledWith('selectAll')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('待保存的别名')
    input.setSelectionRange(0, 3)
    fireEvent.contextMenu(input, { button: 2 })
    const deleteItem = screen.getByText('删除')
    expect(deleteItem).toBeEnabled()
    await waitFor(() => expect(deleteItem.closest('[role="menu"]')?.querySelectorAll('[aria-hidden="true"] > .anticon')).toHaveLength(5))
    await user.click(deleteItem)
    expect(execCommand).toHaveBeenLastCalledWith('delete')
    expect(input).toHaveFocus()
    await user.click(screen.getByText('已授权浏览器'))
    expect(input).not.toBeInTheDocument()
  } finally {
    window.dispatchEvent(new Event('resize'))
    panel.unmount()
    document.removeEventListener('contextmenu', openInputContextMenu, true)
    document.execCommand = originalExecCommand
    channel.close()
    vi.unstubAllGlobals()
  }
})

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

  const renderService = () => render(
    <RemoteControlService>
      {remoteConnection => <TitleBar remoteConnection={remoteConnection} onRemoteControl={() => {}} onClose={() => {}} />}
    </RemoteControlService>
  )
  let service = renderService()
  let panel = render(<RemoteControlPanel />)
  try {
    const user = userEvent.setup()
    const toggle = screen.getByRole('switch', { name: '本机远控' })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).not.toBeChecked()
    const titleButton = screen.getByRole('button', { name: '远程控制' })
    expect(titleButton.querySelector('.anticon-disconnect')).toBeInTheDocument()
    await user.click(toggle)
    await waitFor(() => expect(sockets).toHaveLength(1))
    expect(titleButton.querySelector('.anticon-disconnect')).toBeInTheDocument()
    const [socket] = sockets
    await act(async () => socket.onmessage?.({ data: JSON.stringify({ type: 'ready' }) }))
    await screen.findByText('已连接远控服务端')
    expect(await screen.findByText(/配对需要支持配对会话的服务端版本/)).toBeVisible()
    expect(screen.getByRole('button', { name: /生成配对 PIN/ })).toBeDisabled()
    await act(async () => socket.onmessage?.({ data: JSON.stringify({ type: 'ready', pairSessions: true }) }))
    expect(titleButton.querySelector('.anticon-link')).toBeInTheDocument()
    expect(invoke).toHaveBeenCalledWith('set_remote_tray_connected', { connected: true })
    expect(invoke).toHaveBeenCalledWith('log_remote_event', { event: 'connected' })
    const openPairing = async (pin: string, sessionId: string) => {
      const button = screen.getByRole('button', { name: /生成.*PIN/ })
      await waitFor(() => expect(button).toBeEnabled())
      socket.send.mockClear()
      await user.click(button)
      await waitFor(() => expect(socket.send).toHaveBeenCalled())
      const open = JSON.parse(socket.send.mock.lastCall![0])
      expect(open).toMatchObject({ type: 'pair.open', scoped: true })
      await act(async () => socket.onmessage?.({
        data: JSON.stringify({ type: 'pair.code', pin, sessionId, openId: open.openId })
      }))
    }
    await openPairing('12345678', 'old-session')
    expect(invoke).toHaveBeenCalledWith('log_remote_event', { event: 'pair_code_opened' })
    await screen.findByText('手机扫码发起配对')
    const writeClipboard = vi.spyOn(navigator.clipboard, 'writeText')
    await user.click(screen.getByRole('button', { name: '复制 PIN 12345678' }))
    expect(writeClipboard).toHaveBeenLastCalledWith('12345678')
    await user.click(screen.getByRole('button', { name: '复制配对链接' }))
    expect(writeClipboard).toHaveBeenLastCalledWith(pairingLink)
    await user.click(screen.getByRole('button', { name: '打开配对链接' }))
    expect(invoke).toHaveBeenCalledWith('remote_pairing_link', { pin: '12345678', open: true })
    writeClipboard.mockRestore()

    await openPairing('87654321', 'current-session')
    await act(async () => socket.onmessage?.({
      data: JSON.stringify({ type: 'pair.request', sessionId: 'old-session', id: 'old', browser: '旧浏览器', remainingSeconds: 60 })
    }))
    expect(await screen.findByRole('button', { name: '复制 PIN 87654321' })).toBeVisible()
    await act(async () => socket.onmessage?.({
      data: JSON.stringify({ type: 'pair.request', sessionId: 'current-session', id: 'current', browser: '新浏览器', remainingSeconds: 60 })
    }))
    await user.click(await screen.findByRole('button', { name: '允许控制' }))
    expect(screen.queryByText(/旧浏览器/)).not.toBeInTheDocument()
    await waitFor(() => expect(socket.send).toHaveBeenLastCalledWith(JSON.stringify({
      type: 'pair.decide', id: 'current', accepted: true, sessionId: 'current-session'
    })))

    panel.unmount()
    expect(socket.close).not.toHaveBeenCalled()
    panel = render(<RemoteControlPanel />)
    await screen.findByText('已连接远控服务端')
    expect(sockets).toHaveLength(1)
    await waitFor(() => expect(screen.getByRole('switch', { name: '本机远控' })).toBeChecked())

    service.unmount()
    panel.unmount()
    expect(savedEnabled).toBe(true)
    service = renderService()
    panel = render(<RemoteControlPanel />)
    await waitFor(() => expect(sockets).toHaveLength(2))
    await waitFor(() => expect(screen.getByRole('switch', { name: '本机远控' })).toBeChecked())
    await act(async () => sockets[1].onmessage?.({ data: JSON.stringify({ type: 'ready' }) }))
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith('set_remote_tray_connected', { connected: true }))
    await user.click(screen.getByRole('switch', { name: '本机远控' }))
    await waitFor(() => expect(sockets[1].close).toHaveBeenCalledOnce())
    expect(invoke).toHaveBeenLastCalledWith('set_remote_tray_connected', { connected: false })
    expect(screen.getByRole('button', { name: '远程控制' }).querySelector('.anticon-disconnect')).toBeInTheDocument()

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
    <RemoteControlService>
      {remoteConnection => <TitleBar remoteConnection={remoteConnection} onRemoteControl={() => {}} onClose={() => {}} />}
    </RemoteControlService>
    <RemoteControlPanel />
    <RemoteServerSetting />
  </>)
  try {
    const input = screen.getByLabelText('远控服务端地址')
    const toggle = screen.getByRole('switch', { name: '本机远控' })
    await screen.findByText('请先在设置中配置远控服务端地址')
    const titleButton = screen.getByRole('button', { name: '远程控制' })
    expect(titleButton.querySelector<HTMLElement>('.anticon-link')?.style.color).toBe('')
    expect(toggle).toBeDisabled()
    await waitFor(() => expect(input).toBeEnabled())
    fireEvent.change(input, { target: { value: 'remote.example.test' } })
    fireEvent.blur(input)
    await waitFor(() => expect(probes).toHaveLength(1))
    expect(probes[0].url).toBe(address)
    expect(invoke).toHaveBeenCalledWith('normalize_remote_server_address', { address: 'remote.example.test' })
    expect(input).toHaveValue('remote.example.test')
    expect(toggle).toBeDisabled()
    expect(savedAddress).toBe('')

    await act(async () => probes[0].onmessage?.({ data: JSON.stringify({ type: 'probe.ready', version: 1 }) }))
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(input).toHaveValue(address)
    expect(savedAddress).toBe(address)
    expect(titleButton.querySelector('.anticon-disconnect')).toBeInTheDocument()
  } finally {
    view.unmount()
    savedAddress = address
    vi.unstubAllGlobals()
  }
})
