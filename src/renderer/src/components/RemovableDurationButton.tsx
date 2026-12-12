import type { ReactNode } from 'react'
import { CloseOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import HoverPopover from './HoverPopover'

type RemovableDurationButtonProps = {
  children: ReactNode
  details?: ReactNode
  removeLabel: string
  disabled: boolean
  onSelect: () => void
  onRemove: () => void
}

export default function RemovableDurationButton({
  children, details, removeLabel, disabled, onSelect, onRemove
}: RemovableDurationButtonProps) {
  const button = <Button size="small" onClick={onSelect}>{children}</Button>
  return (
    <span className="removable-duration">
      {details ? <HoverPopover content={details}>{button}</HoverPopover> : button}
      <HoverPopover content={removeLabel}>
        <button
          className="remove-duration"
          type="button"
          aria-label={removeLabel}
          disabled={disabled}
          onClick={onRemove}
        >
          <CloseOutlined />
        </button>
      </HoverPopover>
    </span>
  )
}
