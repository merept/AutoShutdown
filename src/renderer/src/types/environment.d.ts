import type { ShutdownAppAPI } from '../../../shared/contracts'
declare global {
  interface Window {
    shutdownApp: ShutdownAppAPI
  }
}
