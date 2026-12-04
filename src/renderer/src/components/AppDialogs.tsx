import { Alert, Button, Checkbox, Modal } from 'antd'
import { powerLabel } from '../utils/powerAction'
import type { PowerAction, WindowCloseAction } from '../../../shared/contracts'

type AppDialogsProps = {
  warningOpen: boolean
  skipWhenBusy: boolean
  action?: PowerAction
  activeAction: string
  force: boolean
  recoverySummary: string
  skip: boolean
  exit: boolean
  closePrompt: 'ask' | 'confirmExit' | null
  rememberClose: boolean
  busy: boolean
  closing: boolean
  executing: boolean
  error: string | null
  onSkipChange: (value: boolean) => void
  afterWarningClose: () => void
  onWarningCancel: () => void
  onOpenSleepRecoverySettings: () => void
  onWarningConfirm: () => void
  onExitCancel: () => void
  onExitConfirm: () => void
  onClosePromptCancel: () => void
  onRememberCloseChange: (value: boolean) => void
  onWindowClose: (action: WindowCloseAction, remember: boolean) => void
}

export default function AppDialogs({
  warningOpen, skipWhenBusy, force, action, activeAction, recoverySummary, skip, exit, closePrompt, rememberClose, busy, closing, executing, error,
  onSkipChange, afterWarningClose, onWarningCancel, onOpenSleepRecoverySettings, onWarningConfirm, onExitCancel, onExitConfirm,
  onClosePromptCancel, onRememberCloseChange, onWindowClose
}: AppDialogsProps) {
  const label = powerLabel(action, force)
  const suspends = action === 'sleep' || action === 'hibernate'
  const confirmExit = closePrompt === 'confirmExit'
  const remember = closePrompt === 'ask' && rememberClose
  const closeMessage = confirmExit
    ? executing
      ? `${activeAction}请求已提交给 Windows，软件无法撤销该请求。`
      : `退出“自动关机”会结束当前${activeAction}任务。最小化到托盘可让任务继续运行。`
    : '请选择最小化到托盘或退出“自动关机”。'

  return (
    <>
      <Modal
        title={`${!force && !suspends ? '普通' : ''}${label}提醒`}
        open={warningOpen}
        okText="确认并开始"
        cancelText="返回修改"
        confirmLoading={busy}
        okButtonProps={{ danger: force }}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
        cancelButtonProps={{ disabled: busy }}
        afterOpenChange={open => {
          if (!open) {
            afterWarningClose()
          }
        }}
        onCancel={onWarningCancel}
        onOk={onWarningConfirm}
      >
        <p className="leading-7">
          {force
            ? `到达设定时间后，电脑将${label}，未保存内容可能丢失，请提前保存。`
            : suspends
              ? `到达设定时间后，应用会请求 Windows 进入${label}状态。`
              : `到达设定时间后，应用会请求 Windows ${label}。未保存的应用可能阻止${label}，请提前保存。`}
        </p>
        <p className="mb-3">
          {recoverySummary}
          <Button
            type="link"
            size="small"
            disabled={busy}
            aria-label="修改睡眠恢复设置"
            onClick={onOpenSleepRecoverySettings}
          >
            修改设置
          </Button>
        </p>
        {skipWhenBusy && <p className="mb-3">全屏时跳过{label}。</p>}
        {error && <Alert type="error" showIcon title={error} className="mb-3" />}
        {!force && (
          <Checkbox checked={skip} disabled={busy} onChange={event => onSkipChange(event.target.checked)}>
            不再提示
          </Checkbox>
        )}
      </Modal>
      <Modal
        title="退出软件"
        open={exit}
        okText="取消任务并退出"
        cancelText="继续运行"
        confirmLoading={busy}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
        onCancel={onExitCancel}
        onOk={onExitConfirm}
      >
        <p>退出将取消当前{activeAction}任务，确定退出软件吗？</p>
        {error && <Alert type="error" title={error} showIcon />}
      </Modal>
      <Modal
        title={confirmExit ? `结束${activeAction}任务？` : '关闭窗口'}
        open={closePrompt !== null}
        closable={!closing}
        keyboard={!closing}
        mask={{ closable: !closing }}
        onCancel={onClosePromptCancel}
        footer={(
          <>
            <Button disabled={closing} onClick={() => onWindowClose('tray', remember)}>
              最小化到托盘
            </Button>
            <Button
              danger={confirmExit}
              type="primary"
              loading={closing}
              autoInsertSpace={false}
              onClick={() => onWindowClose(confirmExit ? 'confirmExit' : 'exit', remember)}
            >
              退出
            </Button>
          </>
        )}
      >
        <p>{closeMessage}</p>
        {closePrompt === 'ask' && (
          <Checkbox disabled={closing} checked={rememberClose} onChange={event => onRememberCloseChange(event.target.checked)}>
            不再提示
          </Checkbox>
        )}
        {error && <Alert type="error" title={error} showIcon />}
      </Modal>
    </>
  )
}
