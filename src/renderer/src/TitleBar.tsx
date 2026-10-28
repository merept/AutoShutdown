import { ClockCircleFilled, MinusOutlined, BorderOutlined, CloseOutlined, BlockOutlined } from '@ant-design/icons'
import { Tooltip } from 'antd'
import type { WindowState } from '../../shared/contracts'
export default function TitleBar({ state, onError }: { state: WindowState; onError: (message: string) => void }) {
  const action = async (value: 'minimize' | 'toggleMaximize' | 'hide') => {
    try { const result = await window.shutdownApp.windowAction(value); if (!result.ok) onError(result.error) }
    catch { onError('窗口操作失败，请重试') }
  }
  return <header className="titlebar flex shrink-0 items-center justify-between bg-white">
    <div className="flex items-center gap-2.5 pl-5"><ClockCircleFilled className="text-lg text-[#1677ff]" /><span className="text-xs font-semibold tracking-wide text-[#595959]">AutoShutdown</span></div>
    <div className="flex h-full items-center">
      <Tooltip title="最小化"><button className="window-button" aria-label="最小化" onClick={() => void action('minimize')}><MinusOutlined /></button></Tooltip>
      <Tooltip title={state.maximized ? '还原' : '最大化'}><button className="window-button" aria-label={state.maximized ? '还原' : '最大化'} onClick={() => void action('toggleMaximize')}>{state.maximized ? <BlockOutlined /> : <BorderOutlined />}</button></Tooltip>
      <Tooltip title="关闭到托盘"><button className="window-button window-close" aria-label="关闭到托盘" onClick={() => void action('hide')}><CloseOutlined /></button></Tooltip>
    </div>
  </header>
}
