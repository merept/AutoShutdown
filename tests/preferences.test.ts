import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createPreferenceStore } from '../src/main/preferences'
let dir: string
beforeEach(async () => {
  const base = join(process.cwd(), '.test-tmp')
  await mkdir(base, { recursive: true })
  dir = await mkdtemp(join(base, 'autoshutdown-'))
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
it('默认开启风险提醒，更新可跨实例读取', async () => {
  const file = join(dir, 'prefs.json'), store = createPreferenceStore(file)
  expect(await store.read()).toEqual({ skipWarning: false, trayHintSeen: false, closeBehavior: 'ask', appTheme: 'system' })
  await store.update({ skipWarning: true, closeBehavior: 'exit' })
  expect(await createPreferenceStore(file).read()).toMatchObject({ skipWarning: true, closeBehavior: 'exit' })
})
it('损坏和非法类型回退到安全默认值', async () => {
  const file = join(dir, 'prefs.json')
  await writeFile(file, '{broken')
  expect((await createPreferenceStore(file).read()).skipWarning).toBe(false)
  await writeFile(file, JSON.stringify({ skipWarning: 'yes', closeBehavior: 'invalid' }))
  expect(await createPreferenceStore(file).read()).toMatchObject({ skipWarning: false, closeBehavior: 'ask' })
})
it('并行更新保留两个字段', async () => {
  const file = join(dir, 'prefs.json'), store = createPreferenceStore(file)
  await Promise.all([store.update({ skipWarning: true }), store.update({ trayHintSeen: true })])
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ skipWarning: true, trayHintSeen: true, closeBehavior: 'ask', appTheme: 'system' })
})
it('写入失败后偏好未变', async () => {
  const store = createPreferenceStore(join(dir, 'not-created', 'prefs.json'))
  await expect(store.update({ skipWarning: true })).rejects.toThrow()
  expect((await store.read()).skipWarning).toBe(false)
})
