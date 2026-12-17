import React from 'react'
import ReactDOM from 'react-dom/client'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import App from './App'
import ReminderWindow from './ReminderWindow'
import RemoteControlPanel from './components/RemoteControlPanel'
import RemoteControlService from './RemoteControlService'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { isTauri } from '@tauri-apps/api/core'
import { createTauriAPI } from './tauri'
import './style.css'
if (isTauri()) {
  window.shutdownApp = createTauriAPI()
}
dayjs.locale('zh-cn')
const label = isTauri() ? getCurrentWebviewWindow().label : 'main'
const WindowContent = label === 'shutdown-reminder' ? ReminderWindow
  : import.meta.env.DEV && label === 'remote-control' ? RemoteControlPanel : App
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <WindowContent />
    {import.meta.env.DEV && isTauri() && label === 'main' && <RemoteControlService />}
  </React.StrictMode>
)
