import { invoke } from '@tauri-apps/api/core'
import type { Send } from '@/types/remote-control'

type CliReply = {
  ok: boolean
  code: string
  message: string
  data?: unknown
}

type PairingRequest = { type: 'pairing'; address: string; action: Record<string, unknown> }

export type CliRequestEvent = {
  id: number
  timeoutMs: number
  request: { type: 'probe'; address: string } | PairingRequest
}

export function finishCliRequest(id: number, result: CliReply) {
  return invoke('finish_remote_cli_request', { id, result }).catch(() => {})
}

export function createCliPairing() {
  const requests = new Map<string, {
    id: number
    request: PairingRequest
    timer: ReturnType<typeof setTimeout>
    sent: boolean
  }>()
  let connection: { address: string; supported: boolean; sessions: boolean; send: Send } | undefined

  function finish(requestId: string, result: CliReply) {
    const pending = requests.get(requestId)
    if (!pending) return
    requests.delete(requestId)
    clearTimeout(pending.timer)
    void finishCliRequest(pending.id, result)
  }

  function dispatch() {
    if (!connection) return
    for (const [requestId, pending] of requests) {
      if (pending.sent) continue
      if (pending.request.address !== connection.address) {
        finish(requestId, { ok: false, code: 'REMOTE_SETTINGS_CHANGED', message: '远控服务端地址已更改，请重试。' })
      } else if (String(pending.request.action.operation).startsWith('session_') && !connection.sessions) {
        finish(requestId, { ok: false, code: 'REMOTE_PAIRING_UNSUPPORTED', message: '交互式配对需要支持配对会话的服务端版本，请更新远控服务端。' })
      } else if (!connection.supported) {
        finish(requestId, { ok: false, code: 'REMOTE_PAIRING_UNSUPPORTED', message: '服务端版本不支持 CLI 配对管理，请更新远控服务端。' })
      } else {
        pending.sent = true
        connection.send({ type: 'pair.cli', requestId, action: pending.request.action })
      }
    }
  }

  return {
    enqueue(id: number, request: PairingRequest, timeoutMs: number) {
      const requestId = crypto.randomUUID()
      const timer = setTimeout(() => {
        if (requests.get(requestId)?.sent) {
          finish(requestId, { ok: false, code: 'RESULT_UNKNOWN', message: '未收到服务端的配对回执，请先查询当前状态。' })
        } else {
          finish(requestId, { ok: false, code: 'REMOTE_OFFLINE', message: '本机尚未连上远控服务端。' })
        }
      }, Math.max(0, timeoutMs - 150))
      requests.set(requestId, { id, request, timer, sent: false })
      dispatch()
    },

    connect(address: string, supported: boolean, sessions: boolean, send: Send) {
      connection = { address, supported, sessions, send }
      dispatch()
    },

    disconnect() {
      connection = undefined
      for (const [requestId, pending] of requests) {
        if (pending.sent) {
          finish(requestId, { ok: false, code: 'RESULT_UNKNOWN', message: '远控连接已断开，请先查询当前状态。' })
        }
      }
    },

    finish
  }
}
