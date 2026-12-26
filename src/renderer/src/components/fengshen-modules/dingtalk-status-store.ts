import { useSyncExternalStore } from 'react'
import { callFengshenRpc } from './fengshen-rpc-client'
import {
  DEFAULT_DINGTALK_CAPABILITIES,
  sanitizeUiErrorMessage,
  type UiDingTalkConnectionStatus,
  type UiDingTalkDeviceBindChallenge,
  type UiDingTalkQuotaStatus
} from './types'

type DingTalkStoreState = {
  connection: UiDingTalkConnectionStatus
  quota: UiDingTalkQuotaStatus | null
  checking: boolean
  loaded: boolean
  error: string | null
}

function nowTimeLabel(): string {
  const now = new Date()
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

let state: DingTalkStoreState = {
  connection: {
    status: 'not_bound',
    accountName: null,
    orgName: null,
    checkedAt: '尚未核验',
    message: null,
    capabilities: DEFAULT_DINGTALK_CAPABILITIES.map((c) => ({ ...c }))
  },
  quota: null,
  checking: false,
  loaded: false,
  error: null
}

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function setState(updater: (prev: DingTalkStoreState) => DingTalkStoreState): void {
  state = updater(state)
  emit()
}

export function subscribeDingTalkStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getDingTalkStoreSnapshot(): DingTalkStoreState {
  return state
}

export function useDingTalkStore(): DingTalkStoreState {
  return useSyncExternalStore(
    subscribeDingTalkStore,
    getDingTalkStoreSnapshot,
    getDingTalkStoreSnapshot
  )
}

function normalizeCapabilities(
  connected: boolean,
  incoming?: UiDingTalkConnectionStatus['capabilities']
) {
  if (Array.isArray(incoming) && incoming.length > 0) {
    return incoming
  }
  return DEFAULT_DINGTALK_CAPABILITIES.map((c) => ({
    ...c,
    ready: connected,
    hint: connected ? '已就绪' : '扫码绑定后启用'
  }))
}

export async function refreshDingTalkQuota(): Promise<void> {
  try {
    const res = await callFengshenRpc<UiDingTalkQuotaStatus>('fengshen.dingtalk.quota', {}, 10_000)
    if (res && typeof res === 'object') {
      setState((prev) => ({ ...prev, quota: res }))
    }
  } catch {
    // Non-blocking: quota card stays usable if delayed.
  }
}

export async function refreshDingTalkStatus(): Promise<UiDingTalkConnectionStatus> {
  setState((prev) => ({ ...prev, checking: true, error: null }))
  try {
    const [statusRes, quotaRes] = await Promise.allSettled([
      callFengshenRpc<Partial<UiDingTalkConnectionStatus>>('fengshen.dingtalk.status', {}, 15_000),
      callFengshenRpc<UiDingTalkQuotaStatus>('fengshen.dingtalk.quota', {}, 10_000)
    ])

    let nextConnection = state.connection
    let nextError: string | null = null

    if (statusRes.status === 'fulfilled' && statusRes.value && typeof statusRes.value === 'object') {
      const val = statusRes.value
      const status =
        val.status === 'connected' ||
        val.status === 'expired' ||
        val.status === 'unavailable' ||
        val.status === 'not_bound'
          ? val.status
          : 'not_bound'
      nextConnection = {
        status,
        accountName: typeof val.accountName === 'string' && val.accountName.trim() ? val.accountName.trim() : null,
        orgName: typeof val.orgName === 'string' && val.orgName.trim() ? val.orgName.trim() : null,
        checkedAt: typeof val.checkedAt === 'string' && val.checkedAt.trim() ? val.checkedAt.trim() : `刚刚（${nowTimeLabel()}）`,
        message: typeof val.message === 'string' && val.message.trim() ? sanitizeUiErrorMessage(val.message, '') : null,
        capabilities: normalizeCapabilities(status === 'connected', val.capabilities)
      }
    } else {
      const errMsg =
        statusRes.status === 'rejected'
          ? sanitizeUiErrorMessage(statusRes.reason, '暂未检测到钉钉工作区连接状态。')
          : '暂未检测到钉钉工作区连接状态。'
      nextConnection = {
        status: 'not_bound',
        accountName: null,
        orgName: null,
        checkedAt: `刚刚（${nowTimeLabel()}）`,
        message: errMsg,
        capabilities: normalizeCapabilities(false)
      }
    }

    const nextQuota =
      quotaRes.status === 'fulfilled' && quotaRes.value && typeof quotaRes.value === 'object'
        ? quotaRes.value
        : state.quota

    setState((prev) => ({
      ...prev,
      connection: nextConnection,
      quota: nextQuota,
      checking: false,
      loaded: true,
      error: nextError
    }))
    return nextConnection
  } catch (err) {
    const message = sanitizeUiErrorMessage(err, '检测连接状态时遇到波动，请稍后重试。')
    setState((prev) => ({ ...prev, checking: false, loaded: true, error: message }))
    return state.connection
  }
}

export async function disconnectDingTalkWorkspace(): Promise<void> {
  setState((prev) => ({ ...prev, checking: true, error: null }))
  try {
    await callFengshenRpc('fengshen.dingtalk.disconnect', {}, 15_000)
    setState((prev) => ({
      ...prev,
      checking: false,
      connection: {
        status: 'not_bound',
        accountName: null,
        orgName: null,
        checkedAt: `刚刚（${nowTimeLabel()}）`,
        message: '已断开钉钉工作区连接，如需恢复请重新扫码绑定。',
        capabilities: normalizeCapabilities(false)
      }
    }))
  } catch (err) {
    const message = sanitizeUiErrorMessage(err, '断开连接暂未完成，请稍后重试。')
    setState((prev) => ({ ...prev, checking: false, error: message }))
    throw new Error(message)
  }
}

export async function startDingTalkDeviceBind(): Promise<UiDingTalkDeviceBindChallenge> {
  const res = await callFengshenRpc<UiDingTalkDeviceBindChallenge>(
    'fengshen.dingtalk.startBind',
    {},
    20_000
  )
  if (!res || typeof res.verificationUrl !== 'string' || !res.verificationUrl.trim()) {
    throw new Error('暂未获取到钉钉授权二维码，请稍后重试。')
  }
  return {
    verificationUrl: res.verificationUrl.trim(),
    userCode: typeof res.userCode === 'string' && res.userCode.trim() ? res.userCode.trim() : null,
    expiresInSeconds:
      typeof res.expiresInSeconds === 'number' && Number.isFinite(res.expiresInSeconds)
        ? res.expiresInSeconds
        : 180
  }
}

export function cancelDingTalkDeviceBind(): void {
  void callFengshenRpc('fengshen.dingtalk.cancelBind', {}, 8_000).catch(() => {
    // Best-effort cleanup when leaving or refreshing QR bind page.
  })
}
