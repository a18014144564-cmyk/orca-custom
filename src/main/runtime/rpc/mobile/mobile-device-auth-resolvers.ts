import { getActiveFengshenMultiUserController } from '../../../../fengshen-multiuser/hooks'
import { toAuthenticatedDevice } from '../server/pairing/device-principal'
import type { E2EEAuthenticatedDevice } from '../server/mobile-e2ee-authenticated-device'
import type { DeviceKeyResolution } from './e2ee/mobile-e2ee-auth-validation'
import { resolveSocketDeviceKey, type SocketDeviceStores } from './mobile-socket-device-key'
import type { MobileSocketTransportMetadata } from './mobile-socket-wiring'

export function createMobileDeviceAuthResolvers(
  stores: SocketDeviceStores,
  metadata: MobileSocketTransportMetadata
): {
  resolveAuthenticatedDevice: (token: string) => E2EEAuthenticatedDevice | null
  resolveAuthenticatedDeviceKey: (deviceId: string) => DeviceKeyResolution<E2EEAuthenticatedDevice>
} {
  return {
    resolveAuthenticatedDevice: (token) => {
      // A lane signs in by a share's device key alone.
      if (metadata.transport === 'relay' && metadata.carrier) {
        return null
      }
      const device = stores.registry.validateToken(token)
      if (!device) {
        return null
      }
      // Outer relay authorization cannot choose Orca identity; E2EE resolves the device before readiness.
      if (metadata.transport === 'relay' && metadata.relayDeviceId !== device.deviceId) {
        return null
      }
      const multiUser = getActiveFengshenMultiUserController()
      if (
        multiUser &&
        !multiUser.resolveBinding(
          device.deviceId,
          token,
          device.parentDeviceId ?? device.forkedFrom
        )
      ) {
        return null
      }
      return toAuthenticatedDevice(device, token)
    },
    resolveAuthenticatedDeviceKey: (deviceId) => {
      const resolution = resolveSocketDeviceKey(stores, deviceId, metadata)
      const multiUser = getActiveFengshenMultiUserController()
      if (resolution.kind === 'found' && multiUser) {
        const registryDevice = stores.registry.getDevice(resolution.device.deviceId)
        const parentDeviceId =
          resolution.device.parentDeviceId ??
          registryDevice?.parentDeviceId ??
          registryDevice?.forkedFrom
        if (!multiUser.resolveBinding(resolution.device.deviceId, null, parentDeviceId)) {
          return { kind: 'unknown' }
        }
      }
      return resolution
    }
  }
}
