import { useSyncExternalStore } from 'react'
import { resolveCollectionOverallStatus } from './collection-status-view-model'
import type { UiCollectionStatus } from './fengshen-rpc-client'
import {
  resolveDataSyncBadgeState,
  type DataSyncBadgeState,
  type ManagedUserSummary
} from './types'

let liveStatus: UiCollectionStatus | null = null
const listeners = new Set<() => void>()

export function setLiveCollectionStatus(status: UiCollectionStatus | null): void {
  if (Object.is(status, liveStatus)) {
    return
  }
  liveStatus = status
  listeners.forEach((listener) => listener())
}

export function getLiveCollectionStatus(): UiCollectionStatus | null {
  return liveStatus
}

export function subscribeLiveCollectionStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useLiveCollectionStatus(): UiCollectionStatus | null {
  return useSyncExternalStore(subscribeLiveCollectionStatus, getLiveCollectionStatus, () => null)
}

export type LiveDataSyncBadgeState = DataSyncBadgeState & {
  inAppCollection?: boolean
  dotTone?: 'emerald' | 'orange'
}

const WARNING_LABELS = {
  paused_company_mismatch: '企业不匹配 · 采集已暂停',
  paused_login_expired: '登录已过期 · 采集已暂停',
  locked: '采集已暂停 · 需处理',
  disabled: '数据采集未启用',
  unknown: '采集状态待确认'
}

export function resolveLiveDataSyncBadgeState(
  user: ManagedUserSummary,
  status: UiCollectionStatus | null
): LiveDataSyncBadgeState {
  if (!status) {
    return resolveDataSyncBadgeState(user)
  }
  const overallStatus = resolveCollectionOverallStatus(status)
  const inApp = { actionHref: '', actionLabel: '查看采集状态', inAppCollection: true }
  if (overallStatus !== 'normal' && overallStatus !== 'collecting') {
    const label = WARNING_LABELS[overallStatus]
    return { ...inApp, tone: 'warning', label, detail: label }
  }
  if (status.diagnosis.suggestedAction !== 'none') {
    const label = '采集异常 · 待处理'
    return { ...inApp, tone: 'warning', label, detail: label }
  }
  if (overallStatus === 'collecting') {
    return {
      ...inApp,
      tone: 'normal',
      dotTone: 'orange',
      label: '数据采集中',
      detail: '正在同步最新经营数据，点击查看实时进度'
    }
  }
  return {
    ...inApp,
    tone: 'normal',
    dotTone: 'emerald',
    label: user.lastSyncLabel?.trim() || '数据已更新',
    detail: '数据采集运行正常'
  }
}
