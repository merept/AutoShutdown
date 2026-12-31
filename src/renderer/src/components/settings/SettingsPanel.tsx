import { Alert, Button, Checkbox, Input, Modal, Progress, Radio, Select, Slider, Timeline, theme } from 'antd'
import { useState, type CSSProperties } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import type { AppTheme, CloseBehavior, WindowMaterial } from '../../../../shared/contracts'
import { author, version } from '../../../../../package.json'
import releaseNotes from '../../../../../RELEASE.md?raw'
import releaseHistory from 'virtual:release-history'
import ReleaseNotes from '@/components/settings/ReleaseNotes'
import RemoteServerSetting from '@/components/settings/RemoteServerSetting'
import type { SettingsPanelProps, RecoveryMinutesProps, SettingsOption } from '@/types/settings'

const releaseGroups = new Map<string, typeof releaseHistory>()
for (const release of releaseHistory) {
  const major = release.version.split('.')[0]
  const group = releaseGroups.get(major)
  if (group) {
    group.push(release)
  } else {
    releaseGroups.set(major, [release])
  }
}

const themeOptions: SettingsOption<AppTheme>[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]

const closeOptions: SettingsOption<CloseBehavior>[] = [
  { label: '每次都询问', value: 'ask' },
  { label: '最小化到托盘', value: 'tray' },
  { label: '退出“自动关机”', value: 'exit' }
]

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
  onAutoStartChange,
  onAutoStartSilentChange,
  updateControls,
  onOpenLogs
}: SettingsPanelProps) {
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false)
  const [selectedRelease, setSelectedRelease] = useState<(typeof releaseHistory)[number] | null>(null)
  const { token } = theme.useToken()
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
        <h2>开机自动运行</h2>
        <div className="settings-options">
          <Checkbox
            checked={preferences?.autoStart ?? false}
            disabled={!preferences || busy}
            onChange={event => onAutoStartChange(event.target.checked)}
          >
            登录 Windows 后自动启动
          </Checkbox>
          {preferences?.autoStart && (
            <>
              <div className="auto-start-silent">
                <Checkbox
                  checked={preferences?.autoStartSilent ?? false}
                  disabled={!preferences || busy}
                  onChange={event => onAutoStartSilentChange(event.target.checked)}
                >
                  静默运行
                </Checkbox>
              </div>
              <p>静默运行时启动不显示窗口，仅在后台运行远控与关机，点击任务栏图标后显示界面。</p>
            </>
          )}
        </div>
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
      {isTauri() && <RemoteServerSetting />}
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
            <Button
              size="small"
              loading={updateControls.checking}
              disabled={!!progress}
              onClick={updateControls.onCheck}
            >
              检查更新
            </Button>
          )}
          <Button size="small" onClick={() => {
            setSelectedRelease(null)
            setReleaseNotesOpen(true)
          }}>查看更新日志</Button>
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
        {updateControls?.installError && <Alert
          className="mt-2"
          type="error"
          showIcon
          title={updateControls.installError}
        />}
        {updateControls?.status && <p role="status">{updateControls.status}</p>}
        <p>© {new Date().getFullYear()} {author}</p>
      </div>
      <Modal
        className="release-notes-selectable"
        title={selectedRelease ? '历史更新日志' : `版本 ${version} 更新日志`}
        open={releaseNotesOpen}
        width={selectedRelease ? 720 : undefined}
        onCancel={() => setReleaseNotesOpen(false)}
        footer={(
          <div className="flex items-center justify-between gap-2">
            {selectedRelease ? (
              <Button onClick={() => setSelectedRelease(null)}>返回当前版本</Button>
            ) : (
              <Button onClick={() => setSelectedRelease(releaseHistory[0])}>查看历史更新</Button>
            )}
            <Button type="primary" onClick={() => setReleaseNotesOpen(false)}>关闭</Button>
          </div>
        )}
      >
        {selectedRelease ? (
          <div className="grid h-[min(24rem,55vh)] grid-cols-[clamp(5rem,17vw,8rem)_minmax(0,1fr)] gap-3">
            <nav
              aria-label="历史版本"
              className="overflow-y-auto overscroll-contain px-1"
              style={{
                '--release-history-accent': token.colorPrimary
              } as CSSProperties}
            >
              {Array.from(releaseGroups, ([major, releases]) => (
                <div key={major} role="group" aria-labelledby={`release-group-${major}`}>
                  <h3 id={`release-group-${major}`} className="release-history-group-title">{major}.x</h3>
                  <Timeline
                    styles={{
                      item: { minHeight: 34, paddingBottom: 0 },
                      itemWrapper: { alignItems: 'center', columnGap: 8 },
                      itemIcon: { marginBlockStart: 0 },
                      itemContent: { marginTop: 0 }
                    }}
                    items={releases.map(release => ({
                      key: release.version,
                      color: 'blue',
                      styles: release === selectedRelease ? { icon: { backgroundColor: token.colorPrimary } } : undefined,
                      content: (
                        <button
                          type="button"
                          className="release-history-version"
                          aria-pressed={release === selectedRelease}
                          onClick={() => setSelectedRelease(release)}
                        >
                          {release.version}
                        </button>
                      )
                    }))}
                  />
                </div>
              ))}
            </nav>
            <section
              key={selectedRelease.version}
              aria-labelledby="historical-release-title"
              tabIndex={0}
              className="overflow-y-auto overscroll-contain p-1"
            >
              <h3 id="historical-release-title" className="mb-2 font-semibold">版本 {selectedRelease.version}</h3>
              <ReleaseNotes notes={selectedRelease.notes} scrollable={false} />
            </section>
          </div>
        ) : releaseNotes.trim() ? (
          <ReleaseNotes notes={releaseNotes} />
        ) : <p>此版本暂无更新日志。</p>}
      </Modal>
    </section>
  )
}

function RecoveryMinutes({
  minutes,
  busy,
  active,
  onSave
}: RecoveryMinutesProps) {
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
