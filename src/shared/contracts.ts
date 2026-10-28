export type ScheduleRequest =
  | { mode: 'countdown'; hours: number; minutes: number; seconds: number }
  | { mode: 'datetime'; targetAt: number }
export type TaskSnapshot = {
  status: 'idle' | 'running' | 'executing' | 'error' | 'missed'
  task: null | { id: string; mode: ScheduleRequest['mode']; targetAt: number }
  message: string | null
}
export type Preferences = { skipWarning: boolean; trayHintSeen: boolean }
export type WindowState = { maximized: boolean }
export type AppSnapshot = { task: TaskSnapshot; preferences: Preferences; window: WindowState }
export type Result<T> = { ok: true; value: T } | { ok: false; error: string }
export interface ShutdownAppAPI {
  getSnapshot(): Promise<Result<AppSnapshot>>
  start(request: ScheduleRequest, skipWarning: boolean): Promise<Result<TaskSnapshot>>
  cancel(): Promise<Result<TaskSnapshot>>
  restoreWarning(): Promise<Result<Preferences>>
  windowAction(action: 'minimize' | 'toggleMaximize' | 'hide'): Promise<Result<WindowState>>
  confirmExit(): Promise<Result<null>>
  onSnapshot(listener: (value: AppSnapshot) => void): () => void
  onExitRequested(listener: () => void): () => void
}
