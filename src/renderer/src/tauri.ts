import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { AppSnapshot, Result, ShutdownAppAPI } from '../../shared/contracts'

export async function call<T>(command: string, args?: Record<string, unknown>): Promise<Result<T>> {
  try {
    return { ok: true, value: await invoke<T>(command, args) }
  } catch (error) {
    return { ok: false, error: typeof error === 'string' ? error : '操作失败，请重试' }
  }
}

export function createTauriAPI(): ShutdownAppAPI {
  const subscriptions = new Set<Promise<unknown>>()

  function subscribe<T>(event: string, listener: (payload: T) => void) {
    const registration = listen<T>(event, ({ payload }) => listener(payload))
    subscriptions.add(registration)

    void registration.then(() => subscriptions.delete(registration), () => {
    })

    return () => {
      subscriptions.delete(registration)

      void registration.then(dispose => dispose(), () => {
      })
    }
  }

  return {
    updates: {
      check: () => call('check_for_update'),
      install: (version, onProgress) => call('install_update', { version, onProgress: new Channel(onProgress) }),
      setCheckOnStartup: enabled => call('set_check_for_updates_on_startup', { enabled })
    },

    async getSnapshot() {
      await Promise.all(subscriptions)
      return call('snapshot')
    },

    start: (request, skipWarning, force = false, skipWhenBusy = false) => call('start', { request, skipWarning, force, skipWhenBusy, action: request.action }),
    cancel: () => call('cancel'),
    restoreWarning: () => call('restore_warning'),
    setCloseBehavior: behavior => call('set_close_behavior', { behavior }),
    setSidebarMode: mode => call('set_sidebar_mode', { mode }),
    setAcrylicOpacity: opacity => call('set_acrylic_opacity', { opacity }),
    setWindowMaterial: material => call('set_window_material', { material }),
    setAppTheme: theme => call('set_app_theme', { theme }),
    setSleepRecovery: recovery => call('set_sleep_recovery', { recovery }),
    setAutoStart: enabled => call('set_auto_start', { enabled }),
    setAutoStartSilent: silent => call('set_auto_start_silent', { silent }),
    windowAction: action => call('window_action', { action }),
    closeWindow: action => call('close_window', { action }),
    confirmExit: () => call('confirm_exit'),
    onSnapshot: listener => subscribe<AppSnapshot>('app:snapshot-changed', listener),
    onExitRequested: listener => subscribe<null>('app:exit-requested', listener),
    onWindowCloseRequested: listener => subscribe<null>('app:window-close-requested', listener)
  }
}
