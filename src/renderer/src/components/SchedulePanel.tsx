import {
  ClockCircleOutlined, CloseOutlined, EllipsisOutlined, ExclamationCircleOutlined,
  MoonOutlined, PoweroffOutlined, RedoOutlined, ReloadOutlined, SafetyOutlined, ThunderboltOutlined
} from '@ant-design/icons'
import { Alert, Button, Checkbox, DatePicker, Dropdown, InputNumber, Tag } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { useState } from 'react'
import HoverPopover from './HoverPopover'
import RemainingTime from './RemainingTime'
import SchedulePresets, { durationFields } from './SchedulePresets'
import { powerChoices, powerLabel, supportsPowerAction, type PowerChoice } from '../utils/powerAction'
import type { AppSnapshot, PowerAction, CountdownEdit, HistoryEntry, SavedSchedule, Result, ScheduleRequest } from '../../../shared/contracts'
import { durationInSeconds, formatShutdownTime, type Duration } from '../utils/scheduleTime'

const powerIcons = {
  shutdown: PoweroffOutlined,
  restart: ReloadOutlined,
  sleep: MoonOutlined,
  hibernate: ClockCircleOutlined,
  forceShutdown: ThunderboltOutlined,
  forceRestart: RedoOutlined
} satisfies Record<PowerChoice, typeof PoweroffOutlined>

type SchedulePanelProps = {
  mode: ScheduleRequest['mode']
  duration: Duration
  history?: HistoryEntry[]
  presets?: SavedSchedule[]
  onCountdownEdit: (edit: CountdownEdit) => Promise<Result<unknown>>
  onDurationSelect: (value: Duration) => void
  onScheduleOptionsSelect: (task: SavedSchedule) => boolean
  date: Dayjs | null
  now: number
  taskActive: boolean
  executing: boolean
  startedAt?: number
  targetAt?: number
  busy: boolean
  ready: boolean
  onDurationChange: (key: keyof Duration, value: number) => void
  onDateChange: (value: Dayjs | null) => void
  choice: PowerChoice
  onChoiceChange: (choice: PowerChoice) => void
  capabilities: AppSnapshot['powerCapabilities']
  taskAction?: PowerAction
  force: boolean
  recoverySummary: string
  skipWhenBusy: boolean
  onSkipWhenBusyChange: (enabled: boolean) => void
  onStart: () => void
  onCancel: () => void
}

export default function SchedulePanel({
  mode, duration, date, now, taskActive, executing, startedAt, targetAt, busy, ready, force, recoverySummary, choice, onChoiceChange, capabilities, taskAction,
  skipWhenBusy, onSkipWhenBusyChange, onDurationChange, onDateChange, onStart, onCancel, history, presets, onCountdownEdit, onDurationSelect, onScheduleOptionsSelect
}: SchedulePanelProps) {
  const [optionsOpen, setOptionsOpen] = useState(false)
  const selected = powerChoices[choice]
  const SelectedIcon = powerIcons[choice]
  const action = taskActive ? taskAction : selected.action
  const shutdown = powerLabel(action, taskActive ? force : selected.force)
  const suspends = action === 'sleep' || action === 'hibernate'
  const options = (Object.keys(powerChoices) as PowerChoice[]).filter(key => key !== choice).map(key => {
    const { action, force } = powerChoices[key]
    const disabled = !supportsPowerAction(action, capabilities)
    const label = powerLabel(action, force)
    const Icon = powerIcons[key]
    return { key, label: disabled ? `${label}（设备不可用）` : label, icon: <Icon aria-hidden />, danger: force, disabled }
  })
  const preview = mode === 'countdown'
    ? now + durationInSeconds(duration) * 1000
    : date?.valueOf()
  const remainingPercent = !executing && startedAt != null && targetAt != null && targetAt > startedAt
    ? Math.min(100, Math.max(0, (targetAt - now) / (targetAt - startedAt) * 100))
    : 0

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
        <section key="task" className="mode-panel schedule-panel" aria-labelledby="running-task-title">
          <div className="time-card running-task">
            <div className="running-task-header">
              <h2 id="running-task-title">{executing ? `正在请求${shutdown}` : `${shutdown}任务已启动`}</h2>
              <Tag color={force ? 'red' : 'blue'}>{executing ? '执行中' : '计时中'}</Tag>
            </div>
            <div className="running-task-time">
              <div className="text-xs text-(--muted-text)">{executing ? `请等待 Windows 完成${shutdown}` : `距离${shutdown}还有`}</div>
              <div className="countdown running-task-countdown text-(--accent-text)">
                {executing ? `正在${shutdown}` : <RemainingTime targetAt={targetAt!} now={now} />}
              </div>
              {targetAt != null && (
                <div className="text-sm text-(--secondary-text)">预计执行 <span className="ml-1">{formatShutdownTime(targetAt)}</span></div>
              )}
            </div>
            <Alert type="warning" showIcon title={suspends ? `到时电脑将进入${shutdown}状态` : `到时将${shutdown}，请保存工作`} />
            <progress className="running-task-progress" max={100} value={remainingPercent} aria-label="任务剩余进度" />
          </div>
          <Button
            className="running-task-cancel"
            block
            size="large"
            disabled={executing || busy}
            loading={busy}
            onClick={onCancel}
          >
            取消{shutdown}任务
          </Button>
        </section>
      ) : (
        <section key={mode} className="mode-panel schedule-panel">
          <div className="pb-5">
            <div className="mb-3 text-sm font-medium">
              {mode === 'countdown' ? '设置倒计时时长' : '设置关机日期和时间'}
            </div>
            {mode === 'countdown' ? (
              <div className="duration-grid">
                {durationFields.map(({ key, label }) => (
                  <div className="time-card duration-card relative pb-3" key={key}>
                    <HoverPopover content={`清空${label}`}>
                      <button
                        type="button"
                        className="remove-duration"
                        aria-label={`清空${label}`}
                        onClick={() => onDurationChange(key, 0)}
                      >
                        <CloseOutlined />
                      </button>
                    </HoverPopover>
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
              onScheduleOptionsSelect={onScheduleOptionsSelect}
              capabilities={capabilities}
            />
          </div>
          <div className="mb-5 flex items-center gap-2 text-xs text-(--muted-text)">
            <ClockCircleOutlined />
            <span>
              预计{shutdown}{' '}
              <span className="ml-1 text-(--secondary-text)">
                {preview && Number.isFinite(new Date(preview).getTime()) ? formatShutdownTime(preview) : '请先选择时间'}
              </span>
            </span>
          </div>
          <div className="schedule-actions">
            <Button
              className="schedule-start"
              type="primary"
              size="large"
              danger={selected.force}
              aria-label={`开始${shutdown}任务`}
              icon={<SelectedIcon aria-hidden style={{ display: 'inline-flex', alignItems: 'center', verticalAlign: 'middle' }} />}
              loading={busy}
              disabled={!ready}
              onClick={onStart}
            >
              开始{shutdown}任务
            </Button>
            <Dropdown
              disabled={!ready || busy}
              open={optionsOpen}
              onOpenChange={(open, { source }) => {
                if (source === 'trigger') {
                  setOptionsOpen(open)
                }
              }}
              trigger={['click']}
              placement="bottomRight"
              menu={{
                items: [
                  ...options.filter(option => !option.danger),
                  { key: 'force-divider', type: 'divider', className: 'power-action-divider' },
                  ...options.filter(option => option.danger),
                  { key: 'skip-divider', type: 'divider', className: 'power-action-divider' },
                  {
                    key: 'skipWhenBusy',
                    label: (
                      <Checkbox
                        checked={skipWhenBusy}
                        disabled={!ready || busy}
                        onClick={event => event.stopPropagation()}
                        onChange={event => onSkipWhenBusyChange(event.target.checked)}
                      >
                        全屏时跳过{shutdown}
                      </Checkbox>
                    )
                  }
                ],
                onClick: ({ key }) => {
                  if (key === 'skipWhenBusy') {
                    onSkipWhenBusyChange(!skipWhenBusy)
                  } else {
                    onChoiceChange(key as PowerChoice)
                    setOptionsOpen(false)
                  }
                }
              }}
            >
              <Button
                type="default"
                size="large"
                disabled={!ready || busy}
                aria-label="更多关机选项"
                aria-haspopup="menu"
                aria-expanded={optionsOpen}
                icon={<EllipsisOutlined />}
              />
            </Dropdown>
          </div>
        </section>
      )}
      <div className="mt-4 flex items-start gap-2 px-1 text-xs leading-5 text-(--hint-text)">
        <SafetyOutlined className="mt-1" />
        <span>
          最小化到托盘后，{shutdown}任务会继续运行。
          {!taskActive && (
            <>
              <br />
              {suspends ? `到时电脑将进入${shutdown}状态` : `到时会自动${shutdown}，未保存内容可能丢失`}
            </>
          )}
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
                全屏时跳过{shutdown}
              </>
            )}
          </span>
        </div>
      )}
    </>
  )
}
