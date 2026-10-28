import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, DatePicker, InputNumber, Modal, Segmented, Tag } from 'antd'
import { ClockCircleOutlined, PoweroffOutlined, SafetyOutlined, InfoCircleOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import type { Dayjs } from 'dayjs'
import type { AppSnapshot, ScheduleRequest, Result, TaskSnapshot } from '../../shared/contracts'
import TitleBar from './TitleBar'

function remaining(targetAt: number, now: number) {
  const total = Math.max(0, Math.ceil((targetAt - now) / 1000))
  const days = Math.floor(total / 86400)
  return `${days ? `${days}天 ` : ''}${[Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map(v => String(v).padStart(2, '0')).join(':')}`
}
const formatTime = (value: number) => dayjs(value).format('YYYY年M月D日 HH:mm:ss')

export default function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [mode, setMode] = useState<'countdown' | 'datetime'>('countdown')
  const [duration, setDuration] = useState({ hours: 0, minutes: 30, seconds: 0 })
  const [date, setDate] = useState<Dayjs | null>(null)
  const [pending, setPending] = useState<ScheduleRequest | null>(null)
  const [skip, setSkip] = useState(false)
  const [exit, setExit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    let active = true, received = false
    const api = window.shutdownApp
    if (!api) { setError('请通过桌面应用打开此页面'); return }
    const off = api.onSnapshot(value => { if (active) { received = true; setSnapshot(value) } })
    const offExit = api.onExitRequested(() => { if (active) setExit(true) })
    void api.getSnapshot().then(result => {
      if (!active || received) return
      if (result.ok) setSnapshot(result.value); else setError(result.error)
    }).catch(() => { if (active) setError('无法读取任务状态，请重新打开软件') })
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => { active = false; off(); offExit(); clearInterval(timer) }
  }, [])

  async function perform<T>(operation: () => Promise<Result<T>>, success: (value: T) => void) {
    setBusy(true); setError(null)
    try { const result = await operation(); if (result.ok) success(result.value); else setError(result.error) }
    catch { setError('操作失败，请重试') }
    finally { setBusy(false) }
  }
  const setTask = (task: TaskSnapshot) => setSnapshot(value => value ? { ...value, task } : value)
  function submit(request: ScheduleRequest, skipWarning: boolean) {
    void perform(() => window.shutdownApp.start(request, skipWarning), task => {
      setTask(task); setPending(null)
      setSnapshot(value => value ? { ...value, preferences: { ...value.preferences, skipWarning } } : value)
    })
  }
  function prepare() {
    setError(null)
    if (mode === 'countdown' && (!Object.values(duration).every(v => Number.isSafeInteger(v) && v >= 0)
      || duration.hours * 3600 + duration.minutes * 60 + duration.seconds <= 0)) {
      setError('请设置大于零的倒计时时长'); return
    }
    if (mode === 'datetime' && (!date?.isValid() || date.valueOf() <= Date.now())) {
      setError('请选择晚于当前时间的关机日期和时间'); return
    }
    const request: ScheduleRequest = mode === 'countdown' ? { mode, ...duration } : { mode, targetAt: date!.valueOf() }
    if (snapshot?.preferences.skipWarning) submit(request, true)
    else { setSkip(false); setPending(request) }
  }
  const activeTask = snapshot?.task
  const running = activeTask?.status === 'running'
  const executing = activeTask?.status === 'executing'
  const targetAt = activeTask?.task?.targetAt
  const preview = mode === 'countdown' ? now + (duration.hours * 3600 + duration.minutes * 60 + duration.seconds) * 1000 : date?.valueOf()

  return <div className="app-shell flex min-h-screen flex-col">
    <TitleBar state={snapshot?.window ?? { maximized: false }} onError={setError} />
    <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col px-8 pb-5 pt-7">
      <div className="mb-6 flex items-start justify-between">
        <div><div className="mb-1 text-xs font-medium tracking-[0.2em] text-[#8c8c8c]">简单设定 · 安心离开</div><h1 className="m-0 text-[28px] font-semibold tracking-tight">自动关机</h1><p className="mb-0 mt-2 text-sm text-[#8c8c8c]">为电脑安排一个休息时间。</p></div>
        <div className="hero-icon"><ClockCircleOutlined /></div>
      </div>
      {error && <Alert className="mb-4" type="error" showIcon title={error} closable afterClose={() => setError(null)} />}
      {(activeTask?.status === 'error' || activeTask?.status === 'missed') && <Alert className="mb-4" type="warning" showIcon title={activeTask.message} />}
      <section className="main-card rounded-2xl border border-[#e5e5e5] bg-white p-6">
        {running || executing ? <>
          <div className="flex items-center justify-between"><span className="text-sm font-medium">{executing ? '正在请求关机' : '关机任务已启动'}</span><Tag color="blue">{executing ? '执行中' : '计时中'}</Tag></div>
          <div className="py-7 text-center"><div className="text-xs text-[#8c8c8c]">{executing ? '请等待 Windows 完成关机' : '距离关机还有'}</div><div className="countdown mt-3 text-[52px] font-semibold tracking-tight text-[#1677ff]">{executing ? '正在关机' : remaining(targetAt!, now)}</div><div className="mt-2 text-sm text-[#595959]">{targetAt && formatTime(targetAt)}</div></div>
          <Alert type="warning" showIcon title="到时将强制关机，请保存工作" />
          <Button className="mt-5" block size="large" aria-label="取消关机任务" disabled={executing || busy} loading={busy} onClick={() => void perform(() => window.shutdownApp.cancel(), setTask)}>取消关机任务</Button>
        </> : <>
          <Segmented block size="large" value={mode} options={[{ label: '倒计时关机', value: 'countdown' }, { label: '定时关机', value: 'datetime' }]} onChange={value => setMode(value as typeof mode)} />
          <div className="pb-5 pt-6">
            <div className="mb-3 text-sm font-medium">{mode === 'countdown' ? '设置倒计时时长' : '设置关机日期和时间'}</div>
            {mode === 'countdown' ? <div className="grid grid-cols-3 gap-4">{(['hours', 'minutes', 'seconds'] as const).map((key, i) => <div key={key}>
              <InputNumber className="time-input" aria-label={['小时', '分钟', '秒'][i]} size="large" min={0} max={key === 'hours' ? undefined : 59} precision={0} value={duration[key]} onChange={value => setDuration(old => ({ ...old, [key]: value ?? 0 }))} />
              <div className="mt-2 text-center text-xs text-[#8c8c8c]">{['小时', '分钟', '秒'][i]}</div>
            </div>)}</div> : <><DatePicker className="w-full" size="large" aria-label="关机日期和时间" showTime={{ format: 'HH:mm:ss' }} format="YYYY-MM-DD HH:mm:ss" value={date} onChange={setDate} placeholder="选择关机日期和时间" /><div className="mt-2 text-xs text-[#8c8c8c]">按电脑当前本地时区设置</div></>}
          </div>
          <div className="mb-5 flex items-center gap-2 rounded-lg bg-[#f7f8fa] px-3 py-3 text-xs text-[#8c8c8c]"><ClockCircleOutlined /><span>预计关机 <span className="ml-1 text-[#595959]">{preview && Number.isFinite(new Date(preview).getTime()) ? formatTime(preview) : '请先选择时间'}</span></span></div>
          <Button type="primary" size="large" block aria-label="开始关机任务" icon={<PoweroffOutlined />} loading={busy} disabled={!snapshot} onClick={prepare}>开始关机任务</Button>
          <div className="mt-3 text-center text-xs text-[#8c8c8c]">一次设置一个任务，开始后可随时取消</div>
        </>}
      </section>
      <div className="mt-4 flex items-start gap-2 px-1 text-xs leading-5 text-[#8c8c8c]"><SafetyOutlined className="mt-1" /><span>关闭窗口后，任务会在系统托盘继续运行。<br />到时将强制关闭电脑，未保存内容可能丢失。</span></div>
      <footer className="mt-auto flex items-center justify-between pt-6 text-xs text-[#b0b0b0]"><span className="flex items-center gap-1.5"><InfoCircleOutlined />仅本机运行</span><Button type="link" size="small" className="restore-button" disabled={busy || !snapshot?.preferences.skipWarning} onClick={() => void perform(() => window.shutdownApp.restoreWarning(), preferences => setSnapshot(value => value ? { ...value, preferences } : value))}>恢复关机提醒</Button></footer>
    </main>
    <Modal title="强制关机提醒" open={pending !== null} okText="确认并开始" cancelText="返回修改" confirmLoading={busy} closable={!busy} mask={{ closable: !busy }} keyboard={!busy} cancelButtonProps={{ disabled: busy }} onCancel={() => { if (!busy) setPending(null) }} onOk={() => { if (pending && !busy) submit(pending, skip) }}>
      <p className="leading-7">到达设定时间后，电脑将强制关闭，未保存的文档及其他内容可能丢失，请提前保存。</p>
      {error && <Alert type="error" showIcon title={error} className="mb-3" />}
      <Checkbox checked={skip} disabled={busy} onChange={event => setSkip(event.target.checked)}>不再提示</Checkbox>
    </Modal>
    <Modal title="退出软件" open={exit} okText="取消任务并退出" cancelText="继续运行" confirmLoading={busy} cancelButtonProps={{ disabled: busy }} closable={!busy} mask={{ closable: !busy }} keyboard={!busy} onCancel={() => { if (!busy) setExit(false) }} onOk={() => { if (!busy) void perform(() => window.shutdownApp.confirmExit(), () => setExit(false)) }}>
      <p>退出将取消当前关机任务，确定退出软件吗？</p>
      {error && <Alert type="error" title={error} showIcon />}
    </Modal>
  </div>
}
