import React from 'react'
import ReactDOM from 'react-dom/client'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import App from '@/App'
import ReminderWindow from '@/windows/reminder/ReminderWindow'
import RemoteControlPanel from '@/windows/remote-control/RemoteControlPanel'
import RemoteControlService from '@/windows/remote-control/RemoteControlService'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { isTauri } from '@tauri-apps/api/core'
import { createTauriAPI } from '@/tauri'
import { openInputContextMenu } from '@/utils/input-context-menu'
import '@/styles/style.css'

document.addEventListener('contextmenu', openInputContextMenu, { capture: true })
document.addEventListener('selectstart', event => {
  const target = event.target instanceof Element
    ? event.target
    : event.target instanceof Node ? event.target.parentElement : null
  if (!target?.closest('input, textarea, .release-notes-selectable')) {
    event.preventDefault()
  }
}, { capture: true })

if (isTauri()) {
  window.shutdownApp = createTauriAPI()
}
dayjs.locale('zh-cn')

function DesktopWindow() {
  return <RemoteControlService>{remoteConnection => <App remoteConnection={remoteConnection} />}</RemoteControlService>
}

const label = isTauri() ? getCurrentWebviewWindow().label : 'main'
const WindowContent = label === 'shutdown-reminder' ? ReminderWindow
  : label === 'remote-control' ? RemoteControlPanel : isTauri() ? DesktopWindow : App
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <WindowContent />
  </React.StrictMode>
)
