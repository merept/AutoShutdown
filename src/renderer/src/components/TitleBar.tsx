import { BlockOutlined, BorderOutlined, ClockCircleFilled, CloseOutlined, MinusOutlined, UserOutlined } from '@ant-design/icons'
import type { ReactNode } from 'react'
import HoverPopover from './HoverPopover'
import type { WindowState } from '../../../shared/contracts'

type TitleBarProps = {
  state?: WindowState
  onError?: (message: string) => void
  title?: string
  brandIcon?: ReactNode
  onRemoteControl?: () => void
  onClose: () => void
}

export default function TitleBar({ state, onError, onClose, title = '自动关机', brandIcon, onRemoteControl }: TitleBarProps) {
  const maximizeLabel = state?.maximized ? '还原' : '最大化'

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
        {brandIcon ?? <ClockCircleFilled className="text-lg text-[#1677ff]" />}
        <span className="text-sm font-semibold text-(--brand-text)">{title}</span>
      </div>
      <div className="flex h-full items-center">
        {onRemoteControl && (
          <HoverPopover content="远程控制" placement="bottom">
            <button type="button" className="window-button" aria-label="远程控制" onClick={onRemoteControl}>
              <UserOutlined />
            </button>
          </HoverPopover>
        )}
        {state && (
          <>
            <HoverPopover content="最小化" placement="bottom">
              <button className="window-button" aria-label="最小化" onClick={() => void action('minimize')}>
                <MinusOutlined />
              </button>
            </HoverPopover>
            <HoverPopover content={maximizeLabel} placement="bottom">
              <button className="window-button" aria-label={maximizeLabel} onClick={() => void action('toggleMaximize')}>
                {state.maximized ? <BlockOutlined /> : <BorderOutlined />}
              </button>
            </HoverPopover>
          </>
        )}
        <HoverPopover content="关闭窗口" placement="bottomRight" align={{ targetOffset: [10, 0] }}>
          <button className="window-button window-close" aria-label="关闭窗口" onClick={onClose}>
            <CloseOutlined />
          </button>
        </HoverPopover>
      </div>
    </header>
  )
}
