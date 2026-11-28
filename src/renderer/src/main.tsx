import React from 'react'
import ReactDOM from 'react-dom/client'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import App from './App'
import ReminderWindow from './ReminderWindow'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { isTauri } from '@tauri-apps/api/core'
import { createTauriAPI } from './tauri'
import './style.css'
if (isTauri()) {
  window.shutdownApp = createTauriAPI()
}
dayjs.locale('zh-cn')
const reminder = isTauri() && getCurrentWebviewWindow().label === 'shutdown-reminder'
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{reminder ? <ReminderWindow /> : <App />}</React.StrictMode>
)
