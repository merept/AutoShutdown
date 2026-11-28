import { Button, Checkbox, Radio, Select } from 'antd'
import type { AppTheme, CloseBehavior, Preferences } from '../../../shared/contracts'
import { author, version } from '../../../../package.json'

const themeOptions: { label: string; value: AppTheme }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]

const closeOptions: { label: string; value: CloseBehavior }[] = [
  { label: '每次都询问', value: 'ask' },
  { label: '最小化到托盘', value: 'tray' },
  { label: '退出“自动关机”', value: 'exit' }
]

type SettingsPanelProps = {
  preferences?: Preferences
  busy: boolean
  closeBehaviorDraft: CloseBehavior | null
  onRestoreWarning: () => void
  onCloseBehaviorChange: (value: CloseBehavior) => void
  onThemeChange: (value: AppTheme) => void
  updateControls?: {
    checking: boolean
    status: string | null
    onCheck: () => void
    onStartupChange: (enabled: boolean) => void
  }
}

export default function SettingsPanel({
  preferences,
  busy,
  closeBehaviorDraft,
  onRestoreWarning,
  onCloseBehaviorChange,
  onThemeChange,
  updateControls
}: SettingsPanelProps) {
  return (
    <section className="mode-panel settings-panel" aria-labelledby="settings-title">
      <h1 id="settings-title">设置</h1>
      <div className="settings-row flex items-center justify-between gap-4">
        <div>
          <h2>关机提醒</h2>
          <p>{preferences?.skipWarning ? '强制关机提醒已关闭。' : '启动任务前显示强制关机提醒。'}</p>
        </div>
        <Button disabled={busy || !preferences?.skipWarning} onClick={onRestoreWarning}>
          恢复关机提醒
        </Button>
      </div>
      <div className="settings-row">
        <h2 id="close-behavior-title">关闭窗口时</h2>
        <div className="settings-options">
          <Radio.Group
            aria-labelledby="close-behavior-title"
            className="flex flex-wrap gap-y-2"
            options={closeOptions}
            disabled={!preferences}
            value={closeBehaviorDraft ?? preferences?.closeBehavior ?? 'ask'}
            onChange={event => onCloseBehaviorChange(event.target.value)}
          />
        </div>
      </div>
      <div className="settings-row">
        <div className="flex items-center justify-between gap-4">
          <label className="theme-label" htmlFor="app-theme">应用主题</label>
          <Select<AppTheme>
            id="app-theme"
            className="theme-select"
            disabled={!preferences || busy}
            value={preferences?.appTheme ?? 'system'}
            options={themeOptions}
            onChange={onThemeChange}
          />
        </div>
      </div>
      <div className="settings-row">
        <h2>本机数据</h2>
        <p>设置和关机任务均保留在这台电脑上。</p>
      </div>
      <div className="settings-row">
        <h2>关于</h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="settings-version">版本 {(import.meta.env.DEV && import.meta.env.VITE_MOCK_UPDATE_VERSION) || version}</span>
          {updateControls && (
            <>
              <Button size="small" loading={updateControls.checking} onClick={updateControls.onCheck}>
                检查更新
              </Button>
              <Checkbox
                checked={preferences?.checkForUpdatesOnStartup ?? false}
                disabled={!preferences || busy}
                onChange={event => updateControls.onStartupChange(event.target.checked)}
              >
                每次启动时检查更新
              </Checkbox>
            </>
          )}
        </div>
        {updateControls?.status && <p role="status">{updateControls.status}</p>}
        <p>© {new Date().getFullYear()} {author}</p>
      </div>
    </section>
  )
}
