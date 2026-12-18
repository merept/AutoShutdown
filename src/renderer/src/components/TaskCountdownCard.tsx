import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import RemainingTime from './RemainingTime'
import { formatShutdownTime } from '../utils/scheduleTime'

type TaskCountdownCardProps = {
  actionLabel: string
  now: number
  startedAt?: number
  targetAt?: number
  executing?: boolean
  header?: ReactNode
  children: ReactNode
}

export default function TaskCountdownCard({
  actionLabel, now, startedAt, targetAt, executing, header, children
}: TaskCountdownCardProps) {
  const remaining = targetAt == null ? 0 : Math.max(0, targetAt - now)
  const duration = startedAt == null || targetAt == null ? 0 : targetAt - startedAt
  const progress = !executing && duration > 0 ? Math.min(100, (remaining / duration) * 100) : 0
  const urgency = targetAt == null ? 0 : (1 - Math.min(1, remaining / 60_000)) * 100
  const nearDeadline = targetAt != null && remaining <= 60_000
  const finalPhase = remaining <= 30_000
  const progressBar = useRef<HTMLProgressElement>(null)
  const wasNearDeadline = useRef(nearDeadline)

  useLayoutEffect(() => {
    const enteringWarning = nearDeadline && !wasNearDeadline.current
    wasNearDeadline.current = nearDeadline
    const bar = progressBar.current
    if (!bar || !enteringWarning || finalPhase || matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const styles = getComputedStyle(bar)
    const blue = styles.getPropertyValue('--accent-text').trim()
    const orange = styles.getPropertyValue('--task-progress-orange').trim()
    const reshape = bar.animate(
      [{ transform: 'scaleY(1)' }, { transform: 'scaleY(.25)' }, { transform: 'scaleY(1)' }],
      { duration: 220, easing: 'ease-in-out' }
    )
    const recolor = bar.animate(
      [{ color: blue, easing: 'steps(1, end)' }, { color: orange }, { color: orange }],
      { duration: 220 }
    )
    return () => {
      reshape.cancel()
      recolor.cancel()
    }
  }, [nearDeadline, finalPhase])

  return (
    <div className="time-card running-task" style={{ '--task-urgency': `${urgency}%` } as CSSProperties}>
      {header}
      <div className="running-task-time">
        <div className="text-xs text-(--muted-text)">
          {executing ? `请等待 Windows 完成${actionLabel}` : `距离${actionLabel}还有`}
        </div>
        <div className="countdown running-task-countdown text-(--accent-text)">
          {executing ? `正在${actionLabel}` : targetAt != null ? <RemainingTime targetAt={targetAt} now={now} /> : '00:00:00'}
        </div>
        {targetAt != null && (
          <div className="text-sm text-(--secondary-text)">预计执行 <span className="ml-1">{formatShutdownTime(targetAt)}</span></div>
        )}
      </div>
      {children}
      <progress ref={progressBar} className="running-task-progress" data-near-deadline={nearDeadline}
        max={100} value={progress} aria-label="任务剩余进度" />
    </div>
  )
}
