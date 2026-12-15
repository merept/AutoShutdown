import { describe, expect, it } from 'vitest'
import { formatRemainingTime } from '../src/renderer/src/utils/scheduleTime'

describe('formatRemainingTime', () => {
  const day = 86_400_000

  it.each([
    [3_661_000, '01:01:01'],
    [11 * day + 9_491_000, '11 天 02:38:11'],
    [364 * day, '364 天 00:00:00'],
    [365 * day, '1 年 0 天 00:00:00'],
    [377 * day, '1 年 12 天 00:00:00'],
  ])('formats %s milliseconds as %s', (remaining, expected) => {
    expect(formatRemainingTime(remaining, 0)).toBe(expected)
  })
})
