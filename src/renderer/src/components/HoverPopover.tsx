import { Popover, type PopoverProps } from 'antd'

export default function HoverPopover({ children, content, placement, align, trigger = 'hover' }: Pick<PopoverProps, 'children' | 'content' | 'placement' | 'align' | 'trigger'>) {
  return (
    <Popover content={content} open={content == null ? false : undefined} placement={placement} align={align} trigger={trigger} mouseLeaveDelay={0} classNames={{ root: 'hover-popover' }}>
      {children}
    </Popover>
  )
}
