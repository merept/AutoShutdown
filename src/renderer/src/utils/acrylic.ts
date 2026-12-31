import { useLayoutEffect } from 'react'

export function useAcrylicOpacity(opacity?: number | null) {
  useLayoutEffect(() => {
    if (opacity == null) return

    // Ant Design popups and the input context menu are mounted outside the app shell.
    const rootStyle = document.documentElement.style
    rootStyle.setProperty('--acrylic-opacity', `${opacity}%`)
    return () => {
      rootStyle.removeProperty('--acrylic-opacity')
    }
  }, [opacity])
}
