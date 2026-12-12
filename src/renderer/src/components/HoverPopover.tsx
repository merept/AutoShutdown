import { Popover, type PopoverProps } from 'antd'

export default function HoverPopover({ children, content, placement, align }: Pick<PopoverProps, 'children' | 'content' | 'placement' | 'align'>) {
  return (
    <Popover content={content} placement={placement} align={align} trigger="hover" mouseLeaveDelay={0} classNames={{ root: 'hover-popover' }}>
      {children}
    </Popover>
  )
}
