import { useSyncExternalStore } from 'react'
import {
  fetchFengshenCollectionStatus,
  type UiCollectionStatus,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import { friendlyCollectionText } from './collection-status-view-model'
import {
  resolveDataSyncBadgeState,
  type DataSyncBadgeState,
  type ManagedUserSummary
} from './types'

type CollectionStatusSnapshot = {
  status: UiCollectionStatus | null
  recheckResult: UiRemoteLoginRecheckResult | null
  loading: boolean
}

const EMPTY_SNAPSHOT: CollectionStatusSnapshot = {
  status: null,
  recheckResult: null,
  loading: false
}
const listeners = new Set<() => void>()
let snapshot = EMPTY_SNAPSHOT
let pending: Promise<UiCollectionStatus | null> | null = null

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function publish(next: CollectionStatusSnapshot): void {
  snapshot = next
  for (const listener of listeners) {
    listener()
  }
}

export function getCollectionStatusSnapshot(): CollectionStatusSnapshot {
  return snapshot
}

export function useCollectionStatusStore<T = CollectionStatusSnapshot>(
  selector?: (state: CollectionStatusSnapshot) => T
): T {
  return useSyncExternalStore(
    subscribe,
    () =>
      selector
        ? selector(getCollectionStatusSnapshot())
        : (getCollectionStatusSnapshot() as unknown as T),
    () =>
      selector
        ? selector(getCollectionStatusSnapshot())
        : (getCollectionStatusSnapshot() as unknown as T)
  )
}

export function setCollectionStatusSnapshot(status: UiCollectionStatus | null): void {
  pending = null
  publish({ ...snapshot, status, loading: false })
}

export function setCollectionRecheckSnapshot(result: UiRemoteLoginRecheckResult | null): void {
  publish({ ...snapshot, recheckResult: result })
}

export function refreshGlobalCollectionStatus(): Promise<UiCollectionStatus | null> {
  if (pending) {
    return pending
  }
  const request = Promise.resolve()
    .then(() => fetchFengshenCollectionStatus())
    .then((status) => {
      if (pending === request) {
        setCollectionStatusSnapshot(status)
      }
      return snapshot.status
    })
    .catch(() => {
      if (pending === request) {
        pending = null
        publish({ ...snapshot, loading: false })
      }
      return null
    })
  pending = request
  publish({ ...snapshot, loading: true })
  return request
}

export function resetCollectionStatusStore(): void {
  pending = null
  publish(EMPTY_SNAPSHOT)
}

export type LiveDataSyncBadgeState = DataSyncBadgeState & { openCollectionInApp?: boolean }

export function resolveLiveDataSyncBadgeState(
  user: ManagedUserSummary,
  liveStatus: UiCollectionStatus | null
): LiveDataSyncBadgeState {
  if (!liveStatus) {
    return resolveDataSyncBadgeState(user)
  }
  const inApp = { actionHref: '', openCollectionInApp: true }
  const warning = (label: string, detail: string): LiveDataSyncBadgeState => ({
    ...inApp,
    tone: 'warning',
    label,
    detail,
    actionLabel: '前往数据采集'
  })
  switch (liveStatus.overallStatus) {
    case 'paused_login_expired':
      return warning('采集已暂停 · 登录过期', '风神登录已过期，请前往数据采集重新登录恢复同步')
    case 'paused_company_mismatch':
      return warning(
        '采集已暂停 · 企业不匹配',
        '当前登录企业与本账号不一致，请前往数据采集重新登录'
      )
    case 'locked':
      return warning('采集已暂停', '连续更新失败触发保护，请前往数据采集处理')
    case 'disabled':
      return warning('采集未启用', '当前企业暂未开启自动数据采集')
  }
  if (liveStatus.overallStatus === 'unknown' || liveStatus.diagnosis.suggestedAction !== 'none') {
    return warning(
      '采集异常',
      friendlyCollectionText(liveStatus.diagnosis.reason) ?? '数据采集存在异常，请前往数据采集排查'
    )
  }
  return liveStatus.overallStatus === 'collecting'
    ? {
        ...inApp,
        tone: 'normal',
        label: '数据同步中',
        detail: '正在更新最新经营数据，稍候即可查看',
        actionLabel: '查看采集进度'
      }
    : {
        ...inApp,
        tone: 'normal',
        label: '数据已更新',
        detail: '经营数据采集运行正常，将按计划自动同步',
        actionLabel: '查看采集状态'
      }
}
