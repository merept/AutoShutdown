import { useState } from 'react'
import { CloseOutlined, PlusOutlined } from '@ant-design/icons'
import { Alert, Button, InputNumber, Popover, Select } from 'antd'
import type { CountdownEdit, HistoryEntry, RecentTask, Result, ScheduleRequest } from '../../../shared/contracts'
import HoverPopover from './HoverPopover'
import RemovableDurationButton from './RemovableDurationButton'
import { powerLabel } from '../utils/powerAction'
import { durationInSeconds, formatRemainingTime, type Duration } from '../utils/scheduleTime'

const emptyDuration: Duration = { hours: 0, minutes: 0, seconds: 0 }

export const durationFields = [
  { key: 'hours', label: '小时', shortLabel: '时' },
  { key: 'minutes', label: '分钟', shortLabel: '分' },
  { key: 'seconds', label: '秒', shortLabel: '秒' }
] as const

type SchedulePresetsProps = {
  mode: ScheduleRequest['mode']
  presets?: number[]
  history?: HistoryEntry[]
  ready: boolean
  onEdit: (edit: CountdownEdit) => Promise<Result<unknown>>
  onSelect: (seconds: number) => void
  onHistorySelect: (task: RecentTask) => boolean
}

export default function SchedulePresets({ mode, presets, history, ready, onEdit, onSelect, onHistorySelect }: SchedulePresetsProps) {
  const [presetOpen, setPresetOpen] = useState(false)
  const [presetDraft, setPresetDraft] = useState(emptyDuration)
  const [day, setDay] = useState(0)
  const [editing, setEditing] = useState(false)
  const [editError, setEditError] = useState('')
  const scheduled = mode === 'datetime'
  const modeLabel = scheduled ? '定时关机' : '倒计时'
  const presetEntries = scheduled
    ? (presets ?? [43200, 64800, 86400]).filter(seconds => seconds >= 0)
    : (presets ?? [1800, 3600, 7200]).filter(seconds => seconds > 0)
  const historyEntries = (history ?? [])
    .map(entry => typeof entry === 'number' ? { seconds: entry, task: null } : { seconds: entry.seconds, task: entry })
    .filter(({ seconds }) => scheduled ? seconds >= 0 : seconds > 0)

  function label(seconds: number) {
    if (scheduled) {
      const time = formatRemainingTime((seconds % 86400) * 1000, 0)
      const days = Math.floor(seconds / 86400)
      const dayLabel = days === 0 ? '今日' : days === 1 ? '明日' : `${days} 天后`
      return `${dayLabel} ${seconds % 60 === 0 ? time.slice(0, 5) : time}`
    }
    if (seconds % 3600 === 0) return `${seconds / 3600} 小时`
    if (seconds < 3600 && seconds % 60 === 0) return `${seconds / 60} 分钟`
    return formatRemainingTime(seconds * 1000, 0)
  }

  async function editCountdown(edit: CountdownEdit) {
    setEditing(true)
    setEditError('')
    try {
      const result = await onEdit(edit)
      if (!result.ok) {
        setEditError(result.error)
      } else if (edit.action === 'addPreset') {
        setPresetOpen(false)
      }
    } finally {
      setEditing(false)
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`${modeLabel}预设`}>
        <span className="text-xs text-(--muted-text)">预设</span>
        {presetEntries.map(seconds => (
          <RemovableDurationButton
            key={seconds}
            removeLabel={`删除预设 ${label(seconds)}`}
            disabled={editing || !ready}
            onSelect={() => onSelect(seconds)}
            onRemove={() => void editCountdown({ action: 'removePreset', mode, seconds })}
          >
            {label(seconds)}
          </RemovableDurationButton>
        ))}
        {presetEntries.length < 5 && (
          <Popover
            title={`新增${modeLabel}预设`}
            trigger="click"
            placement="bottomLeft"
            open={presetOpen}
            onOpenChange={open => {
              if (editing) return
              setPresetOpen(open)
              setEditError('')
              if (open) {
                setPresetDraft(emptyDuration)
                setDay(0)
              }
            }}
            content={(
              <form
                onSubmit={event => {
                  event.preventDefault()
                  if (editing) return
                  const seconds = durationInSeconds(presetDraft)
                  const validFields = Object.values(presetDraft)
                    .every(value => Number.isSafeInteger(value) && value >= 0)
                  if (!validFields || !Number.isSafeInteger(seconds)
                    || (scheduled ? presetDraft.hours > 23 : seconds <= 0)
                    || presetDraft.minutes > 59 || presetDraft.seconds > 59) {
                    setEditError(scheduled ? '请输入有效的预设时间' : '请输入有效的预设时长')
                    return
                  }
                  void editCountdown({ action: 'addPreset', mode, seconds: seconds + day * 86400 })
                }}
              >
                <div className="mb-3 flex gap-2">
                  {scheduled && (
                    <div className="flex flex-col gap-1 text-xs">
                      <span>日期</span>
                      <Select<number>
                        className="w-[72px]"
                        size="small"
                        aria-label="预设日期"
                        options={[{ label: '今日', value: 0 }, { label: '明日', value: 1 }]}
                        value={day}
                        onChange={setDay}
                        getPopupContainer={trigger => trigger.parentElement!}
                      />
                    </div>
                  )}
                  {durationFields.map(({ key, label, shortLabel }) => (
                    <label className="flex flex-col gap-1 text-xs" key={key}>
                      {scheduled ? shortLabel : label}
                      <InputNumber
                        className="w-16"
                        size="small"
                        min={0}
                        max={key === 'hours' ? (scheduled ? 23 : undefined) : 59}
                        precision={0}
                        aria-label={`预设${scheduled ? shortLabel : label}`}
                        value={presetDraft[key]}
                        onChange={value => setPresetDraft(current => ({ ...current, [key]: value ?? 0 }))}
                      />
                    </label>
                  ))}
                </div>
                {editError && (
                  <div className="mb-3">
                    <Alert type="error" title={editError} />
                  </div>
                )}
                <Button size="small" type="primary" htmlType="submit" loading={editing}>保存预设</Button>
              </form>
            )}
          >
            <Button size="small" aria-label="添加预设" icon={<PlusOutlined />} disabled={!ready || editing} />
          </Popover>
        )}
      </div>
      {historyEntries.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`${modeLabel}历史`}>
          <span className="shrink-0 text-xs text-(--muted-text)">最近使用</span>
          {historyEntries.map(({ seconds, task }) => (
            <RemovableDurationButton
              key={seconds}
              details={task ? (
                <>
                  <div>{powerLabel(task.action, task.force)}</div>
                  {task.skipWhenBusy && <div>全屏时跳过</div>}
                </>
              ) : undefined}
              removeLabel={`删除历史 ${scheduled ? label(seconds) : formatRemainingTime(seconds * 1000, 0)}`}
              disabled={editing || !ready}
              onSelect={() => {
                if (!task || onHistorySelect(task)) {
                  onSelect(seconds)
                }
              }}
              onRemove={() => void editCountdown({ action: 'removeHistory', mode, seconds })}
            >
              {scheduled ? label(seconds) : formatRemainingTime(seconds * 1000, 0)}
            </RemovableDurationButton>
          ))}
          <HoverPopover content="清空最近使用">
            <Button
              size="small"
              type="text"
              danger
              style={{ width: 20, minWidth: 20, height: 20, padding: 0 }}
              aria-label="清空最近使用"
              icon={<CloseOutlined style={{ fontSize: 10 }} />}
              disabled={editing || !ready}
              onClick={() => void editCountdown({ action: 'clearHistory', mode })}
            />
          </HoverPopover>
        </div>
      )}
      {!presetOpen && editError && <Alert type="error" title={editError} />}
    </div>
  )
}
