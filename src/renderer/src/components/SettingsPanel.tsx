import { Alert, Button, Checkbox, Input, Modal, Progress, Radio, Select, Slider } from 'antd'
import { useState, type Ref } from 'react'
import type { AppTheme, CloseBehavior, Preferences, SleepRecovery, UpdateProgress, WindowMaterial } from '../../../shared/contracts'
import { author, version } from '../../../../package.json'
import releaseNotes from '../../../../RELEASE.md?raw'
import ReleaseNotes from './ReleaseNotes'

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
  sleepRecoveryHeadingRef: Ref<HTMLHeadingElement>
  onOpenLogs?: () => void
  onRestoreWarning: () => void
  onCloseBehaviorChange: (value: CloseBehavior) => void
  acrylicOpacity: number
  onOpacityPreview: (value: number | null) => void
  onOpacitySave: (value: number) => void
  onWindowMaterialChange: (value: WindowMaterial) => void
  onThemeChange: (value: AppTheme) => void
  onSleepRecoveryChange: (value: SleepRecovery) => void
  updateControls?: {
    checking: boolean
    status: string | null
    progress: UpdateProgress | null
    installError: string | null
    onCheck: () => void
    onStartupChange: (enabled: boolean) => void
  }
}

export default function SettingsPanel({
  preferences,
  busy,
  closeBehaviorDraft,
  sleepRecoveryHeadingRef,
  onRestoreWarning,
  onCloseBehaviorChange,
  acrylicOpacity,
  onOpacityPreview,
  onOpacitySave,
  onWindowMaterialChange,
  onThemeChange,
  onSleepRecoveryChange,
  updateControls, onOpenLogs
}: SettingsPanelProps) {
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false)
  const progress = updateControls?.progress
  const percent = progress?.stage === 'installing' ? 100 : progress?.percent ?? undefined
  return (
    <section className="mode-panel settings-panel" aria-labelledby="settings-title">
      <h1 id="settings-title">设置</h1>
      <div className="settings-row flex items-center justify-between gap-4">
        <div>
          <h2>关机提醒</h2>
          <p>{preferences?.skipWarning ? '普通关机确认已关闭。强制关机始终需要确认。' : '启动普通关机和强制关机任务前均会要求确认。'}</p>
        </div>
        <Button disabled={busy || !preferences?.skipWarning} onClick={onRestoreWarning}>
          恢复关机提醒
        </Button>
      </div>
      <div className="settings-row">
        <h2 id="sleep-recovery-title" tabIndex={-1} ref={sleepRecoveryHeadingRef}>睡眠期间错过任务时</h2>
        <p className="sleep-recovery-hint">设置从下一次启动任务起生效。</p>
        <Radio.Group
          aria-labelledby="sleep-recovery-title"
          className="flex flex-wrap items-center gap-y-2"
          disabled={!preferences || busy}
          value={preferences?.sleepRecovery.mode ?? 'cancel'}
          onChange={event => {
            if (preferences) {
              onSleepRecoveryChange({ ...preferences.sleepRecovery, mode: event.target.value })
            }
          }}
        >
          <Radio value="cancel">取消任务</Radio>
          <Radio value="immediate">恢复后立即执行</Radio>
          <div className="inline-flex items-center gap-2 text-sm">
            <Radio value="delay" aria-label="恢复后延迟执行" className="sleep-recovery-delay-radio">恢复后延迟</Radio>
            <RecoveryMinutes
              key={preferences?.sleepRecovery.delayMinutes}
              minutes={preferences?.sleepRecovery.delayMinutes ?? 5}
              busy={busy}
              active={preferences?.sleepRecovery.mode === 'delay'}
              onSave={delayMinutes => onSleepRecoveryChange({ mode: 'delay', delayMinutes })}
            />
          </div>
        </Radio.Group>
        {preferences?.sleepRecovery.mode === 'immediate' && (
          <p>系统恢复后即执行，锁屏期间也可能关机。</p>
        )}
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
      <section className="settings-row" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">外观</h2>
        <div className="appearance-options">
          <div className="appearance-option">
            <label htmlFor="app-theme">应用主题</label>
            <Select<AppTheme>
              id="app-theme"
              disabled={!preferences || busy}
              value={preferences?.appTheme ?? 'system'}
              options={themeOptions}
              onChange={onThemeChange}
            />
          </div>
          <div className="appearance-option">
            <label htmlFor="window-material">窗口材质</label>
            <Select<WindowMaterial>
              id="window-material"
              disabled={!preferences || busy}
              value={preferences?.windowMaterial ?? 'solid'}
              options={[
                { value: 'solid', label: '纯色' },
                { value: 'acrylic', label: '亚克力' }
              ]}
              onChange={onWindowMaterialChange}
            />
          </div>
          {preferences?.windowMaterial === 'acrylic' && (
            <div className="appearance-opacity">
              <div className="appearance-option">
                <span id="acrylic-opacity-label">不透明度</span>
                <span>{acrylicOpacity}%</span>
              </div>
              <Slider
                ariaLabelledByForHandle="acrylic-opacity-label"
                ariaValueTextFormatterForHandle={value => `${value}%`}
                value={acrylicOpacity}
                onChange={onOpacityPreview}
                onChangeComplete={onOpacitySave}
                tooltip={{ open: false }}
              />
            </div>
          )}
        </div>
      </section>
      <div className="settings-row">
        <h2>本机数据</h2>
        <p>设置、倒计时历史和诊断日志均保留在这台电脑上。</p>
        {onOpenLogs && <Button className="mt-2" onClick={onOpenLogs}>打开日志目录</Button>}
      </div>
      <div className="settings-row">
        <h2>关于</h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="settings-version">版本 {(import.meta.env.DEV && import.meta.env.VITE_MOCK_UPDATE_VERSION) || version}</span>
          {updateControls && (
            <Button size="small" loading={updateControls.checking} disabled={!!progress} onClick={updateControls.onCheck}>
              检查更新
            </Button>
          )}
          <Button size="small" onClick={() => setReleaseNotesOpen(true)}>查看更新日志</Button>
          {updateControls && (
            <Checkbox
              checked={preferences?.checkForUpdatesOnStartup ?? false}
              disabled={!preferences || busy}
              onChange={event => updateControls.onStartupChange(event.target.checked)}
            >
              每次启动时检查更新
            </Checkbox>
          )}
        </div>
        {progress && (
          <div className="mt-2">
            <p role="status">{progress.stage === 'installing' ? '正在安装更新…' : '正在下载更新…'}</p>
            <Progress
              aria-label="更新进度"
              aria-valuenow={percent}
              size="small"
              percent={percent}
              status="active"
              showInfo={progress.stage === 'downloading' && percent !== undefined}
            />
          </div>
        )}
        {updateControls?.installError && <Alert className="mt-2" type="error" showIcon title={updateControls.installError} />}
        {updateControls?.status && <p role="status">{updateControls.status}</p>}
        <p>© {new Date().getFullYear()} {author}</p>
      </div>
      <Modal
        className="release-notes-selectable"
        title={`版本 ${version} 更新日志`}
        open={releaseNotesOpen}
        onCancel={() => setReleaseNotesOpen(false)}
        footer={<Button type="primary" onClick={() => setReleaseNotesOpen(false)}>关闭</Button>}
      >
        {releaseNotes.trim() ? (
          <ReleaseNotes notes={releaseNotes} />
        ) : <p>此版本暂无更新日志。</p>}
      </Modal>
    </section>
  )
}

function RecoveryMinutes({ minutes, busy, active, onSave }: {
  minutes: number
  busy: boolean
  active: boolean
  onSave: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(minutes))

  function save() {
    const value = Number(draft)
    if (!active || busy || !Number.isInteger(value) || value < 1 || value > 120) {
      setDraft(String(minutes))
      return
    }
    setDraft(String(value))
    if (value !== minutes) {
      onSave(value)
    }
  }

  return (
    <>
      <Input
        aria-label="恢复后延迟"
        className="sleep-recovery-minutes"
        size="small"
        type="number"
        min={1}
        max={120}
        value={draft}
        disabled={!active || busy}
        onChange={event => setDraft(event.target.value)}
        onBlur={save}
      />
      <span>分钟执行</span>
    </>
  )
}
