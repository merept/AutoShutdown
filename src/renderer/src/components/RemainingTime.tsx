import { remainingTimeParts } from '../utils/scheduleTime'

export default function RemainingTime({ targetAt, now }: { targetAt: number; now: number }) {
  const { years, days, clock } = remainingTimeParts(targetAt, now)

  return (
    <span className="remaining-time">
      {years > 0 && <span>{years}<span className="remaining-time-unit">年</span></span>}
      {(years > 0 || days > 0) && <span>{days}<span className="remaining-time-unit">天</span></span>}
      <span>{clock}</span>
    </span>
  )
}
