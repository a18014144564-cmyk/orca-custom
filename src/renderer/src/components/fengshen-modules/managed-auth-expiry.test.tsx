// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAIRING_OFFER_VERSION } from '../../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { RuntimeHostStatusSnapshot } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import ManagedWebLogin from '@/web/pairing/ManagedWebLogin'
import {
  createStoredWebRuntimeEnvironment,
  saveStoredWebRuntimeEnvironment
} from '@/web/pairing/web-runtime-environment'
import {
  getClientForEnvironment,
  resetManagedAuthLogoutStateForTest,
  removeActiveRuntimeEnvironment,
  subscribeWebRuntimeStatus,
  webRuntimeState
} from '@/web/runtime/client/web-runtime-session'
import { callFengshenRpc, logoutManagedWebSession } from './fengshen-rpc-client'

type StatusUpdate = Pick<RuntimeHostStatusSnapshot, 'verification' | 'blockedReason' | 'retired'>

const { call, close, isManagedWebClient, replace } = vi.hoisted(() => ({
  call: vi.fn(),
  close: vi.fn(),
  isManagedWebClient: vi.fn(),
  replace: vi.fn()
}))
let publishStatus: ((snapshot: StatusUpdate) => void) | undefined

vi.mock('@/app-shell/platform/managed-web-mode', () => ({ isManagedWebClient }))
vi.mock('@/web/pwa/managed-web-pwa', () => ({ syncManagedWebDocumentTitle: vi.fn() }))
vi.mock('@/web/runtime/client/web-runtime-client', () => ({
  WebRuntimeClient: class {
    call = call
    close = close

    constructor(_connection: unknown, options?: { status?: { publish: typeof publishStatus } }) {
      publishStatus = options?.status?.publish
    }
  }
}))

const environmentKey = 'orca.web.runtimeEnvironment.v1'
const userKey = 'orca.managedUserContext'
const chatsKey = 'orca.managedChatSessions'
const noticeKey = 'orca.managedAuthNotice'
const expiredNotice = '登录状态已失效，请重新登录。'
const method = 'fengshen.collection.status'

function seedSession() {
  const environment = createStoredWebRuntimeEnvironment({
    name: '企业参谋室',
    previousEnvironment: null,
    offer: {
      v: PAIRING_OFFER_VERSION,
      endpoint: 'ws://localhost:3939',
      deviceToken: 'test-device-credential',
      publicKeyB64: btoa('\0'.repeat(32)),
      pairedDeviceId: 'test-device',
      scope: 'runtime'
    }
  })
  saveStoredWebRuntimeEnvironment(environment)
  webRuntimeState.activeEnvironment = environment
  window.sessionStorage.setItem(userKey, '{}')
  window.sessionStorage.setItem(chatsKey, '[]')
  const browserWindow = window
  const location = Object.assign(new URL(window.location.href), { replace })
  vi.stubGlobal(
    'window',
    new Proxy(
      {},
      { get: (_, key) => (key === 'location' ? location : Reflect.get(browserWindow, key)) }
    )
  )
  return environment
}

function expectExpiredSession(): void {
  expect(window.localStorage.getItem(environmentKey)).toBeNull()
  expect(webRuntimeState.activeEnvironment).toBeNull()
  expect(window.sessionStorage.getItem(userKey)).toBeNull()
  expect(window.sessionStorage.getItem(chatsKey)).toBeNull()
  expect(window.sessionStorage.getItem(noticeKey)).toBe(expiredNotice)
  expect(close).toHaveBeenCalledTimes(1)
  expect(replace).toHaveBeenCalledExactlyOnceWith('/orca/web-index.html')
}

function expectPreservedSession(): void {
  expect(window.localStorage.getItem(environmentKey)).not.toBeNull()
  expect(webRuntimeState.activeEnvironment).not.toBeNull()
  expect(window.sessionStorage.getItem(userKey)).toBe('{}')
  expect(window.sessionStorage.getItem(chatsKey)).toBe('[]')
  expect(window.sessionStorage.getItem(noticeKey)).toBeNull()
  expect(close).not.toHaveBeenCalled()
  expect(replace).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.resetAllMocks()
  resetManagedAuthLogoutStateForTest()
  isManagedWebClient.mockReturnValue(true)
  publishStatus = undefined
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  removeActiveRuntimeEnvironment()
  window.sessionStorage.clear()
})

describe('managed web authentication expiry', () => {
  it.each(['unauthorized', 'device_revoked'])('clears the session on %s', async (code) => {
    seedSession()
    call.mockResolvedValue({ ok: false, error: { code } })

    await expect(callFengshenRpc(method)).rejects.toThrow(expiredNotice)
    expectExpiredSession()
  })

  it('only redirects once for simultaneous unauthorized replies', async () => {
    seedSession()
    call.mockResolvedValue({ ok: false, error: { code: 'unauthorized' } })

    await Promise.all([
      expect(callFengshenRpc(method)).rejects.toThrow(expiredNotice),
      expect(callFengshenRpc(method)).rejects.toThrow(expiredNotice)
    ])
    expect(call).toHaveBeenCalledTimes(2)
    expectExpiredSession()
  })

  it.each(['service_unavailable', 'auth_gate_unreachable'])(
    'keeps credentials on %s',
    async (code) => {
      seedSession()
      call.mockResolvedValue({ ok: false, error: { code } })

      await expect(callFengshenRpc(method)).rejects.toThrow('服务正在短暂重启或繁忙，请稍后重试。')
      expectPreservedSession()
    }
  )

  it('does not log out an unmanaged client on unauthorized', async () => {
    isManagedWebClient.mockReturnValue(false)
    seedSession()
    call.mockResolvedValue({ ok: false, error: { code: 'unauthorized' } })

    await expect(callFengshenRpc(method)).rejects.toThrow('服务处理失败，请稍后重试。')
    expectPreservedSession()
  })

  it('publishes WebSocket revocation before clearing the session and redirects only once', () => {
    const environment = seedSession()
    getClientForEnvironment(environment)
    const listener = vi.fn(() => webRuntimeState.activeEnvironment)
    const unsubscribe = subscribeWebRuntimeStatus(listener)
    const snapshot = {
      verification: 'blocked',
      blockedReason: 'access-revoked'
    } as const
    try {
      publishStatus?.({ ...snapshot, retired: true })
      expectPreservedSession()
      publishStatus?.(snapshot)
      publishStatus?.(snapshot)
      expect(listener).toHaveBeenCalledWith(snapshot)
      expect(listener).toHaveNthReturnedWith(2, environment)
      expectExpiredSession()
    } finally {
      unsubscribe()
    }
  })

  it('does not leave an expiry notice after manual logout', () => {
    seedSession()
    window.sessionStorage.setItem(noticeKey, expiredNotice)

    logoutManagedWebSession()

    expect(window.sessionStorage.getItem(noticeKey)).toBeNull()
    expect(replace).toHaveBeenCalledExactlyOnceWith('/orca/web-index.html')
  })

  it('displays a stored notice on the login screen once only', () => {
    window.sessionStorage.setItem(noticeKey, ` ${expiredNotice} `)
    const { unmount } = render(<ManagedWebLogin onConnected={vi.fn()} />)

    expect(screen.getByRole('status').textContent).toBe(expiredNotice)
    expect(window.sessionStorage.getItem(noticeKey)).toBeNull()

    unmount()
    render(<ManagedWebLogin onConnected={vi.fn()} />)
    expect(screen.queryByText(expiredNotice)).toBeNull()
  })
})
