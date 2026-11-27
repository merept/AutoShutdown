import { readFile, writeFile, rename, rm } from 'node:fs/promises'
import type { AppTheme, CloseBehavior, Preferences } from '../shared/contracts'

export const defaultPreferences: Preferences = { skipWarning: false, trayHintSeen: false, closeBehavior: 'ask', appTheme: 'system' }

export function isCloseBehavior(value: unknown): value is CloseBehavior {
  return value === 'ask' || value === 'tray' || value === 'exit'
}

export function isAppTheme(value: unknown): value is AppTheme {
  return value === 'system' || value === 'light' || value === 'dark'
}

export function createPreferenceStore(filePath: string) {
  let queue: Promise<unknown> = Promise.resolve()
  async function read(): Promise<Preferences> {
    try {
      const value = JSON.parse(await readFile(filePath, 'utf8'))
      return { skipWarning: value?.skipWarning === true, trayHintSeen: value?.trayHintSeen === true,
        closeBehavior: isCloseBehavior(value?.closeBehavior) ? value.closeBehavior : defaultPreferences.closeBehavior,
        appTheme: isAppTheme(value?.appTheme) ? value.appTheme : defaultPreferences.appTheme }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('读取偏好失败，已恢复默认提醒', error)
      return { ...defaultPreferences }
    }
  }
  return {
    read,
    update(patch: Partial<Preferences>): Promise<Preferences> {
      const result = queue.then(async () => {
        const value = await read()
        for (const key of ['skipWarning', 'trayHintSeen'] as const) {
          if (key in patch) {
            if (typeof patch[key] !== 'boolean') throw new Error('偏好格式无效')
            value[key] = patch[key]
          }
        }
        if ('closeBehavior' in patch) {
          if (!isCloseBehavior(patch.closeBehavior)) throw new Error('关闭窗口选项无效')
          value.closeBehavior = patch.closeBehavior
        }
        if ('appTheme' in patch) {
          if (!isAppTheme(patch.appTheme)) throw new Error('应用主题选项无效')
          value.appTheme = patch.appTheme
        }
        const temp = `${filePath}.tmp`
        try { await writeFile(temp, JSON.stringify(value), 'utf8'); await rename(temp, filePath) }
        catch (error) { await rm(temp, { force: true }).catch(() => {}); throw error }
        return value
      })
      queue = result.catch(() => {})
      return result
    }
  }
}
