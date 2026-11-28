import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, ConfigProvider, Modal, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import type { Dayjs } from 'dayjs'
import type { AppSnapshot, AvailableUpdate, CloseBehavior, Preferences, Result, ScheduleRequest, TaskSnapshot, WindowCloseAction } from '../../shared/contracts'
import AppDialogs from './components/AppDialogs'
import SchedulePanel from './components/SchedulePanel'
import SettingsPanel from './components/SettingsPanel'
import Sidebar from './components/Sidebar'
import TitleBar from './components/TitleBar'
import { durationInSeconds, type Duration } from './utils/scheduleTime'

const colorScheme = '(prefers-color-scheme: dark)'

export default function App() {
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
  const [settings, showSettings] = useState(false)
  const [duration, setDuration] = useState<Duration>({ hours: 0, minutes: 30, seconds: 0 })
  const [date, setDate] = useState<Dayjs | null>(null)
  const [pending, setPending] = useState<ScheduleRequest | null>(null)
  const [skip, setSkip] = useState(false)
  const [exit, setExit] = useState(false)
  const [closePrompt, setClosePrompt] = useState<'ask' | 'confirmExit' | null>(null)
  const [rememberClose, setRememberClose] = useState(false)
  const [closeBehaviorDraft, setCloseBehaviorDraft] = useState<CloseBehavior | null>(null)
  const closePreferenceWrite = useRef(Promise.resolve())
  const closePreferenceRevision = useRef(0)
  const [closing, setClosing] = useState(false)
  const closeInFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const updates = window.shutdownApp?.updates
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null)
  const [updateStatus, setUpdateStatus] = useState<string | null>(null)
  const [installingUpdate, setInstallingUpdate] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)
  const startupCheckHandled = useRef(false)

  const checkForUpdate = useCallback(async (manual: boolean) => {
    if (!updates) return
    setCheckingUpdate(true)
    if (manual) {
      setUpdateStatus(null)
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
    setBusy(true)
    setError(null)
    try {
      const result = await operation()
      if (result.ok) {
        success(result.value)
      } else {
        setError(result.error)
      }
    } catch {
      setError('操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const setTask = (task: TaskSnapshot) => setSnapshot(value => value ? { ...value, task } : value)
  const setPreferences = (preferences: Preferences) => setSnapshot(value => value ? { ...value, preferences } : value)

  function changeCloseBehavior(behavior: CloseBehavior) {
    const revision = ++closePreferenceRevision.current
    setCloseBehaviorDraft(behavior)
    setError(null)

    closePreferenceWrite.current = closePreferenceWrite.current.then(async () => {
      try {
        const result = await window.shutdownApp.setCloseBehavior(behavior)
        if (result.ok) {
          setPreferences(result.value)
        } else if (revision === closePreferenceRevision.current) {
          setError(result.error)
        }
      } catch {
        if (revision === closePreferenceRevision.current) {
          setError('保存关闭窗口选项失败，请重试')
        }
      } finally {
        if (revision === closePreferenceRevision.current) {
          setCloseBehaviorDraft(null)
        }
      }
    })
  }

  function submit(request: ScheduleRequest, skipWarning: boolean) {
    void perform(() => window.shutdownApp.start(request, skipWarning), task => {
      setTask(task)
      setPending(null)
      setSnapshot(value => value ? { ...value, preferences: { ...value.preferences, skipWarning } } : value)
    })
  }

  function prepare() {
    setError(null)
    if (mode === 'countdown' && (!Object.values(duration).every(v => Number.isSafeInteger(v) && v >= 0)
      || durationInSeconds(duration) <= 0)) {
      setError('请设置大于零的倒计时时长')
      return
    }
    if (mode === 'datetime' && (!date?.isValid() || date.valueOf() <= Date.now())) {
      setError('请选择晚于当前时间的关机日期和时间')
      return
    }
    const request: ScheduleRequest = mode === 'countdown' ? { mode, ...duration } : { mode, targetAt: date!.valueOf() }
    if (snapshot?.preferences.skipWarning) {
      submit(request, true)
    } else {
      setSkip(false)
      setPending(request)
    }
  }

  const activeTask = snapshot?.task
  const running = activeTask?.status === 'running'
  const executing = activeTask?.status === 'executing'
  const taskActive = running || executing
  const selectedMode = taskActive ? activeTask.task?.mode ?? mode : mode
  const targetAt = activeTask?.task?.targetAt
  const selectedTheme = snapshot?.preferences.appTheme ?? 'system'
  const dark = selectedTheme === 'system' ? systemDark : selectedTheme === 'dark'
  const updateNotes = availableUpdate?.notes?.trim()

  async function installUpdate() {
    if (!updates || !availableUpdate || taskActive || installingUpdate) return
    setInstallingUpdate(true)
    setInstallError(null)
    try {
      const result = await updates.install(availableUpdate.version)
      if (result.ok) {
        setAvailableUpdate(null)
      } else {
        setInstallError(result.error)
      }
    } catch {
      setInstallError('安装更新失败，请稍后重试。')
    } finally {
      setInstallingUpdate(false)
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
      <div className="app-shell flex min-h-screen flex-col" data-app-theme={dark ? 'dark' : 'light'}>
        <TitleBar
          state={snapshot?.window ?? { maximized: false }}
          onError={setError}
          onClose={() => void requestWindowClose('request')}
        />
        <div className="app-layout">
          <Sidebar
            mode={selectedMode}
            settings={settings}
            busy={busy}
            taskActive={taskActive}

            onModeChange={value => {
              setMode(value)
              showSettings(false)
            }}

            onSettings={() => showSettings(true)}
          />
          <main className="app-main">
            <div className="main-content mx-auto flex w-full max-w-[740px] flex-col">
              {error && <Alert type="error" showIcon title={error} closable afterClose={() => setError(null)} />}
              {(activeTask?.status === 'error' || activeTask?.status === 'missed') && (
                <Alert type="warning" showIcon title={activeTask.message} />
              )}
              {settings ? (
                <SettingsPanel
                  preferences={snapshot?.preferences}
                  busy={busy}
                  closeBehaviorDraft={closeBehaviorDraft}
                  onRestoreWarning={() => void perform(() => window.shutdownApp.restoreWarning(), setPreferences)}
                  onCloseBehaviorChange={changeCloseBehavior}
                  onThemeChange={value => void perform(() => window.shutdownApp.setAppTheme(value), setPreferences)}
                  updateControls={updates && {
                    checking: checkingUpdate,
                    status: updateStatus,
                    onCheck: () => void checkForUpdate(true),
                    onStartupChange: enabled => void perform(() => updates.setCheckOnStartup(enabled), setPreferences)
                  }}
                />
              ) : (
                <SchedulePanel
                  mode={mode}
                  duration={duration}
                  date={date}
                  now={now}
                  taskActive={taskActive}
                  executing={executing}
                  targetAt={targetAt}
                  busy={busy}
                  ready={snapshot !== null}
                  onDurationChange={(key, value) => setDuration(old => ({ ...old, [key]: value }))}
                  onDateChange={setDate}
                  onStart={prepare}
                  onCancel={() => void perform(() => window.shutdownApp.cancel(), setTask)}
                />
              )}
            </div>
          </main>
        </div>
        <AppDialogs
          warningOpen={pending !== null}
          skip={skip}
          exit={exit}
          closePrompt={closePrompt}
          rememberClose={rememberClose}
          busy={busy}
          closing={closing}
          executing={executing}
          error={error}
          onSkipChange={setSkip}

          onWarningCancel={() => {
            if (!busy) {
              setPending(null)
            }
          }}

          onWarningConfirm={() => {
            if (pending && !busy) {
              submit(pending, skip)
            }
          }}

          onExitCancel={() => {
            if (!busy) {
              setExit(false)
            }
          }}

          onExitConfirm={() => {
            if (!busy) {
              void perform(() => window.shutdownApp.confirmExit(), () => setExit(false))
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
          title={`发现新版本 ${availableUpdate?.version ?? ''}`}
          open={availableUpdate !== null}
          okText="下载并安装"
          cancelText="稍后"
          confirmLoading={installingUpdate}
          okButtonProps={{ disabled: taskActive || snapshot === null }}
          cancelButtonProps={{ disabled: installingUpdate }}
          closable={!installingUpdate}
          keyboard={!installingUpdate}
          mask={{ closable: !installingUpdate }}

          onCancel={() => {
            if (!installingUpdate) {
              setAvailableUpdate(null)
            }
          }}

          onOk={() => void installUpdate()}
        >
          {updateNotes && (
            <section aria-labelledby="update-notes-title" className="mb-4">
              <h3 id="update-notes-title" className="mb-1 font-semibold">更新内容</h3>
              <p tabIndex={0} className="max-h-56 overflow-y-auto whitespace-pre-wrap wrap-anywhere">{updateNotes}</p>
            </section>
          )}
          <p>{taskActive ? '请在关机任务结束后再安装更新。' : '安装时 AutoShutdown 会退出，更新完成后会重新打开。'}</p>
          {installError && <Alert type="error" showIcon title={installError} />}
        </Modal>
      </div>
    </ConfigProvider>
  )
}
