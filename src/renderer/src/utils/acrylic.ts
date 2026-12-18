import type { CSSProperties } from 'react'

export function acrylicStyle(opacity?: number | null): CSSProperties | undefined {
  if (opacity == null) return undefined
  return { '--acrylic-opacity': `${opacity}%` } as CSSProperties
}
