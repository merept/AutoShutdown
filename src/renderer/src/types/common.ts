import type { PopoverProps } from 'antd'
import type { PowerAction, WindowCloseAction } from '../../../shared/contracts'

export type AppDialogsProps = {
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

export type HoverPopoverProps = Pick<PopoverProps, 'children' | 'content' | 'placement' | 'align' | 'trigger'>

export type PageAlertProps = {
  type: 'error' | 'warning'
  title: string
  afterClose?: () => void
}
