export const remoteControlChannel = 'autoshutdown:remote-control'

export type RemoteControlState = {
  enabled: boolean
  online: boolean
  pin: string
  requests: { id: string; browser: string }[]
  controllers: { id: string; label: string }[]
  error: string
}

export type RemoteControlAction =
  | { type: 'get' }
  | { type: 'toggle'; enabled: boolean }
  | { type: 'pair.open' }
  | { type: 'pair.decide'; id: string; accepted: boolean }
  | { type: 'pair.revoke'; browser: string }

export type RemoteControlMessage = RemoteControlAction | { type: 'state'; state: RemoteControlState }
