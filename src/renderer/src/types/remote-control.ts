export type RemoteControlState = {
  enabled: boolean
  online: boolean
  pin: string
  requests: { id: string; accountLabel: string }[]
  controllers: { id: string; label: string }[]
  error: string
}

export type RemoteControlAction =
  | { type: 'get' }
  | { type: 'toggle'; enabled: boolean }
  | { type: 'pair.open' }
  | { type: 'pair.decide'; id: string; accepted: boolean }
  | { type: 'pair.revoke'; accountId: string }

export type RemoteControlMessage = RemoteControlAction | { type: 'state'; state: RemoteControlState }

export type Send = (message: Record<string, unknown>) => void

export type Identity = {
  deviceId: string
  token: string
}

export type RemoteCommandResult = {
  ok: boolean
  message?: string
}
