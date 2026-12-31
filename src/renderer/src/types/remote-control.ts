export type RemoteControlState = {
  enabled: boolean
  savingToggle: boolean
  configured: boolean
  online: boolean
  pairingSupported: boolean
  pin: string
  requests: { id: string; browser: string; remainingSeconds: number }[]
  controllers: { id: string; label: string; alias?: string }[]
  error: string
}

export type RemoteControlAction =
  | { type: 'get' }
  | { type: 'toggle'; enabled: boolean }
  | { type: 'server.changed'; address: string }
  | { type: 'pair.open' }
  | { type: 'pair.decide'; id: string; accepted: boolean }
  | { type: 'pair.revoke'; browser: string }
  | { type: 'pair.rename'; browser: string; alias: string }

export type RemoteControlMessage = RemoteControlAction | { type: 'state'; state: RemoteControlState }

export type Send = (message: Record<string, unknown>) => void

export type Identity = {
  deviceId: string
  token: string
  name: string
}

export type RemoteCommandResult = {
  ok: boolean
  message?: string
}
