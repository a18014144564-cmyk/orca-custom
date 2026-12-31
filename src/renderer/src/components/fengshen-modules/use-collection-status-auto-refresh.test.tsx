// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getCollectionStatusSnapshot,
  resetCollectionStatusStore
} from './collection-status-store'
import { fetchFengshenCollectionStatus, type UiCollectionStatus } from './fengshen-rpc-client'
import {
  COLLECTING_POLL_INTERVAL_MS,
  MAX_COLLECTING_POLL_ATTEMPTS,
  VISIBILITY_REFRESH_STALE_MS,
  useCollectionStatusAutoRefresh
} from './use-collection-status-auto-refresh'

vi.mock('./fengshen-rpc-client', () => ({
  fetchFengshenCollectionStatus: vi.fn()
}))

const fetchMock = vi.mocked(fetchFengshenCollectionStatus)

function makeStatus(
  overallStatus: UiCollectionStatus['overallStatus'] = 'normal'
): UiCollectionStatus {
  return {
    overallStatus,
    mode: 'cloud',
    lastSuccessAt: '2026-12-31T22:20:53+08:00',
    canManage: true,
    diagnosis: { reason: null, suggestion: null, suggestedAction: 'none' },
    tasks: []
  }
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

function AutoRefreshHarness(): null {
  useCollectionStatusAutoRefresh()
  return null
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-31T22:25:00+08:00'))
  vi.clearAllMocks()
  resetCollectionStatusStore()
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible'
  })
})

afterEach(() => {
  cleanup()
  resetCollectionStatusStore()
  vi.useRealTimers()
})

describe('useCollectionStatusAutoRefresh', () => {
  it('正常状态只在挂载时刷新一次，不启动后台定时轮询', async () => {
    fetchMock.mockResolvedValue(makeStatus('normal'))
    render(<AutoRefreshHarness />)
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('normal')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('采集中按 8 秒轮询复查，恢复 normal 后立刻停止轮询', async () => {
    fetchMock
      .mockResolvedValueOnce(makeStatus('collecting'))
      .mockResolvedValueOnce(makeStatus('collecting'))
      .mockResolvedValueOnce(makeStatus('normal'))

    render(<AutoRefreshHarness />)
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('collecting')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLLECTING_POLL_INTERVAL_MS)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('collecting')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLLECTING_POLL_INTERVAL_MS)
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('normal')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('采集中切后台时暂停轮询，切回前台立刻复查并在恢复后停止', async () => {
    fetchMock
      .mockResolvedValueOnce(makeStatus('collecting'))
      .mockResolvedValueOnce(makeStatus('normal'))

    render(<AutoRefreshHarness />)
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    act(() => setVisibility('hidden'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    act(() => setVisibility('visible'))
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('normal')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('正常状态切回前台时按 60 秒节流静默刷新', async () => {
    fetchMock.mockResolvedValue(makeStatus('normal'))
    render(<AutoRefreshHarness />)
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    act(() => setVisibility('hidden'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    act(() => setVisibility('visible'))
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    act(() => setVisibility('hidden'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(VISIBILITY_REFRESH_STALE_MS)
    })
    act(() => setVisibility('visible'))
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('持续采集中达到最大轮询次数后自动停止，避免无限空转', async () => {
    fetchMock.mockResolvedValue(makeStatus('collecting'))
    render(<AutoRefreshHarness />)
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    for (let i = 0; i < MAX_COLLECTING_POLL_ATTEMPTS + 5; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(COLLECTING_POLL_INTERVAL_MS)
      })
    }
    expect(fetchMock).toHaveBeenCalledTimes(1 + MAX_COLLECTING_POLL_ATTEMPTS)
  })

  it('组件卸载时清理定时器与可见性监听', async () => {
    fetchMock.mockResolvedValue(makeStatus('collecting'))
    const { unmount } = render(<AutoRefreshHarness />)
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    unmount()
    act(() => setVisibility('hidden'))
    act(() => setVisibility('visible'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
