import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'

export function createShutdownExecutor(isPackaged: boolean): () => Promise<void> {
  return async () => {
    if (!isPackaged) throw new Error('开发模式已模拟到期，未执行真实关机。')
    if (process.platform !== 'win32') throw new Error('仅支持 Windows')
    const root = process.env.SystemRoot
    if (!root || !isAbsolute(root)) throw new Error('无法确定 Windows 系统目录')
    await new Promise<void>((resolve, reject) => {
      execFile(join(root, 'System32', 'shutdown.exe'), ['/s', '/f', '/t', '0'], { windowsHide: true },
        error => error ? reject(new Error(`关机失败：${error.message}`)) : resolve())
    })
  }
}
