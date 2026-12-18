import { Popover } from 'antd'
import type { HoverPopoverProps } from '@/types/common'

export default function HoverPopover({
  children,
  content,
  placement,
  align,
  trigger = 'hover'
}: HoverPopoverProps) {
  return (
    <Popover
      content={content}
      open={content == null ? false : undefined}
      placement={placement}
      align={align}
      trigger={trigger}
      mouseLeaveDelay={0}
      classNames={{ root: 'hover-popover' }}
    >
      {children}
    </Popover>
  )
}
