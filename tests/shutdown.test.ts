import { beforeEach, expect, it, vi } from 'vitest'
const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: execute }))
import { createShutdownExecutor } from '../src/main/shutdown'
beforeEach(() => { execute.mockImplementation((_path, _args, _options, cb) => cb(null, '', '')) })
it('开发到期不执行系统命令', async () => {
  await expect(createShutdownExecutor(false)()).rejects.toThrow('开发模式')
  expect(execute).not.toHaveBeenCalled()
})
it('正式模式只执行固定系统程序与参数，不启用 shell', async () => {
  await createShutdownExecutor(true)()
  expect(execute).toHaveBeenCalledWith(expect.stringMatching(/System32[\\/]shutdown\.exe$/i),
    ['/s', '/f', '/t', '0'], { windowsHide: true }, expect.any(Function))
})
it('命令错误向上返回', async () => {
  execute.mockImplementation((_p, _a, _o, cb) => cb(new Error('denied')))
  await expect(createShutdownExecutor(true)()).rejects.toThrow('denied')
})
