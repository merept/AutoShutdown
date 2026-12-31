import type { Ref } from 'react'
import type { AppTheme, CloseBehavior, Preferences, SleepRecovery, UpdateProgress, WindowMaterial } from '../../../shared/contracts'

export type SettingsOption<T> = {
  label: string
  value: T
}

export type ReleaseNotesProps = {
  notes: string
  scrollable?: boolean
}

export type SettingsPanelProps = {
  preferences?: Preferences
  busy: boolean
  closeBehaviorDraft: CloseBehavior | null
  sleepRecoveryHeadingRef: Ref<HTMLHeadingElement>
  onOpenLogs?: () => void
  onRestoreWarning: () => void
  onCloseBehaviorChange: (value: CloseBehavior) => void
  acrylicOpacity: number
  onOpacityPreview: (value: number | null) => void
  onOpacitySave: (value: number) => void
  onWindowMaterialChange: (value: WindowMaterial) => void
  onThemeChange: (value: AppTheme) => void
  onSleepRecoveryChange: (value: SleepRecovery) => void
  onAutoStartChange: (enabled: boolean) => void
  onAutoStartSilentChange: (silent: boolean) => void
  updateControls?: {
    checking: boolean
    status: string | null
    progress: UpdateProgress | null
    installError: string | null
    onCheck: () => void
    onStartupChange: (enabled: boolean) => void
  }
}

export type RecoveryMinutesProps = {
  minutes: number
  busy: boolean
  active: boolean
  onSave: (value: number) => void
}
