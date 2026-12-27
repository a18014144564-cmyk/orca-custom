// @vitest-environment happy-dom
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import FengshenCollectionPage from './FengshenCollectionPage'
import { getLiveCollectionStatus, setLiveCollectionStatus } from './collection-live-status-store'
import {
  diagnoseFengshenCollection,
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  type UiCollectionDiagnosis,
  type UiCollectionStatus,
  type UiCollectionTaskItem,
  type UiCollectionTaskStatus
} from './fengshen-rpc-client'
import { RemoteLoginModal } from './RemoteLoginModal'

vi.mock('./fengshen-rpc-client', () => ({
  fetchFengshenCollectionStatus: vi.fn(),
  diagnoseFengshenCollection: vi.fn(),
  performFengshenCollectionAction: vi.fn()
}))

vi.mock('./RemoteLoginModal', async () => {
  const react = await import('react')
  return {
    RemoteLoginModal: vi.fn((props: { onClose: () => void }): React.ReactElement =>
      react.createElement(
        'div',
        { 'data-testid': 'remote-login-modal' },
        react.createElement('button', { type: 'button', onClick: props.onClose }, '关闭远程登录')
      )
    )
  }
})

const TASK_DEFS = [
  ['实时运营', 'realtime_operations'],
  ['实时考勤', 'realtime_attendance'],
  ['排班计划', 'shift_plan'],
  ['KA门店达标', 'ka_store_compliance'],
  ['骑手花名册', 'rider_roster'],
  ['每日经营汇总', 'daily_business_summary']
] as const
const NONE_DIAGNOSIS: UiCollectionDiagnosis = {
  reason: null,
  suggestion: null,
  suggestedAction: 'none'
}
const EXPIRED_REASON = '风神登录已过期，暂时无法更新数据。'
const STATUS_CARD = 'collection-main-status-card'
const INLINE_RECHECK = 'collection-recheck-inline'
const TOAST = 'collection-floating-toast'

function makeTasks(
  status: UiCollectionTaskStatus,
  failureSummary: string | null = null
): UiCollectionTaskItem[] {
  return TASK_DEFS.map(([name, taskKey]) => ({
    taskKey,
    name,
    status,
    lastSuccessAt: '2026-12-20T08:30:00+08:00',
    failureSummary
  }))
}

function makeStatus(overrides: Partial<UiCollectionStatus> = {}): UiCollectionStatus {
  return {
    overallStatus: 'normal',
    mode: 'cloud',
    lastSuccessAt: '2026-12-20T08:30:00+08:00',
    canManage: true,
    diagnosis: NONE_DIAGNOSIS,
    tasks: makeTasks('success'),
    ...overrides
  }
}

const fetchMock = vi.mocked(fetchFengshenCollectionStatus)
const diagnoseMock = vi.mocked(diagnoseFengshenCollection)
const performMock = vi.mocked(performFengshenCollectionAction)
const modalMock = vi.mocked(RemoteLoginModal)

function orangeButtons(): HTMLElement[] {
  return screen.getAllByRole('button').filter((button) => button.className.includes('bg-[#EA580C]'))
}

async function clickWhenReady(name: string): Promise<void> {
  const button = screen.getByRole<HTMLButtonElement>('button', { name })
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockResolvedValue(makeStatus())
  diagnoseMock.mockResolvedValue(NONE_DIAGNOSIS)
  performMock.mockResolvedValue({ ok: true, message: '操作已提交，请留意采集状态。' })
})

afterEach(() => {
  cleanup()
  setLiveCollectionStatus(null)
  vi.useRealTimers()
})

describe('FengshenCollectionPage', () => {
  it('正常态使用翠绿主卡与 3×2 进度网格，无旧页头和异常主按钮', async () => {
    const { container } = render(<FengshenCollectionPage />)
    await screen.findByText('数据采集运行正常')
    const card = screen.getByTestId(STATUS_CARD)
    expect(card.className).toContain('bg-[#F3FBF6]')
    expect(within(card).getByText('运行正常')).toBeTruthy()
    expect(within(card).getByText('各项经营数据将按计划自动更新，暂时无需处理。')).toBeTruthy()
    expect(orangeButtons()).toHaveLength(0)
    expect(within(card).getByRole('button', { name: '智能诊断' })).toBeTruthy()
    expect(within(card).getByRole('button', { name: '刷新状态' })).toBeTruthy()
    expect(container.firstElementChild?.className).toContain('bg-[#FFFFFF]')
    expect(screen.queryByText('观澜 · 经营参谋')).toBeNull()
    expect(screen.getByRole('heading', { name: '日常采集进度' })).toBeTruthy()
    expect(screen.getByText('6 项 · 全部最新')).toBeTruthy()
    const grid = screen.getByRole('list')
    expect(grid.className).toContain('grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3')
    for (const [name] of TASK_DEFS) {
      const bar = within(grid).getByRole('progressbar', { name: `${name}进度` })
      expect(bar.getAttribute('aria-valuenow')).toBe('100')
      expect(bar.className).toContain('bg-[#10B981]/15')
      expect(bar.firstElementChild?.className).toContain('bg-[#10B981]')
    }
  })

  it.each(['collecting', 'normal'] as const)(
    '%s 有运行任务时显示暖橙总进度与单项进度',
    async (overallStatus) => {
      const tasks = makeTasks('success').map((task, index): UiCollectionTaskItem => ({
        ...task,
        status: index < 3 ? 'success' : index === 3 ? 'running' : 'pending'
      }))
      const status = makeStatus({ overallStatus, tasks })
      fetchMock.mockResolvedValue(status)
      render(<FengshenCollectionPage />)
      await screen.findByText('数据正在采集中')
      expect(getLiveCollectionStatus()).toBe(status)
      const main = within(screen.getByTestId(STATUS_CARD))
      expect(main.getByText('已完成 3 / 6 项 · 正在同步 KA门店达标')).toBeTruthy()
      const progress = main.getByRole('progressbar', { name: '整体采集进度' })
      expect(progress.getAttribute('aria-valuenow')).toBe('50')
      expect(progress.className).toContain('bg-[#EA580C]/15')
      expect(screen.getByText('已完成 3 / 6 · 正在同步 KA门店达标')).toBeTruthy()
      const running = screen.getByRole('progressbar', { name: 'KA门店达标进度' })
      expect(running.getAttribute('aria-valuenow')).toBe('65')
      expect(running.firstElementChild?.className).toContain('bg-[#EA580C] animate-pulse')
      expect(
        screen.getByRole('progressbar', { name: '骑手花名册进度' }).getAttribute('aria-valuenow')
      ).toBe('15')
      expect(orangeButtons()).toHaveLength(0)
    }
  )

  it('企业不匹配只提示一次，失败任务按暂停显示，唯一主操作为远程登录', async () => {
    const reason = '风神登录的企业与当前企业不一致。'
    fetchMock.mockResolvedValue(
      makeStatus({
        overallStatus: 'paused_company_mismatch',
        diagnosis: { reason, suggestion: reason, suggestedAction: 'company_mismatch' },
        tasks: makeTasks('failed', reason)
      })
    )
    const onOpenRemoteLoginModal = vi.fn()
    render(<FengshenCollectionPage onOpenRemoteLoginModal={onOpenRemoteLoginModal} />)
    await screen.findByText('采集已暂停 · 企业不匹配')
    expect(screen.getByTestId(STATUS_CARD).className).toContain('bg-[#FFF8F4]')
    expect(screen.getAllByText(reason)).toHaveLength(1)
    expect(screen.getByText('6 项 · 已暂停')).toBeTruthy()
    const bar = screen.getByRole('progressbar', { name: '实时运营进度' })
    expect(bar.getAttribute('aria-valuenow')).toBe('0')
    expect(bar.className).toContain('bg-[#F5C5A6]/40')
    expect(screen.queryByText('更新失败')).toBeNull()
    expect(screen.queryByText('一键解除保护并重试')).toBeNull()
    expect(orangeButtons()).toHaveLength(1)
    await clickWhenReady('远程登录风神')
    expect(onOpenRemoteLoginModal).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('remote-login-modal')).toBeNull()
  })

  it.each([
    ['rechecking', '登录复检中：正在核验最新登录状态…', '请稍后查看。'],
    ['needs_attention', '登录复检：仍需处理', '登录状态已失效。'],
    ['recovered', '登录复检：已恢复', '登录已恢复，采集将自动继续。']
  ] as const)('登录过期时将 %s 复检结果放在唯一主卡内', async (outcome, title, message) => {
    fetchMock.mockResolvedValue(
      makeStatus({ overallStatus: 'paused_login_expired', tasks: makeTasks('paused') })
    )
    render(<FengshenCollectionPage />)
    await screen.findByText('采集已暂停 · 登录已过期')
    expect(screen.queryByText('一键解除保护并重试')).toBeNull()
    expect(orangeButtons()).toHaveLength(1)
    await clickWhenReady('远程登录风神')
    expect(screen.getByTestId('remote-login-modal')).toBeTruthy()
    await act(async () => {
      modalMock.mock.calls.at(-1)?.[0].onRecheckFinished({
        outcome,
        message,
        recheckTriggered: true,
        readOnlyGrace: false,
        diagnosis: { ...NONE_DIAGNOSIS, code: 'recovered' }
      })
    })
    const cards = screen.getAllByTestId(STATUS_CARD)
    expect(cards).toHaveLength(1)
    expect(cards[0].previousElementSibling).toBeNull()
    const inline = within(cards[0]).getByTestId(INLINE_RECHECK)
    expect(screen.getAllByTestId(INLINE_RECHECK)).toHaveLength(1)
    expect(within(inline).getByText(title)).toBeTruthy()
    if (outcome === 'needs_attention') {
      expect(within(inline).queryByText(message)).toBeNull()
    } else {
      expect(within(inline).getByText(message)).toBeTruthy()
    }
    expect(screen.getAllByText(EXPIRED_REASON)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    fireEvent.click(within(inline).getByRole('button', { name: '收起复检提示' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭远程登录' }))
    expect(screen.queryByTestId(INLINE_RECHECK)).toBeNull()
    expect(screen.queryByTestId('remote-login-modal')).toBeNull()
  })

  it('单任务失败只在对应卡片显示原因', async () => {
    const failure = '考勤数据更新超时，请稍后重试。'
    const tasks = makeTasks('success').map((task): UiCollectionTaskItem =>
      task.taskKey === 'realtime_attendance'
        ? { ...task, status: 'failed', failureSummary: failure }
        : task
    )
    fetchMock.mockResolvedValue(makeStatus({ tasks }))
    render(<FengshenCollectionPage />)
    await screen.findByText('数据采集运行正常')
    const card = screen.getByRole('heading', { name: '实时考勤' }).closest('li') as HTMLElement
    expect(within(card).getByText(failure).className).toContain('truncate')
    expect(screen.getAllByText(failure)).toHaveLength(1)
    expect(within(card).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('30')
    expect(screen.getByText('6 项 · 1 项更新失败')).toBeTruthy()
  })

  it('首次失败只显示一张暖橙卡，支持重新加载', async () => {
    fetchMock.mockRejectedValueOnce(new Error('暂时无法查看，请稍后重试。'))
    render(<FengshenCollectionPage />)
    await screen.findByRole('alert')
    const card = screen.getByTestId(STATUS_CARD)
    expect(card.className).toContain('bg-[#FFF8F4]')
    expect(screen.getAllByRole('region')).toEqual([card])
    expect(within(card).getByRole('alert').textContent).toBe('暂时无法查看，请稍后重试。')
    expect(screen.queryByTestId(TOAST)).toBeNull()
    await clickWhenReady('重新加载')
    await screen.findByText('数据采集运行正常')
  })

  it('已有数据时刷新失败走主卡外浮层，支持手动关闭', async () => {
    render(<FengshenCollectionPage />)
    await screen.findByText('数据采集运行正常')
    fetchMock.mockRejectedValueOnce(new Error('刷新未完成，请重试。'))
    await clickWhenReady('刷新状态')
    const toast = await screen.findByTestId(TOAST)
    expect(toast.getAttribute('role')).toBe('alert')
    expect(toast.className).toContain('fixed top-16 right-4 z-40')
    expect(within(screen.getByTestId(STATUS_CARD)).queryByRole('alert')).toBeNull()
    expect(within(toast).getByText('刷新未完成，请重试。')).toBeTruthy()
    fireEvent.click(within(toast).getByRole('button', { name: '关闭提示' }))
    expect(screen.queryByTestId(TOAST)).toBeNull()
  })

  it.each([
    ['locked', 'unlock_and_retry', '一键解除保护并重试', { action: 'unlock_and_retry' }],
    ['normal', 'switch_to_cloud', '切换为云端托管', { action: 'switch_mode', mode: 'cloud' }]
  ] as const)(
    '%s 按建议动作 %s 调用对应操作',
    async (overallStatus, suggestedAction, name, input) => {
      fetchMock.mockResolvedValue(
        makeStatus({ overallStatus, diagnosis: { ...NONE_DIAGNOSIS, suggestedAction } })
      )
      render(<FengshenCollectionPage />)
      await screen.findByRole('button', { name })
      await clickWhenReady(name)
      expect(performMock).toHaveBeenCalledWith(input)
      const toast = await screen.findByTestId(TOAST)
      expect(toast.getAttribute('role')).toBe('status')
      expect(toast.textContent).toContain('操作已提交，请留意采集状态。')
    }
  )

  it('escalate_to_ops 提示已通知工作人员且不显示异常操作', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({
        overallStatus: 'locked',
        diagnosis: { ...NONE_DIAGNOSIS, suggestedAction: 'escalate_to_ops' },
        tasks: makeTasks('paused')
      })
    )
    render(<FengshenCollectionPage />)
    await screen.findByText('已通知工作人员排查，请稍后查看。')
    expect(orangeButtons()).toHaveLength(0)
    expect(screen.getByRole('button', { name: '智能诊断' })).toBeTruthy()
  })

  it('非管理员隐藏全部写操作但仍可刷新状态和诊断', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({ canManage: false, overallStatus: 'paused_login_expired' })
    )
    render(<FengshenCollectionPage />)
    await screen.findByText('采集已暂停 · 登录已过期')
    for (const name of [
      '远程登录风神',
      '一键解除保护并重试',
      '切换为本地扩展',
      '全部立即更新',
      '立即刷新实时运营'
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.getByText(/当前账号仅可查看采集状态与智能诊断/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新状态' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '智能诊断' })).toBeTruthy()
  })

  it('管理员可切换方式、刷新全部或单项、诊断并刷新状态', async () => {
    render(<FengshenCollectionPage />)
    await screen.findByText('数据采集运行正常')
    await clickWhenReady('切换为本地扩展')
    expect(performMock).toHaveBeenNthCalledWith(1, {
      action: 'switch_mode',
      mode: 'local_extension'
    })
    await clickWhenReady('全部立即更新')
    expect(performMock).toHaveBeenNthCalledWith(2, { action: 'trigger' })
    await clickWhenReady('立即刷新实时考勤')
    expect(performMock).toHaveBeenNthCalledWith(3, {
      action: 'trigger',
      taskKey: 'realtime_attendance'
    })
    await clickWhenReady('智能诊断')
    expect(diagnoseMock).toHaveBeenCalledTimes(1)
    const toast = await screen.findByTestId(TOAST)
    expect(within(toast).getByText('诊断已完成，请查看下方处理建议。')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(5)
    await clickWhenReady('刷新状态')
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('诊断反馈在约四秒半后自动消失', async () => {
    render(<FengshenCollectionPage />)
    await screen.findByText('数据采集运行正常')
    vi.useFakeTimers()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '智能诊断' })))
    expect(screen.getByTestId(TOAST)).toBeTruthy()
    act(() => vi.advanceTimersByTime(4500))
    expect(screen.queryByTestId(TOAST)).toBeNull()
  })
})
