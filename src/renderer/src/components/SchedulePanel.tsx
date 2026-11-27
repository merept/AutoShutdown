import { ClockCircleOutlined, PoweroffOutlined, SafetyOutlined } from '@ant-design/icons'
import { Alert, Button, DatePicker, InputNumber, Tag } from 'antd'
import type { Dayjs } from 'dayjs'
import type { ScheduleRequest } from '../../../shared/contracts'
import { durationInSeconds, formatRemainingTime, formatShutdownTime, type Duration } from '../utils/scheduleTime'

const durationFields = [
  { key: 'hours', label: '小时' },
  { key: 'minutes', label: '分钟' },
  { key: 'seconds', label: '秒' }
] as const

type SchedulePanelProps = {
  mode: ScheduleRequest['mode']
  duration: Duration
  date: Dayjs | null
  now: number
  taskActive: boolean
  executing: boolean
  targetAt?: number
  busy: boolean
  ready: boolean
  onDurationChange: (key: keyof Duration, value: number) => void
  onDateChange: (value: Dayjs | null) => void
  onStart: () => void
  onCancel: () => void
}

export default function SchedulePanel({
  mode, duration, date, now, taskActive, executing, targetAt, busy, ready,
  onDurationChange, onDateChange, onStart, onCancel
}: SchedulePanelProps) {
  const preview = mode === 'countdown'
    ? now + durationInSeconds(duration) * 1000
    : date?.valueOf()

  return (
    <>
      {taskActive ? (
        <section key="task" className="mode-panel">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{executing ? '正在请求关机' : '关机任务已启动'}</span>
            <Tag color="blue">{executing ? '执行中' : '计时中'}</Tag>
          </div>
          <div className="time-card my-4 py-7 text-center">
            <div className="text-xs text-(--muted-text)">{executing ? '请等待 Windows 完成关机' : '距离关机还有'}</div>
            <div className="countdown mt-3 text-[52px] font-semibold tracking-tight text-(--accent-text)">
              {executing ? '正在关机' : formatRemainingTime(targetAt!, now)}
            </div>
            <div className="mt-2 text-sm text-(--secondary-text)">{targetAt && formatShutdownTime(targetAt)}</div>
          </div>
          <Alert type="warning" showIcon title="到时将强制关机，请保存工作" />
          <Button
            className="mt-5"
            block
            size="large"
            aria-label="取消关机任务"
            disabled={executing || busy}
            loading={busy}
            onClick={onCancel}
          >
            取消关机任务
          </Button>
        </section>
      ) : (
        <section key={mode} className="mode-panel">
          <div className="pb-5">
            <div className="mb-3 text-sm font-medium">
              {mode === 'countdown' ? '设置倒计时时长' : '设置关机日期和时间'}
            </div>
            {mode === 'countdown' ? (
              <div className="grid grid-cols-3 gap-4">
                {durationFields.map(({ key, label }) => (
                  <div className="time-card pb-3" key={key}>
                    <InputNumber
                      className="time-input"
                      variant="borderless"
                      aria-label={label}
                      size="large"
                      min={0}
                      max={key === 'hours' ? undefined : 59}
                      precision={0}
                      value={duration[key]}
                      onChange={value => onDurationChange(key, value ?? 0)}
                    />
                    <div className="text-center text-xs text-(--muted-text)">{label}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="time-card px-2 py-1">
                <DatePicker
                  className="w-full"
                  variant="borderless"
                  size="large"
                  aria-label="关机日期和时间"
                  showTime={{ format: 'HH:mm:ss' }}
                  format="YYYY-MM-DD HH:mm:ss"
                  value={date}
                  onChange={onDateChange}
                  placeholder="选择关机日期和时间"
                />
              </div>
            )}
          </div>
          <div className="mb-5 flex items-center gap-2 text-xs text-(--muted-text)">
            <ClockCircleOutlined />
            <span>
              预计关机{' '}
              <span className="ml-1 text-(--secondary-text)">
                {preview && Number.isFinite(new Date(preview).getTime()) ? formatShutdownTime(preview) : '请先选择时间'}
              </span>
            </span>
          </div>
          <Button
            type="primary"
            size="large"
            block
            aria-label="开始关机任务"
            icon={<PoweroffOutlined />}
            loading={busy}
            disabled={!ready}
            onClick={onStart}
          >
            开始关机任务
          </Button>
        </section>
      )}
      <div className="mt-4 flex items-start gap-2 px-1 text-xs leading-5 text-(--hint-text)">
        <SafetyOutlined className="mt-1" />
        <span>
          最小化到托盘后，关机任务会继续运行。
          <br />
          到时将强制关闭电脑，未保存内容可能丢失。
        </span>
      </div>
    </>
  )
}
