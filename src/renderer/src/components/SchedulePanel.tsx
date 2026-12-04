import { ClockCircleOutlined, CloseOutlined, EllipsisOutlined, ExclamationCircleOutlined, PoweroffOutlined, SafetyOutlined } from '@ant-design/icons'
import { Alert, Button, Checkbox, DatePicker, Dropdown, InputNumber, Space, Tag } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import SchedulePresets, { durationFields } from './SchedulePresets'
import type { CountdownEdit, Result, ScheduleRequest } from '../../../shared/contracts'
import { durationInSeconds, formatRemainingTime, formatShutdownTime, type Duration } from '../utils/scheduleTime'

type SchedulePanelProps = {
  mode: ScheduleRequest['mode']
  duration: Duration
  history?: number[]
  presets?: number[]
  onCountdownEdit: (edit: CountdownEdit) => Promise<Result<unknown>>
  onDurationSelect: (value: Duration) => void
  date: Dayjs | null
  now: number
  taskActive: boolean
  executing: boolean
  targetAt?: number
  busy: boolean
  ready: boolean
  onDurationChange: (key: keyof Duration, value: number) => void
  onDateChange: (value: Dayjs | null) => void
  force: boolean
  recoverySummary: string
  skipWhenBusy: boolean
  onSkipWhenBusyChange: (enabled: boolean) => void
  onStart: (force: boolean) => void
  onCancel: () => void
}

export default function SchedulePanel({
  mode, duration, date, now, taskActive, executing, targetAt, busy, ready, force, recoverySummary,
  skipWhenBusy, onSkipWhenBusyChange, onDurationChange, onDateChange, onStart, onCancel, history, presets, onCountdownEdit, onDurationSelect
}: SchedulePanelProps) {
  const shutdown = force ? '强制关机' : '关机'
  const preview = mode === 'countdown'
    ? now + durationInSeconds(duration) * 1000
    : date?.valueOf()

  function selectPreset(seconds: number) {
    if (mode === 'datetime') {
      const localDate = new Date()
      localDate.setDate(localDate.getDate() + Math.floor(seconds / 86400))
      localDate.setHours(Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60, 0)
      onDateChange(dayjs(localDate))
      return
    }
    onDurationSelect({
      hours: Math.floor(seconds / 3600),
      minutes: Math.floor(seconds / 60) % 60,
      seconds: seconds % 60
    })
  }

  return (
    <>
      {taskActive ? (
        <section key="task" className="mode-panel">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{executing ? `正在请求${shutdown}` : `${shutdown}任务已启动`}</span>
            <Tag color={force ? 'red' : 'blue'}>{executing ? '执行中' : '计时中'}</Tag>
          </div>
          <div className="time-card my-4 py-7 text-center">
            <div className="text-xs text-(--muted-text)">{executing ? '请等待 Windows 完成关机' : `距离${shutdown}还有`}</div>
            <div className="countdown mt-3 text-[52px] font-semibold tracking-tight text-(--accent-text)">
              {executing ? `正在${shutdown}` : formatRemainingTime(targetAt!, now)}
            </div>
            <div className="mt-2 text-sm text-(--secondary-text)">{targetAt && formatShutdownTime(targetAt)}</div>
          </div>
          <Alert type="warning" showIcon title={force ? '到时将强制关机，请保存工作' : '到时会请求 Windows 关机，请保存工作'} />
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
                  <div className="time-card duration-card relative pb-3" key={key}>
                    <button
                      type="button"
                      className="remove-duration"
                      aria-label={`清空${label}`}
                      title={`清空${label}`}
                      onClick={() => onDurationChange(key, 0)}
                    >
                      <CloseOutlined />
                    </button>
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
            <SchedulePresets
              key={mode}
              mode={mode}
              presets={presets}
              history={history}
              ready={ready}
              onEdit={onCountdownEdit}
              onSelect={selectPreset}
            />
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
          <div className="mb-4">
            <Checkbox
              checked={skipWhenBusy}
              disabled={!ready || busy}
              onChange={event => onSkipWhenBusyChange(event.target.checked)}
            >
              全屏或演示时跳过关机
            </Checkbox>
          </div>
          <Space.Compact block>
            <Button
              className="grow"
              type="primary"
              size="large"
              aria-label="开始关机任务"
              icon={<PoweroffOutlined style={{ display: 'inline-flex', alignItems: 'center', verticalAlign: 'middle' }} />}
              loading={busy}
              disabled={!ready}
              onClick={() => onStart(false)}
            >
              开始关机任务
            </Button>
            <Dropdown
              disabled={!ready || busy}
              trigger={['click']}
              placement="bottomRight"
              menu={{
                items: [{ key: 'force', label: '开始强制关机任务', danger: true }],
                onClick: () => onStart(true)
              }}
            >
              <Button type="primary" size="large" disabled={!ready || busy} aria-label="更多关机选项" icon={<EllipsisOutlined />} />
            </Dropdown>
          </Space.Compact>
        </section>
      )}
      <div className="mt-4 flex items-start gap-2 px-1 text-xs leading-5 text-(--hint-text)">
        <SafetyOutlined className="mt-1" />
        <span>
          最小化到托盘后，关机任务会继续运行。
          <br />
          到时会自动关闭电脑，未保存内容可能丢失
        </span>
      </div>
      {taskActive && (
        <div className="mt-2 flex items-start gap-2 px-1 text-xs leading-5 text-(--hint-text)">
          <ExclamationCircleOutlined className="mt-1" />
          <span>
            {recoverySummary}
            {skipWhenBusy && (
              <>
                <br />
                全屏或演示时跳过关机
              </>
            )}
          </span>
        </div>
      )}
    </>
  )
}
