import type { ReactNode } from 'react'
import { CloseOutlined } from '@ant-design/icons'
import { Button } from 'antd'

type RemovableDurationButtonProps = {
  children: ReactNode
  removeLabel: string
  disabled: boolean
  onSelect: () => void
  onRemove: () => void
}

export default function RemovableDurationButton({
  children, removeLabel, disabled, onSelect, onRemove
}: RemovableDurationButtonProps) {
  return (
    <span className="removable-duration">
      <Button size="small" onClick={onSelect}>{children}</Button>
      <button
        className="remove-duration"
        type="button"
        aria-label={removeLabel}
        title={removeLabel}
        disabled={disabled}
        onClick={onRemove}
      >
        <CloseOutlined />
      </button>
    </span>
  )
}
