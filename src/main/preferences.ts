import { readFile, writeFile, rename, rm } from 'node:fs/promises'
import type { Preferences } from '../shared/contracts'

export function createPreferenceStore(filePath: string) {
  let queue: Promise<unknown> = Promise.resolve()
  async function read(): Promise<Preferences> {
    try {
      const value = JSON.parse(await readFile(filePath, 'utf8'))
      return { skipWarning: value?.skipWarning === true, trayHintSeen: value?.trayHintSeen === true }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('读取偏好失败，已恢复默认提醒', error)
      return { skipWarning: false, trayHintSeen: false }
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
