import { Alert, theme, type AlertRef } from 'antd'
import { useLayoutEffect, useRef } from 'react'

type PageAlertProps = {
  type: 'error' | 'warning'
  title: string
  afterClose?: () => void
}

export default function PageAlert({ type, title, afterClose }: PageAlertProps) {
  const alert = useRef<AlertRef>(null)
  const entry = useRef<Animation | null>(null)
  const { token } = theme.useToken()

  useLayoutEffect(() => {
    const element = alert.current?.nativeElement
    if (!element?.animate || !token.motion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const { paddingTop, paddingBottom, marginBottom } = getComputedStyle(element)
    const animation = element.animate([
      { maxHeight: `${element.offsetHeight}px`, paddingTop, paddingBottom, marginBottom, opacity: 1, overflow: 'hidden' },
      { maxHeight: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px', opacity: 0, overflow: 'hidden' }
    ], {
      duration: Number.parseFloat(token.motionDurationSlow) * 1000,
      easing: token.motionEaseInOutCirc,
      direction: 'reverse'
    })
    entry.current = animation
    return () => animation.cancel()
  }, [token.motion, token.motionDurationSlow, token.motionEaseInOutCirc])

  return (
    <Alert
      ref={alert}
      className="page-alert"
      type={type}
      showIcon
      title={title}
      closable={Boolean(afterClose)}
      onClose={() => entry.current?.cancel()}
      afterClose={afterClose}
    />
  )
}
