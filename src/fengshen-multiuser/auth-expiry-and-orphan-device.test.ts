import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { authenticateMobileE2EE } from '../main/runtime/rpc/mobile/e2ee/mobile-e2ee-auth-validation'
import type { DesktopMobileE2EEV2Session } from '../main/runtime/rpc/mobile/e2ee/mobile-e2ee-v2-desktop-session'
import { createMobileDeviceAuthResolvers } from '../main/runtime/rpc/mobile/mobile-device-auth-resolvers'
import type { SocketDeviceStores } from '../main/runtime/rpc/mobile/mobile-socket-device-key'
import type { MobileSocketTransportMetadata } from '../main/runtime/rpc/mobile/mobile-socket-transport'
import { DeviceRegistry } from '../main/runtime/rpc/server/pairing/device-registry'
import type { LiveStatusFetcher } from './active-user-revalidator'
import { FengshenMultiUserController, getActiveFengshenMultiUserController } from './hooks'
import type * as HooksModule from './hooks'
import { readMultiUserRuntimeConfig, type FengshenUserContext } from './types'

vi.mock('./hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  getActiveFengshenMultiUserController: vi.fn()
}))

const deviceId = 'test-device'
const token = 'test-pairing-credential'
const userContext: FengshenUserContext = {
  tenantId: 'tenant-test',
  tenantSlug: 'tenant-test',
  userId: 7,
  username: 'employee',
  role: 'operator',
  roleCodes: ['operator'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['v_station_daily'],
  scopeHash: 'test-scope'
}

let tenantRoot: string

beforeEach(() => {
  tenantRoot = mkdtempSync(join(tmpdir(), 'managed-auth-expiry-'))
  vi.mocked(getActiveFengshenMultiUserController).mockReturnValue(null)
})

afterEach(() => {
  vi.resetAllMocks()
  rmSync(tenantRoot, { recursive: true, force: true })
})

function createController(
  statusFetcher: LiveStatusFetcher | null = async () => ({ isActive: true })
) {
  return new FengshenMultiUserController(
    {
      ...readMultiUserRuntimeConfig(),
      enabled: true,
      tenantRoot,
      globalSlotsDir: join(tenantRoot, 'slots'),
      warmStandbyEnabled: false
    },
    { statusFetcher }
  )
}

function bindDevice(controller: FengshenMultiUserController) {
  return controller.deviceStore.bindDevice({ deviceId, deviceToken: token, userContext })
}

function createResolvers() {
  const registry = new DeviceRegistry(join(tenantRoot, 'registry'))
  const minted = registry.addDevice('test browser', 'runtime', 'network')
  const publicKeyB64 = Buffer.alloc(32, 7).toString('base64')
  const forked = registry.forkDeviceKey(minted.deviceId, publicKeyB64, 'Web browser')
  assert(forked, 'Expected the registry to create a forked device key')
  const stores: SocketDeviceStores = { registry, shares: undefined }
  const metadata: MobileSocketTransportMetadata = { transport: 'direct' }
  const resolvers = createMobileDeviceAuthResolvers(stores, metadata)
  return { minted, forked, resolvers }
}

describe('managed device authentication', () => {
  it('rejects token and forked device-key handshakes when both bindings are missing', () => {
    const controller = createController()
    const { minted, forked, resolvers } = createResolvers()
    vi.mocked(getActiveFengshenMultiUserController).mockReturnValue(controller)

    const tokenRes = authenticateMobileE2EE({
      plaintext: JSON.stringify({ type: 'e2ee_auth', deviceToken: minted.token }),
      v2Session: null,
      resolveDevice: resolvers.resolveAuthenticatedDevice,
      resolveDeviceKey: resolvers.resolveAuthenticatedDeviceKey
    })
    expect(tokenRes).toEqual({ ok: false, code: 'unauthorized' })

    const transcriptHashB64 = Buffer.alloc(32, 3).toString('base64')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: device-key auth validation reads only transcriptHashB64
    const v2Session = { transcriptHashB64 } as DesktopMobileE2EEV2Session
    const keyRes = authenticateMobileE2EE({
      plaintext: JSON.stringify({
        type: 'e2ee_auth',
        v: 2,
        transcriptHashB64,
        deviceId: forked.deviceId,
        deviceProofB64: Buffer.alloc(64, 1).toString('base64')
      }),
      v2Session,
      resolveDevice: resolvers.resolveAuthenticatedDevice,
      resolveDeviceKey: resolvers.resolveAuthenticatedDeviceKey
    })
    expect(keyRes).toEqual({ ok: false, code: 'device_revoked', deviceId: forked.deviceId })
  })

  it('allows a bound token and inherits its managed binding for the forked device key', () => {
    const controller = createController()
    const { minted, forked, resolvers } = createResolvers()
    controller.deviceStore.bindDevice({
      deviceId: minted.deviceId,
      deviceToken: minted.token,
      userContext
    })
    vi.mocked(getActiveFengshenMultiUserController).mockReturnValue(controller)

    expect(resolvers.resolveAuthenticatedDevice(minted.token)).toMatchObject({
      deviceId: minted.deviceId
    })
    expect(
      authenticateMobileE2EE({
        plaintext: JSON.stringify({ type: 'e2ee_auth', deviceToken: minted.token }),
        v2Session: null,
        resolveDevice: resolvers.resolveAuthenticatedDevice,
        resolveDeviceKey: resolvers.resolveAuthenticatedDeviceKey
      })
    ).toMatchObject({ ok: true })

    expect(controller.deviceStore.resolve(forked.deviceId)).toBeNull()
    expect(resolvers.resolveAuthenticatedDeviceKey(forked.deviceId)).toMatchObject({
      kind: 'found'
    })
    expect(controller.deviceStore.resolve(forked.deviceId)?.userContext).toEqual(userContext)
  })

  it('does not require an auth binding when no managed controller is active', () => {
    const { minted, forked, resolvers } = createResolvers()

    expect(resolvers.resolveAuthenticatedDevice(minted.token)).toMatchObject({
      deviceId: minted.deviceId
    })
    expect(resolvers.resolveAuthenticatedDeviceKey(forked.deviceId)).toMatchObject({
      kind: 'found'
    })
  })
})

describe('managed RPC revalidation', () => {
  it.each(['ECONNREFUSED', 'status_check_http_503', 'unconfigured'])(
    'fails closed without revoking the binding on %s',
    async (failure) => {
      const controller = createController(
        failure === 'unconfigured'
          ? null
          : async () => {
              throw new Error(failure)
            }
      )
      const binding = bindDevice(controller)

      await expect(
        controller.authenticateAndRevalidateDevice({ deviceId, deviceToken: token })
      ).resolves.toMatchObject({ ok: false, code: 'service_unavailable' })
      for (const method of [
        'fengshen.collection.status',
        'fengshen.modules.filterOptions',
        'fengshen.dingtalk.status'
      ]) {
        await expect(
          controller.handleBuiltinRpc({ id: method, method }, binding)
        ).resolves.toMatchObject({ handled: true, ok: false, code: 'service_unavailable' })
      }
      expect(controller.deviceStore.resolve(deviceId, token)).not.toBeNull()
    }
  )

  it('returns unauthorized for a device with no binding', async () => {
    const fetchStatus = vi.fn(async () => ({ isActive: true }))
    const controller = createController(fetchStatus)

    await expect(controller.authenticateAndRevalidateDevice({ deviceId })).resolves.toMatchObject({
      ok: false,
      code: 'unauthorized'
    })
    expect(fetchStatus).not.toHaveBeenCalled()
  })

  it('returns unauthorized and revokes the binding when the account is inactive', async () => {
    const controller = createController(async () => ({
      isActive: false,
      reason: 'user_or_tenant_inactive'
    }))
    bindDevice(controller)

    await expect(controller.authenticateAndRevalidateDevice({ deviceId })).resolves.toMatchObject({
      ok: false,
      code: 'unauthorized'
    })
    expect(controller.deviceStore.resolve(deviceId, token)).toBeNull()
  })
})
