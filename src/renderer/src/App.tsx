import { useCallback, useEffect, useRef, useState } from 'react'
import { ConfigProvider, Modal, theme } from 'antd'
import { isTauri, invoke } from '@tauri-apps/api/core'
import zhCN from 'antd/locale/zh_CN'
import type { Dayjs } from 'dayjs'
import type { AppSnapshot, AvailableUpdate, CloseBehavior, CountdownEdit, PowerAction, Preferences, SavedSchedule, Result, ScheduleRequest, SleepRecovery, TaskSnapshot, UpdateProgress, WindowCloseAction } from '../../shared/contracts'
import AppDialogs from '@/components/common/AppDialogs'
import PageAlert from '@/components/common/PageAlert'
import { call } from '@/tauri'
import SchedulePanel from '@/components/schedule/SchedulePanel'
import ReleaseNotes from '@/components/settings/ReleaseNotes'
import SettingsPanel from '@/components/settings/SettingsPanel'
import Sidebar from '@/components/layout/Sidebar'
import TitleBar from '@/components/layout/TitleBar'
import type { RemoteConnectionStatus } from '@/types/layout'
import { acrylicStyle } from '@/utils/acrylic'
import { powerChoices, powerLabel, supportsPowerAction } from '@/utils/powerAction'
import { durationInSeconds } from '@/utils/scheduleTime'
import type { PendingSchedule, StablePreference } from '@/types/app'
import type { Duration } from '@/types/schedule'
import type { PowerChoice } from '@/types/power-action'

const colorScheme = '(prefers-color-scheme: dark)'

function describeSleepRecovery(recovery?: SleepRecovery, force?: boolean, action?: PowerAction) {
  const shutdown = powerLabel(action, force)
  switch (recovery?.mode) {
    case 'immediate':
      return `睡眠期间错过时，恢复后立即${shutdown}。`
    case 'delay':
      return `睡眠期间错过时，恢复后 ${recovery.delayMinutes} 分钟${shutdown}。`
    default:
      return '睡眠期间错过时，恢复后取消任务。'
  }
}

export default function App({ remoteConnection }: { remoteConnection?: RemoteConnectionStatus }) {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.(colorScheme).matches ?? false)

  useEffect(() => {
    const query = window.matchMedia?.(colorScheme)
    if (!query) return
    const update = () => setSystemDark(query.matches)
    query.addEventListener('change', update)
    update()
    return () => query.removeEventListener('change', update)
  }, [])

  const [mode, setMode] = useState<ScheduleRequest['mode']>('countdown')
  const [storedChoice, setPowerChoice] = useState<PowerChoice>(() => {
    const saved = localStorage.getItem('powerAction')
    if (saved === 'restart' || saved === 'sleep' || saved === 'hibernate') return saved
    return 'shutdown'
  })
  const powerChoice = supportsPowerAction(powerChoices[storedChoice].action, snapshot?.powerCapabilities)
    ? storedChoice
    : 'shutdown'

  function selectPowerChoice(choice: PowerChoice) {
    localStorage.setItem('powerAction', powerChoices[choice].action)
    setPowerChoice(choice)
  }

  const [settings, showSettings] = useState(false)
  const focusSleepRecovery = useRef(false)
  const sleepRecoveryHeadingRef = useRef<HTMLHeadingElement>(null)
  const draftReady = useRef(false)
  const draftSave = useRef(Promise.resolve())
  const [duration, setDuration] = useState<Duration>({ hours: 0, minutes: 30, seconds: 0 })
  const [date, setDate] = useState<Dayjs | null>(null)
  const [skipWhenBusy, setSkipWhenBusy] = useState(false)

  function selectScheduleOptions(task: SavedSchedule) {
    const choice = (Object.keys(powerChoices) as PowerChoice[]).find(key => {
      const saved = powerChoices[key]
      return saved.action === task.action && saved.force === task.force
    })
    if (!choice || !supportsPowerAction(task.action, snapshot?.powerCapabilities)) {
      setError(`当前设备无法${powerLabel(task.action, task.force)}。`)
      return false
    }
    selectPowerChoice(choice)
    setSkipWhenBusy(task.skipWhenBusy)
    setError(null)
    return true
  }

  const [pending, setPending] = useState<PendingSchedule | null>(null)
  const [skip, setSkip] = useState(false)
  const [exit, setExit] = useState(false)
  const [closePrompt, setClosePrompt] = useState<'ask' | 'confirmExit' | null>(null)
  const [rememberClose, setRememberClose] = useState(false)
  const [closeBehaviorDraft, setCloseBehaviorDraft] = useState<CloseBehavior | null>(null)
  const closePreferenceWrite = useRef(Promise.resolve())
  const closePreferenceRevision = useRef(0)
  const [preferenceDraft, setPreferenceDraft] = useState<Partial<Pick<Preferences, StablePreference>>>({})
  const preferenceWrite = useRef(Promise.resolve())
  const preferenceRevision = useRef({
    sleepRecovery: 0, checkForUpdatesOnStartup: 0, sidebarMode: 0,
    appTheme: 0, windowMaterial: 0, acrylicOpacity: 0,
    autoStart: 0, autoStartSilent: 0
  })
  const [opacityPreview, setOpacityPreview] = useState<number | null>(null)
  const [closing, setClosing] = useState(false)
  const closeInFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const invalidDateMessage = '请选择晚于当前时间的关机日期和时间'
  const [error, setError] = useState<string | null>(null)
  const [taskWarningDismissed, setTaskWarningDismissed] = useState(false)
  const pageRevision = useRef(0)
  const [now, setNow] = useState(Date.now())
  const updates = window.shutdownApp?.updates
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null)
  const [updateStatus, setUpdateStatus] = useState<string | null>(null)
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  const startupCheckHandled = useRef(false)

  const checkForUpdate = useCallback(async (manual: boolean) => {
    if (!updates) return
    setCheckingUpdate(true)
    if (manual) {
      setUpdateStatus(null)
      setInstallError(null)
    }
    try {
      const result = await updates.check()
      if (!result.ok) {
        if (manual) {
          setUpdateStatus(result.error)
        }
      } else if (result.value) {
        setInstallError(null)
        setAvailableUpdate(result.value)
      } else if (manual) {
        setUpdateStatus('当前已是最新版本。')
      }
    } catch {
      if (manual) {
        setUpdateStatus('检查更新失败，请稍后重试。')
      }
    } finally {
      setCheckingUpdate(false)
    }
  }, [updates])

  const startupCheck = snapshot?.preferences

  useEffect(() => {
    if (!startupCheck || startupCheckHandled.current) return
    startupCheckHandled.current = true
    if (startupCheck.checkForUpdatesOnStartup) {
      void checkForUpdate(false)
    }
  }, [startupCheck, checkForUpdate])

  const requestWindowClose = useCallback(async (action: WindowCloseAction, remember = false) => {
    if (closeInFlight.current) return
    closeInFlight.current = true
    setClosing(true)
    setError(null)
    try {
      const api = window.shutdownApp
      await closePreferenceWrite.current
      if (remember && (action === 'tray' || action === 'exit')) {
        const preference = await api.setCloseBehavior(action)
        if (!preference.ok) {
          setError(preference.error)
          return
        }
        setSnapshot(current => current ? { ...current, preferences: preference.value } : current)
      }
      await draftSave.current
      const result = await api.closeWindow(action)
      if (!result.ok) {
        setError(result.error)
        return
      }
      const step = result.value
      if (step !== 'ask') {
        setRememberClose(false)
      }
      setClosePrompt(current => action === 'request' && current === 'confirmExit' && step === 'ask'
        ? current : step === 'done' ? null : step)
    } catch {
      setError('关闭窗口失败，请重试')
    } finally {
      closeInFlight.current = false
      setClosing(false)
    }
  }, [])

  useEffect(() => {
    let active = true, received = false
    const api = window.shutdownApp
    if (!api) {
      setError('请通过桌面应用打开此页面')
      return
    }

    const off = api.onSnapshot(value => {
      if (active) {
        received = true
        setSnapshot(value)
      }
    })

    const offExit = api.onExitRequested(() => {
      if (active) {
        setExit(true)
      }
    })

    const offClose = api.onWindowCloseRequested(() => {
      if (active) {
        void requestWindowClose('request')
      }
    })

    void api.getSnapshot().then(result => {
      if (!active || received) return
      if (result.ok) {
        if (!draftReady.current && result.value.preferences.countdownDraft) {
          const [hours, minutes, seconds] = result.value.preferences.countdownDraft
          setDuration({ hours, minutes, seconds })
          draftReady.current = true
        }
        setSnapshot(result.value)
      } else {
        setError(result.error)
      }
    }).catch(() => {
      if (active) {
        setError('无法读取任务状态，请重新打开软件')
      }
    })

    const timer = setInterval(() => setNow(Date.now()), 250)

    return () => {
      active = false
      off()
      offExit()
      offClose()
      clearInterval(timer)
    }
  }, [requestWindowClose])

  async function perform<T>(operation: () => Promise<Result<T>>, success: (value: T) => void) {
    const page = pageRevision.current
    setBusy(true)
    setError(null)
    try {
      const result = await operation()
      if (result.ok) {
        success(result.value)
      } else if (page === pageRevision.current) {
        setError(result.error)
      }
    } catch {
      if (page === pageRevision.current) {
        setError('操作失败，请重试')
      }
    } finally {
      setBusy(false)
    }
  }

  const setTask = (task: TaskSnapshot) => setSnapshot(value => value ? { ...value, task } : value)
  const setPreferences = (preferences: Preferences) => setSnapshot(value => value ? { ...value, preferences } : value)

  function saveStablePreference<K extends StablePreference>(
    key: K,
    value: Preferences[K],
    save: () => Promise<Result<Preferences>>
  ) {
    const revision = ++preferenceRevision.current[key]
    const page = pageRevision.current
    setPreferenceDraft(current => ({ ...current, [key]: value }))
    setError(null)
    preferenceWrite.current = preferenceWrite.current.then(async () => {
      try {
        const result = await save()
        if (result.ok) {
          setSnapshot(current => current
            ? { ...current, preferences: { ...current.preferences, [key]: result.value[key] } }
            : current)
        } else if (revision === preferenceRevision.current[key] && page === pageRevision.current) {
          setError(result.error)
        }
      } catch {
        if (revision === preferenceRevision.current[key] && page === pageRevision.current) {
          setError('保存设置失败，请重试')
        }
      } finally {
        if (revision === preferenceRevision.current[key]) {
          setPreferenceDraft(current => ({ ...current, [key]: undefined }))
        }
      }
    })
  }

  function changeCloseBehavior(behavior: CloseBehavior) {
    const revision = ++closePreferenceRevision.current
    const page = pageRevision.current
    setCloseBehaviorDraft(behavior)
    setError(null)

    closePreferenceWrite.current = closePreferenceWrite.current.then(async () => {
      try {
        const result = await window.shutdownApp.setCloseBehavior(behavior)
        if (result.ok) {
          setPreferences(result.value)
        } else if (revision === closePreferenceRevision.current && page === pageRevision.current) {
          setError(result.error)
        }
      } catch {
        if (revision === closePreferenceRevision.current && page === pageRevision.current) {
          setError('保存关闭窗口选项失败，请重试')
        }
      } finally {
        if (revision === closePreferenceRevision.current) {
          setCloseBehaviorDraft(null)
        }
      }
    })
  }

  function changeDuration(value: Duration) {
    draftReady.current = true
    setDuration(value)
    if (isTauri()) {
      const page = pageRevision.current
      draftSave.current = draftSave.current.then(async () => {
        const result = await call('save_countdown_draft', { draft: [value.hours, value.minutes, value.seconds] })
        if (!result.ok && page === pageRevision.current) {
          setError(result.error)
        }
      })
    }
  }

  function submit(request: ScheduleRequest, skipWarning: boolean, force: boolean, skipWhenBusy: boolean) {
    void perform(() => window.shutdownApp.start(request, skipWarning, force, skipWhenBusy), task => {
      setTask(task)
      setPending(null)
      if (skipWarning && !force) {
        setSnapshot(value => value ? { ...value, preferences: { ...value.preferences, skipWarning: true } } : value)
      }
    })
  }

  function prepare() {
    const { action, force } = powerChoices[powerChoice]
    setError(null)
    if (mode === 'countdown' && (!Object.values(duration).every(v => Number.isSafeInteger(v) && v >= 0)
      || durationInSeconds(duration) <= 0)) {
      setError('请设置大于零的倒计时时长')
      return
    }
    if (mode === 'datetime' && (!date?.isValid() || date.valueOf() <= Date.now())) {
      setError(invalidDateMessage)
      return
    }
    const request: ScheduleRequest = mode === 'countdown' ? { mode, ...duration } : { mode, targetAt: date!.valueOf() }
    if (action !== 'shutdown') {
      request.action = action
    }
    if (!force && snapshot?.preferences.skipWarning) {
      submit(request, true, false, skipWhenBusy)
    } else {
      setSkip(false)
      setPending({ request, force, skipWhenBusy })
    }
  }

  const activeTask = snapshot?.task
  const running = activeTask?.status === 'running'
  const executing = activeTask?.status === 'executing'
  const taskActive = running || executing
  const activeMode = taskActive ? activeTask.task?.mode : undefined
  const selectedMode = activeMode === 'countdown' || activeMode === 'datetime' ? activeMode : mode
  const targetAt = activeTask?.task?.targetAt
  const collapsed = (preferenceDraft.sidebarMode ?? snapshot?.preferences.sidebarMode) === 'collapsed'
  const selectedTheme = preferenceDraft.appTheme ?? snapshot?.preferences.appTheme ?? 'system'
  const opacity = opacityPreview ?? preferenceDraft.acrylicOpacity ?? snapshot?.preferences.acrylicOpacity
  const dark = selectedTheme === 'system' ? systemDark : selectedTheme === 'dark'
  const updateNotes = availableUpdate?.notes
  const taskWarning = activeTask?.status === 'error' || activeTask?.status === 'missed' || activeTask?.status === 'skipped'
    ? activeTask.message
    : null

  useEffect(() => {
    setTaskWarningDismissed(false)
  }, [activeTask?.status, taskWarning])

  function navigateTo(page: ScheduleRequest['mode'] | 'settings') {
    if (page === (settings ? 'settings' : mode)) return
    setOpacityPreview(null)
    pageRevision.current += 1
    setError(null)
    setTaskWarningDismissed(Boolean(taskWarning))
    if (page !== 'settings') {
      setMode(page)
    }
    showSettings(page === 'settings')
  }

  async function installUpdate() {
    if (!updates || !availableUpdate || taskActive || updateProgress) return
    const { version } = availableUpdate
    setAvailableUpdate(null)
    navigateTo('settings')
    setUpdateProgress({ stage: 'downloading', percent: null })
    setUpdateStatus(null)
    setInstallError(null)
    try {
      const result = await updates.install(version, progress => setUpdateProgress(current => current && progress))
      if (!result.ok) {
        setInstallError(result.error)
      }
    } catch {
      setInstallError('安装更新失败，请稍后重试。')
    } finally {
      setUpdateProgress(null)
    }
  }

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: '#1677ff',
          borderRadius: 10,
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          ...(!dark && { colorText: '#262626', colorTextSecondary: '#8c8c8c', colorBorder: '#e5e5e5' })
        }
      }}
    >
      <div
        className="app-shell flex min-h-screen flex-col"
        data-app-theme={dark ? 'dark' : 'light'}
        data-window-material={snapshot?.preferences.windowMaterial ?? 'solid'}
        data-popup-material={snapshot?.preferences.windowMaterial ?? 'solid'}
        style={acrylicStyle(opacity)}
      >
        <TitleBar
          remoteConnection={remoteConnection}
          state={snapshot?.window ?? { maximized: false }}
          onError={setError}
          onRemoteControl={isTauri() ? () => {
            void invoke('open_remote_window').catch(error => setError(String(error)))
          } : undefined}
          onClose={() => void requestWindowClose('request')}
        />
        <div className="app-layout" data-sidebar-collapsed={collapsed}>
          <Sidebar
            collapsed={collapsed}
            mode={selectedMode}
            settings={settings}
            busy={busy}
            taskActive={taskActive}

            onToggle={() => {
              if (snapshot && !busy) {
                const nextMode = collapsed ? 'expanded' : 'collapsed'
                saveStablePreference('sidebarMode', nextMode, () => window.shutdownApp.setSidebarMode(nextMode))
              }
            }}
            onModeChange={navigateTo}
            onSettings={() => navigateTo('settings')}
          />
          <main className="app-main">
            <div className="main-content mx-auto flex w-full max-w-[740px] flex-col">
              {error && (
                <PageAlert
                  key={`error:${error}`}
                  type="error"
                  title={error}
                  afterClose={() => setError(null)}
                />
              )}
              {taskWarning && !taskWarningDismissed && (
                <PageAlert key={`warning:${taskWarning}`} type="warning" title={taskWarning} />
              )}
              {settings ? (
                <SettingsPanel
                  preferences={snapshot ? {
                    ...snapshot.preferences,
                    appTheme: selectedTheme,
                    windowMaterial: preferenceDraft.windowMaterial ?? snapshot.preferences.windowMaterial,
                    sleepRecovery: preferenceDraft.sleepRecovery ?? snapshot.preferences.sleepRecovery,
                    checkForUpdatesOnStartup: preferenceDraft.checkForUpdatesOnStartup ?? snapshot.preferences.checkForUpdatesOnStartup,
                    autoStart: preferenceDraft.autoStart ?? snapshot.preferences.autoStart,
                    autoStartSilent: preferenceDraft.autoStartSilent ?? snapshot.preferences.autoStartSilent
                  } : undefined}
                  busy={busy}
                  closeBehaviorDraft={closeBehaviorDraft}
                  sleepRecoveryHeadingRef={sleepRecoveryHeadingRef}
                  onOpenLogs={isTauri() ? () => void invoke('open_log_directory').catch(error => {
                    Modal.error({ title: '无法打开日志目录', content: String(error) })
                  }) : undefined}
                  onRestoreWarning={() => void perform(() => window.shutdownApp.restoreWarning(), setPreferences)}
                  onCloseBehaviorChange={changeCloseBehavior}
                  acrylicOpacity={opacity ?? (dark ? 69 : 60)}
                  onOpacityPreview={setOpacityPreview}
                  onOpacitySave={value => {
                    setOpacityPreview(null)
                    saveStablePreference('acrylicOpacity', value, () => window.shutdownApp.setAcrylicOpacity(value))
                  }}
                  onWindowMaterialChange={value => saveStablePreference('windowMaterial', value, () => window.shutdownApp.setWindowMaterial(value))}
                  onThemeChange={value => saveStablePreference('appTheme', value, () => window.shutdownApp.setAppTheme(value))}
                  onSleepRecoveryChange={recovery => saveStablePreference('sleepRecovery', recovery, () => window.shutdownApp.setSleepRecovery(recovery))}
                  onAutoStartChange={enabled => saveStablePreference('autoStart', enabled, () => window.shutdownApp.setAutoStart(enabled))}
                  onAutoStartSilentChange={silent => saveStablePreference('autoStartSilent', silent, () => window.shutdownApp.setAutoStartSilent(silent))}
                  updateControls={updates && {
                    checking: checkingUpdate,
                    status: updateStatus,
                    progress: updateProgress,
                    installError,
                    onCheck: () => void checkForUpdate(true),
                    onStartupChange: enabled => saveStablePreference('checkForUpdatesOnStartup', enabled, () => updates.setCheckOnStartup(enabled))
                  }}
                />
              ) : (
                <SchedulePanel
                  mode={mode}
                  duration={duration}
                  history={mode === 'countdown' ? snapshot?.preferences.countdownHistory : snapshot?.preferences.datetimeHistory}
                  presets={mode === 'countdown' ? snapshot?.preferences.countdownPresets : snapshot?.preferences.datetimePresets}
                  onCountdownEdit={async (edit: CountdownEdit) => {
                    const result = await call<Preferences>('edit_countdown', { edit })
                    if (result.ok) {
                      setPreferences(result.value)
                    }
                    return result
                  }}
                  onDurationSelect={changeDuration}
                  onScheduleOptionsSelect={selectScheduleOptions}
                  date={date}
                  now={now}
                  taskActive={taskActive}
                  executing={executing}
                  startedAt={activeTask?.task?.startedAt}
                  targetAt={targetAt}
                  choice={powerChoice}
                  onChoiceChange={selectPowerChoice}
                  capabilities={snapshot?.powerCapabilities}
                  taskAction={activeTask?.task?.action}
                  force={activeTask?.task?.force ?? false}
                  recoverySummary={describeSleepRecovery(activeTask?.task?.sleepRecovery, activeTask?.task?.force, activeTask?.task?.action)}
                  busy={busy}
                  ready={snapshot !== null}
                  onDurationChange={(key, value) => changeDuration({ ...duration, [key]: value })}
                  onDateChange={setDate}
                  skipWhenBusy={taskActive ? activeTask.task?.skipWhenBusy ?? false : skipWhenBusy}
                  onSkipWhenBusyChange={setSkipWhenBusy}
                  onStart={prepare}
                  onCancel={() => void perform(() => window.shutdownApp.cancel(), setTask)}
                />
              )}
            </div>
          </main>
        </div>
        <AppDialogs
          warningOpen={pending !== null}
          skipWhenBusy={pending?.skipWhenBusy ?? false}
          action={pending?.request.action}
          activeAction={powerLabel(activeTask?.task?.action, activeTask?.task?.force)}
          force={pending?.force ?? false}
          recoverySummary={describeSleepRecovery(snapshot?.preferences.sleepRecovery, pending?.force, pending?.request.action)}
          skip={skip}
          exit={exit}
          closePrompt={closePrompt}
          rememberClose={rememberClose}
          busy={busy}
          closing={closing}
          executing={executing}
          error={error}
          onSkipChange={setSkip}

          afterWarningClose={() => {
            if (focusSleepRecovery.current) {
              focusSleepRecovery.current = false
              requestAnimationFrame(() => sleepRecoveryHeadingRef.current?.focus())
            }
          }}

          onOpenSleepRecoverySettings={() => {
            focusSleepRecovery.current = true
            setPending(null)
            navigateTo('settings')
          }}

          onWarningCancel={() => {
            if (!busy) {
              setPending(null)
            }
          }}

          onWarningConfirm={() => {
            if (pending && !busy) {
              submit(pending.request, skip && !pending.force, pending.force, pending.skipWhenBusy)
            }
          }}

          onExitCancel={() => {
            if (!busy) {
              setExit(false)
            }
          }}

          onExitConfirm={() => {
            if (!busy) {
              void perform(async () => {
                await draftSave.current
                return window.shutdownApp.confirmExit()
              }, () => setExit(false))
            }
          }}

          onClosePromptCancel={() => {
            if (!closing) {
              setClosePrompt(null)
              setRememberClose(false)
            }
          }}

          onRememberCloseChange={setRememberClose}
          onWindowClose={(action, remember) => void requestWindowClose(action, remember)}
        />
        <Modal
          className="release-notes-selectable"
          title={`发现新版本 ${availableUpdate?.version ?? ''}`}
          open={availableUpdate !== null}
          okText="下载并安装"
          cancelText="稍后"
          okButtonProps={{ disabled: taskActive || snapshot === null }}
          onCancel={() => setAvailableUpdate(null)}
          onOk={() => void installUpdate()}
        >
          {updateNotes?.trim() && (
            <section aria-labelledby="update-notes-title" className="mb-4">
              <h3 id="update-notes-title" className="mb-1 font-semibold">更新内容</h3>
              <ReleaseNotes notes={updateNotes} />
            </section>
          )}
          <p>{taskActive ? '请在关机任务结束后再安装更新。' : '安装时 AutoShutdown 会退出，更新完成后会重新打开。'}</p>
        </Modal>
      </div>
    </ConfigProvider>
  )
}
