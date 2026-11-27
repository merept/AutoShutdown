import { app, BrowserWindow, Tray, Menu, ipcMain, powerMonitor, Notification, dialog, session } from 'electron'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createScheduler } from './scheduler'
import { createShutdownExecutor } from './shutdown'
import { createPreferenceStore, defaultPreferences, isAppTheme, isCloseBehavior } from './preferences'
import { createStartHandler, isTrustedSender } from './ipc'
import type { AppSnapshot, WindowCloseResult } from '../shared/contracts'

const here = dirname(fileURLToPath(import.meta.url))
let win: BrowserWindow
let tray: Tray | undefined
let quitting = false
let hiddenOnce = false
let exitPending = false
let pendingWindowExit: string | undefined
let prefs = { ...defaultPreferences }
const store = createPreferenceStore(join(app.getPath('userData'), 'preferences.json'))
const rendererFile = join(here, '../renderer/index.html')
const pageURL = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  ? new URL(process.env.ELECTRON_RENDERER_URL).href : pathToFileURL(rendererFile).href
const icon = app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(here, '../../resources/icon.ico')
const scheduler = createScheduler({ shutdown: createShutdownExecutor(app.isPackaged), onChange: () => publish() })

function snapshot(): AppSnapshot {
  return { task: scheduler.snapshot(), preferences: { ...prefs }, window: { maximized: win.isMaximized() } }
}
function publish() {
  if (!win || win.isDestroyed()) return
  win.webContents.send('app:snapshot-changed', snapshot())
  updateTray()
}
function showWindow() { if (win.isMinimized()) win.restore(); win.show(); win.focus() }
function quit() { quitting = true; scheduler.dispose(); tray?.destroy(); app.quit() }
function requestExit() {
  const status = scheduler.snapshot().status
  if (status === 'running' || status === 'executing') {
    exitPending = true; showWindow(); win.webContents.send('app:exit-requested')
  } else quit()
}
function updateTray() {
  if (!tray) return
  const value = scheduler.snapshot()
  const text = value.task ? `关机时间：${new Date(value.task.targetAt).toLocaleString('zh-CN', { hour12: false })}` : '当前没有关机任务'
  tray.setToolTip(`AutoShutdown · ${text}`)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: text, enabled: false }, { type: 'separator' },
    { label: '打开主窗口', click: showWindow },
    { label: '取消关机任务', enabled: value.status === 'running', click: () => scheduler.cancel() },
    { type: 'separator' }, { label: '退出软件', click: requestExit }
  ]))
}
function hideWindow() {
  if (!tray) throw new Error('系统托盘不可用，窗口将保持打开。')
  win.hide()
  if (!prefs.trayHintSeen && !hiddenOnce) {
    hiddenOnce = true
    new Notification({ title: 'AutoShutdown 仍在运行', body: '关机任务会继续运行，双击托盘图标可打开窗口。', icon }).show()
    void store.update({ trayHintSeen: true }).then(value => { prefs = value; publish() }).catch(console.error)
  }
}

function closeWindow(action: unknown): WindowCloseResult {
  const choice = action === 'request' ? prefs.closeBehavior : action
  if (choice === 'ask' && action === 'request') return 'ask'
  if (choice === 'tray') { pendingWindowExit = undefined; hideWindow(); return 'done' }
  if (choice !== 'exit' && choice !== 'confirmExit') throw new Error('关闭窗口选项无效')
  const { status, task } = scheduler.snapshot()
  if ((status === 'running' || status === 'executing') && task) {
    if (choice !== 'confirmExit' || pendingWindowExit !== task.id) {
      pendingWindowExit = task.id
      return 'confirmExit'
    }
    if (status === 'executing') throw new Error('已提交关机请求，无法再取消。')
    scheduler.cancel()
  }
  if (choice === 'confirmExit' && !pendingWindowExit) throw new Error('没有待确认的关闭请求')
  pendingWindowExit = undefined
  quitting = true
  scheduler.dispose()
  setImmediate(quit)
  return 'done'
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) showWindow() })
  app.whenReady().then(async () => {
    app.setAppUserModelId('com.merept.autoshutdown')
    prefs = await store.read()
    const devOrigin = new URL(pageURL).origin
    const csp = app.isPackaged
      ? "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'"
      : `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${devOrigin} ${devOrigin.replace('http:', 'ws:')}; object-src 'none'; base-uri 'none'; frame-src 'none'`
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } }))
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    win = new BrowserWindow({ width: 760, height: 720, minWidth: 640, minHeight: 640, frame: false, show: false,
      backgroundColor: '#F5F5F5', icon, autoHideMenuBar: true,
      webPreferences: { preload: join(here, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } })
    Menu.setApplicationMenu(null)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event, url) => { if (url !== pageURL) event.preventDefault() })
    win.once('ready-to-show', () => win.show())
    win.on('close', event => { if (!quitting) { event.preventDefault(); win.webContents.send('app:window-close-requested') } })
    win.on('maximize', publish); win.on('unmaximize', publish)
    try { tray = new Tray(icon); tray.on('double-click', showWindow); updateTray() }
    catch (error) { dialog.showErrorBox('托盘创建失败', String(error)) }
    const start = createStartHandler(scheduler, async patch => {
      try { prefs = await store.update(patch) }
      catch { throw new Error('无法保存提醒偏好，任务未启动。请检查用户数据目录权限。') }
      publish()
    })
    function handle(channel: string, callback: (...args: any[]) => unknown) {
      ipcMain.handle(channel, async (event, ...args) => {
        if (!isTrustedSender(event, win.webContents, pageURL)) return { ok: false, error: '拒绝非预期页面请求' }
        try { return { ok: true, value: await callback(...args) } }
        catch (error) { return { ok: false, error: error instanceof Error ? error.message : '操作失败，请重试' } }
      })
    }
    handle('app:snapshot', snapshot)
    handle('task:start', start)
    handle('task:cancel', () => scheduler.cancel())
    handle('preferences:restore-warning', async () => { prefs = await store.update({ skipWarning: false }); publish(); return prefs })
    handle('preferences:close-behavior', async behavior => {
      if (!isCloseBehavior(behavior)) throw new Error('关闭窗口选项无效')
      prefs = await store.update({ closeBehavior: behavior }); publish(); return prefs
    })
    handle('preferences:app-theme', async theme => {
      if (!isAppTheme(theme)) throw new Error('应用主题选项无效')
      prefs = await store.update({ appTheme: theme }); publish(); return prefs
    })
    handle('window:close', closeWindow)
    handle('window:action', action => {
      if (action === 'minimize') win.minimize()
      else if (action === 'toggleMaximize') win.isMaximized() ? win.unmaximize() : win.maximize()
      else throw new Error('窗口操作无效')
      return { maximized: win.isMaximized() }
    })
    handle('app:confirm-exit', () => {
      if (!exitPending) throw new Error('没有待确认的退出请求')
      scheduler.cancel(); exitPending = false
      setImmediate(quit)
      return null
    })
    powerMonitor.on('suspend', () => scheduler.suspend())
    powerMonitor.on('resume', () => scheduler.resume())
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) await win.loadURL(pageURL)
    else await win.loadFile(rendererFile)
  }).catch(error => { dialog.showErrorBox('启动失败', String(error)); quit() })
  app.on('before-quit', () => { quitting = true; scheduler.dispose() })
  app.on('activate', () => { if (win) showWindow() })
}
