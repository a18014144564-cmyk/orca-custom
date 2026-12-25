import { isWebClientLocation } from './web-client-location'

/** Hosted customer build only: the self-use desktop/mobile builds never set VITE_ORCA_MANAGED. */
export function isManagedWebClient(): boolean {
  return import.meta.env.VITE_ORCA_MANAGED === '1' && isWebClientLocation()
}
