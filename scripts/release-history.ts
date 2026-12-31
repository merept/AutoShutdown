import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const repo = fileURLToPath(new URL('../', import.meta.url))
const moduleId = 'virtual:release-history'
const gitOptions = { cwd: repo, encoding: 'utf8' as const, windowsHide: true }

export default function releaseHistory(currentVersion: string): Plugin {
  return {
    name: 'autoshutdown-release-history',

    resolveId(id) {
      if (id === moduleId) return '\0' + moduleId
    },

    load(id) {
      if (id !== '\0' + moduleId) return

      const isShallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], gitOptions).trim()
      if (isShallow === 'true') {
        this.error('生成离线历史更新日志需要完整的 Git 历史和发布标签。')
      }

      const tags = execFileSync('git', ['tag', '--list', 'v*', '--sort=-version:refname'], gitOptions)
      const entries = []
      for (const tag of tags.trim().split(/\r?\n/)) {
        if (!/^v\d+\.\d+\.\d+$/.test(tag)) continue

        const version = tag.slice(1)
        if (version.localeCompare(currentVersion, 'en', { numeric: true }) >= 0) continue

        const files = execFileSync('git', ['ls-tree', '--name-only', tag, '--', 'RELEASE.md', 'RELEASE.txt'], gitOptions)
          .trim().split(/\r?\n/)
        for (const file of ['RELEASE.md', 'RELEASE.txt']) {
          if (!files.includes(file)) continue

          const notes = execFileSync('git', ['show', `${tag}:${file}`], gitOptions).trim()
          if (notes) {
            const markdown = notes
              .replace(/^•[ \t]+/gm, '- ')
              .replace(/^([-+*][ \t]+)?(?:\*\*)?(新增|优化|修复)(?:\*\*)?[ \t]*[:：][ \t]*/gm, '$1**$2**：')
            entries.push({ version, notes: markdown })
            break
          }
        }
      }

      if (entries.length === 0) {
        this.error('找不到历史更新日志，请检查本地发布标签。')
      }

      return `export default ${JSON.stringify(entries)}`
    }
  }
}
