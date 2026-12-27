// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getLiveCollectionStatus,
  resolveLiveDataSyncBadgeState,
  setLiveCollectionStatus,
  subscribeLiveCollectionStatus,
  useLiveCollectionStatus
} from './collection-live-status-store'
import type { UiCollectionStatus } from './fengshen-rpc-client'
import { resolveDataSyncBadgeState, type ManagedUserSummary } from './types'

const user = { lastSyncLabel: '  刚刚同步  ' } as ManagedUserSummary
const normal: UiCollectionStatus = {
  overallStatus: 'normal',
  canManage: true,
  lastSuccessAt: null,
  mode: 'cloud',
  diagnosis: { suggestedAction: 'none', reason: null, suggestion: null },
  tasks: []
}

afterEach(() => {
  cleanup()
  setLiveCollectionStatus(null)
})

describe('resolveLiveDataSyncBadgeState', () => {
  it('没有实时信息时完整沿用原有状态', () => {
    expect(resolveLiveDataSyncBadgeState(user, null)).toEqual(resolveDataSyncBadgeState(user))
  })

  it.each([
    ['paused_company_mismatch', '企业不匹配 · 采集已暂停'],
    ['paused_login_expired', '登录已过期 · 采集已暂停'],
    ['locked', '采集已暂停 · 需处理'],
    ['disabled', '数据采集未启用'],
    ['unknown', '采集状态待确认']
  ] as const)('实时状态为 %s 时显示暖橙告警', (overallStatus, label) => {
    const badge = resolveLiveDataSyncBadgeState(user, { ...normal, overallStatus })
    expect(badge).toMatchObject({ tone: 'warning', label, inAppCollection: true })
    expect(badge.dotTone).toBeUndefined()
  })

  it.each(['normal', 'collecting'] as const)('%s 有建议动作时优先显示异常', (overallStatus) => {
    const badge = resolveLiveDataSyncBadgeState(user, {
      ...normal,
      overallStatus,
      diagnosis: { ...normal.diagnosis, suggestedAction: 'switch_to_cloud' }
    })
    expect(badge).toMatchObject({
      tone: 'warning',
      label: '采集异常 · 待处理',
      inAppCollection: true
    })
    expect(badge.dotTone).toBeUndefined()
  })

  it('整体采集中或有任务正在运行时使用暖橙状态点', () => {
    const collecting = { ...normal, overallStatus: 'collecting' } as const
    const running: UiCollectionStatus = {
      ...normal,
      tasks: [
        {
          taskKey: 'attendance',
          name: '实时考勤',
          status: 'running',
          lastSuccessAt: null,
          failureSummary: null
        }
      ]
    }
    for (const status of [collecting, running]) {
      expect(resolveLiveDataSyncBadgeState(user, status)).toMatchObject({
        tone: 'normal',
        dotTone: 'orange',
        label: '数据采集中',
        detail: '正在同步最新经营数据，点击查看实时进度',
        inAppCollection: true
      })
    }
  })

  it('运行正常时沿用同步时间文案，空白时显示已更新', () => {
    expect(resolveLiveDataSyncBadgeState(user, normal)).toMatchObject({
      tone: 'normal',
      dotTone: 'emerald',
      label: '刚刚同步',
      inAppCollection: true
    })
    expect(resolveLiveDataSyncBadgeState({ ...user, lastSyncLabel: ' ' }, normal).label).toBe(
      '数据已更新'
    )
  })
})

it('写入时同步通知订阅者和 Hook，同一快照不重复通知，取消后停止通知', () => {
  const listener = vi.fn()
  const unsubscribe = subscribeLiveCollectionStatus(listener)
  const { result, unmount } = renderHook(useLiveCollectionStatus)
  expect(result.current).toBeNull()
  act(() => setLiveCollectionStatus(normal))
  expect(getLiveCollectionStatus()).toBe(normal)
  expect(result.current).toBe(normal)
  act(() => setLiveCollectionStatus(normal))
  expect(listener).toHaveBeenCalledTimes(1)
  unsubscribe()
  act(() => setLiveCollectionStatus(null))
  expect(result.current).toBeNull()
  expect(listener).toHaveBeenCalledTimes(1)
  unmount()
})
