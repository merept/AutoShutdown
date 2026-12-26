import { CopyOutlined, ExportOutlined } from '@ant-design/icons'
import { invoke } from '@tauri-apps/api/core'
import { Button, QRCode, Typography } from 'antd'
import { useEffect, useState } from 'react'
import HoverPopover from '@/components/common/HoverPopover'

export default function RemotePairingCode({ pin, onError }: { pin: string; onError: (message: string) => void }) {
  const [link, setLink] = useState('')
  const [copied, setCopied] = useState('')

  useEffect(() => {
    let active = true
    void invoke<string>('remote_pairing_link', { pin }).then(url => {
      if (active) {
        setLink(url)
      }
    }).catch(() => {
      if (active) {
        onError('无法生成配对链接。')
      }
    })
    return () => {
      active = false
    }
  }, [onError, pin])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(''), 1800)
    return () => clearTimeout(timer)
  }, [copied])

  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(message)
    } catch {
      onError('无法复制到剪贴板。')
    }
  }

  return (
    <div className="remote-pin">
      <Typography.Text type="secondary">配对 PIN · 两分钟内有效</Typography.Text>
      <div className="remote-pin-actions">
        <HoverPopover content="点击复制 PIN">
          <button className="remote-pin-value" type="button" aria-label={`复制 PIN ${pin}`}
            onClick={() => void copy(pin, '已复制 PIN')}>{pin}</button>
        </HoverPopover>
        <HoverPopover content="打开配对链接">
          <Button type="text" size="small" icon={<ExportOutlined />} aria-label="打开配对链接" disabled={!link}
            onClick={() => void invoke('remote_pairing_link', { pin, open: true })
              .catch(() => onError('无法打开配对链接。'))} />
        </HoverPopover>
        <HoverPopover content="复制配对链接">
          <Button type="text" size="small" icon={<CopyOutlined />} aria-label="复制配对链接" disabled={!link}
            onClick={() => void copy(link, '已复制配对链接')} />
        </HoverPopover>
      </div>
      {link && (
        <div className="remote-pin-qr">
          <QRCode type="svg" value={link} size={128} bgColor="#fff" color="#111" bordered={false} />
        </div>
      )}
      <Typography.Text type="secondary" role="status">{copied || (link && '手机扫码发起配对')}</Typography.Text>
    </div>
  )
}
