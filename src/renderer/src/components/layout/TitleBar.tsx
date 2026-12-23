import { DisconnectOutlined, LinkOutlined } from '@ant-design/icons'
import { theme } from 'antd'
import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import HoverPopover from '@/components/common/HoverPopover'
import type { TitleBarProps } from '@/types/layout'
import logo from '../../../../../resources/icon.png'

export default function TitleBar({
  state,
  onError,
  onClose,
  title = '自动关机',
  onRemoteControl,
  remoteConnection = 'unconfigured'
}: TitleBarProps) {
  const [snapHovered, setSnapHovered] = useState(false)
  const { token } = theme.useToken()
  const maximizeLabel = state?.maximized ? '还原' : '最大化'
  const hasWindowControls = Boolean(state)

  useEffect(() => {
    if (!hasWindowControls || !isTauri()) return
    const unsubscribe = listen<boolean>('app:snap-button-hover', ({ payload }) => setSnapHovered(payload))
    return () => {
      void unsubscribe.then(dispose => dispose(), () => {})
    }
  }, [hasWindowControls])

  async function action(value: 'minimize' | 'toggleMaximize') {
    try {
      const result = await window.shutdownApp.windowAction(value)
      if (!result.ok) {
        onError?.(result.error)
      }
    } catch {
      onError?.('窗口操作失败，请重试')
    }
  }

  return (
    <header data-tauri-drag-region className="titlebar flex shrink-0 items-center justify-between">
      <div data-tauri-drag-region className="titlebar-brand flex items-center gap-2.5 pl-5">
        <img className="size-6 shrink-0" src={logo} alt="" draggable={false} />
        <span className="text-sm font-semibold text-(--brand-text)">{title}</span>
      </div>
      <div className="flex h-full items-center">
        {onRemoteControl && (
          <HoverPopover content="远程控制" placement="bottom">
            <button
              type="button"
              className="window-button"
              style={{ fontSize: 16 }}
              aria-label="远程控制"
              onClick={onRemoteControl}
            >
              {remoteConnection === 'disconnected'
                ? <DisconnectOutlined style={{ color: token.colorError }} />
                : <LinkOutlined style={remoteConnection === 'connected' ? { color: '#419d1d' } : undefined} />}
            </button>
          </HoverPopover>
        )}
        {state && (
          <>
            <button
              type="button"
              className="window-button"
              aria-label="最小化"
              onClick={() => void action('minimize')}
            >
              <span className="window-caption-icon" data-caption-glyph={'\uE921'} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="window-button"
              aria-label={maximizeLabel}
              data-snap-hovered={snapHovered}
              onClick={() => void action('toggleMaximize')}
            >
              <span className="window-caption-icon" data-caption-glyph={state.maximized ? '\uE923' : '\uE922'} aria-hidden="true" />
            </button>
          </>
        )}
        <button
          type="button"
          className="window-button window-close"
          aria-label="关闭窗口"
          onClick={onClose}
        >
          <span className="window-caption-icon" data-caption-glyph={'\uE8BB'} aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}
