import React from 'react'
import ReactDOM from 'react-dom/client'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import App from './App'
import './style.css'
dayjs.locale('zh-cn')
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><ConfigProvider locale={zhCN} theme={{ token: {
    colorPrimary: '#1677FF', colorText: '#262626', colorTextSecondary: '#8C8C8C',
    colorBorder: '#E5E5E5', borderRadius: 10, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
  } }}><App /></ConfigProvider></React.StrictMode>
)
