import { contextBridge, ipcRenderer } from 'electron'
import type { ShutdownAppAPI, AppSnapshot } from '../shared/contracts'
const api: ShutdownAppAPI = {
  getSnapshot: () => ipcRenderer.invoke('app:snapshot'),
  start: (request, skip) => ipcRenderer.invoke('task:start', request, skip),
  cancel: () => ipcRenderer.invoke('task:cancel'),
  restoreWarning: () => ipcRenderer.invoke('preferences:restore-warning'),
  windowAction: action => ipcRenderer.invoke('window:action', action),
  confirmExit: () => ipcRenderer.invoke('app:confirm-exit'),
  onSnapshot(listener) {
    const handler = (_event: Electron.IpcRendererEvent, value: AppSnapshot) => listener(value)
    ipcRenderer.on('app:snapshot-changed', handler)
    return () => ipcRenderer.removeListener('app:snapshot-changed', handler)
  },
  onExitRequested(listener) {
    const handler = () => listener()
    ipcRenderer.on('app:exit-requested', handler)
    return () => ipcRenderer.removeListener('app:exit-requested', handler)
  }
}
contextBridge.exposeInMainWorld('shutdownApp', api)
