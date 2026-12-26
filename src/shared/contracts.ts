export type PowerAction = 'shutdown' | 'restart' | 'sleep' | 'hibernate'
export type SavedSchedule = { seconds: number; action: PowerAction; force: boolean; skipWhenBusy: boolean }
export type HistoryEntry = number | SavedSchedule
export type ScheduleRequest = { action?: PowerAction } & (
  | { mode: 'countdown'; hours: number; minutes: number; seconds: number }
  | { mode: 'datetime'; targetAt: number }
)
export type SleepRecovery = {
  mode: 'cancel' | 'immediate' | 'delay'
  delayMinutes: number
}
export type TaskSnapshot = {
  status: 'idle' | 'running' | 'executing' | 'error' | 'missed' | 'skipped'
  task: null | { id: string; mode: ScheduleRequest['mode'] | 'immediate'; startedAt: number; targetAt: number; action?: PowerAction; force: boolean; sleepRecovery: SleepRecovery; skipWhenBusy: boolean }
  message: string | null
}
export type CloseBehavior = 'ask' | 'tray' | 'exit'
export type SidebarMode = 'expanded' | 'collapsed'
export type WindowMaterial = 'solid' | 'acrylic'
export type AppTheme = 'system' | 'light' | 'dark'
export type WindowCloseAction = 'request' | 'tray' | 'exit' | 'confirmExit'
export type WindowCloseResult = 'ask' | 'confirmExit' | 'done'
export type Preferences = {
  skipWarning: boolean
  trayHintSeen: boolean
  closeBehavior: CloseBehavior
  appTheme: AppTheme
  windowMaterial?: WindowMaterial
  acrylicOpacity?: number | null
  sidebarMode?: SidebarMode
  sleepRecovery: SleepRecovery
  checkForUpdatesOnStartup: boolean
  autoStart: boolean
  autoStartSilent: boolean
  countdownHistory?: HistoryEntry[]
  datetimeHistory?: HistoryEntry[]
  countdownDraft?: [number, number, number]
  countdownPresets?: SavedSchedule[]
  datetimePresets?: SavedSchedule[]
}
export type CountdownEdit =
  | { action: 'addPreset'; mode: ScheduleRequest['mode']; preset: SavedSchedule }
  | { action: 'removePreset'; mode: ScheduleRequest['mode']; seconds: number }
  | { action: 'removeHistory'; mode: ScheduleRequest['mode']; seconds: number }
  | { action: 'clearHistory'; mode: ScheduleRequest['mode'] }
export type WindowState = { maximized: boolean }
export type AppSnapshot = { task: TaskSnapshot; preferences: Preferences; window: WindowState; powerCapabilities?: { sleep: boolean; hibernate: boolean } }
export type Result<T> = { ok: true; value: T } | { ok: false; error: string }
export type AvailableUpdate = { version: string; notes: string | null }
export type UpdateProgress = { stage: 'downloading'; percent: number | null } | { stage: 'installing' }
export interface ShutdownAppAPI {
  updates: {
    check(): Promise<Result<AvailableUpdate | null>>
    install(version: string, onProgress: (progress: UpdateProgress) => void): Promise<Result<null>>
    setCheckOnStartup(enabled: boolean): Promise<Result<Preferences>>
  }
  getSnapshot(): Promise<Result<AppSnapshot>>
  start(request: ScheduleRequest, skipWarning: boolean, force?: boolean, skipWhenBusy?: boolean): Promise<Result<TaskSnapshot>>
  cancel(): Promise<Result<TaskSnapshot>>
  restoreWarning(): Promise<Result<Preferences>>
  setCloseBehavior(behavior: CloseBehavior): Promise<Result<Preferences>>
  setSidebarMode(mode: SidebarMode): Promise<Result<Preferences>>
  setAcrylicOpacity(opacity: number): Promise<Result<Preferences>>
  setWindowMaterial(material: WindowMaterial): Promise<Result<Preferences>>
  setAppTheme(theme: AppTheme): Promise<Result<Preferences>>
  setSleepRecovery(recovery: SleepRecovery): Promise<Result<Preferences>>
  setAutoStart(enabled: boolean): Promise<Result<Preferences>>
  setAutoStartSilent(silent: boolean): Promise<Result<Preferences>>
  windowAction(action: 'minimize' | 'toggleMaximize'): Promise<Result<WindowState>>
  closeWindow(action: WindowCloseAction): Promise<Result<WindowCloseResult>>
  confirmExit(): Promise<Result<null>>
  onSnapshot(listener: (value: AppSnapshot) => void): () => void
  onExitRequested(listener: () => void): () => void
  onWindowCloseRequested(listener: () => void): () => void
}
