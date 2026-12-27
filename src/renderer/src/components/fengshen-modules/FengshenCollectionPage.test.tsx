// @vitest-environment happy-dom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import FengshenCollectionPage from './FengshenCollectionPage'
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
    RemoteLoginModal: vi.fn((props: { onClose: () => void }) =>
      react.createElement(
        'div',
        { 'data-testid': 'remote-login-modal' },
        react.createElement('button', { type: 'button', onClick: props.onClose }, '关闭远程登录')
      )
    )
  }
})

type PageProps = React.ComponentProps<typeof FengshenCollectionPage>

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

function renderPage(props: PageProps = {}): ReturnType<typeof render> {
  return render(<FengshenCollectionPage {...props} />)
}

const fetchMock = vi.mocked(fetchFengshenCollectionStatus)
const diagnoseMock = vi.mocked(diagnoseFengshenCollection)
const performMock = vi.mocked(performFengshenCollectionAction)
const modalMock = vi.mocked(RemoteLoginModal)

function orangeButtons(): HTMLElement[] {
  return screen.getAllByRole('button').filter((button) => button.className.includes('bg-[#EA580C]'))
}

async function waitIdle(name: string): Promise<void> {
  await waitFor(() =>
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false)
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockResolvedValue(makeStatus())
  diagnoseMock.mockResolvedValue(NONE_DIAGNOSIS)
  performMock.mockResolvedValue({ ok: true, message: '操作已提交，请留意采集状态。' })
})

afterEach(cleanup)

describe('FengshenCollectionPage', () => {
  it('纯白画布、无旧页头，6 项任务使用 3×2 网格', async () => {
    const { container } = renderPage()
    await screen.findByText('数据采集运行正常')
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('bg-[#FFFFFF]')
    expect(root.className).not.toContain('#faf8f5')
    expect(screen.queryByText('观澜 · 经营参谋')).toBeNull()
    const grid = container.querySelector('ul.grid') as HTMLElement
    expect(grid.className).toContain('grid-cols-1')
    expect(grid.className).toContain('sm:grid-cols-2')
    expect(grid.className).toContain('lg:grid-cols-3')
    for (const [name] of TASK_DEFS) {
      expect(within(grid).getByText(name)).toBeTruthy()
    }
  })

  it('企业不匹配：暖橙主卡 + 唯一「远程登录风神」主按钮，绝不显示解除保护重试', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({
        overallStatus: 'paused_company_mismatch',
        diagnosis: {
          reason: '风神登录的企业与当前企业不一致。',
          suggestion: '请确认企业后重新登录。',
          suggestedAction: 'company_mismatch'
        },
        tasks: makeTasks('paused')
      })
    )
    const onOpenRemoteLoginModal = vi.fn()
    const { container } = renderPage({ onOpenRemoteLoginModal })
    await screen.findByText('采集已暂停 · 企业不匹配')
    const mainCard = container.querySelector('section') as HTMLElement
    expect(mainCard.className).toContain('bg-[#FFF8F4]')
    expect(within(mainCard).getByText('已暂停')).toBeTruthy()
    expect(screen.queryByText('一键解除保护并重试')).toBeNull()
    expect(orangeButtons()).toHaveLength(1)
    expect(orangeButtons()[0]?.textContent).toContain('远程登录风神')
    await waitIdle('远程登录风神')
    fireEvent.click(screen.getByRole('button', { name: '远程登录风神' }))
    expect(onOpenRemoteLoginModal).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('remote-login-modal')).toBeNull()
  })

  it('登录过期（无建议动作）：仅远程登录，页内弹窗可打开关闭并展示复检结果', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({ overallStatus: 'paused_login_expired', tasks: makeTasks('paused') })
    )
    renderPage()
    await screen.findByText('采集已暂停 · 登录已过期')
    expect(screen.queryByText('一键解除保护并重试')).toBeNull()
    expect(orangeButtons()).toHaveLength(1)
    await waitIdle('远程登录风神')
    fireEvent.click(screen.getByRole('button', { name: '远程登录风神' }))
    expect(await screen.findByTestId('remote-login-modal')).toBeTruthy()
    const modalCall = modalMock.mock.calls.at(-1)
    act(() => {
      modalCall?.[0].onRecheckFinished({
        outcome: 'recovered',
        message: '登录已恢复，采集将自动继续。',
        recheckTriggered: true,
        readOnlyGrace: false,
        diagnosis: { ...NONE_DIAGNOSIS, code: 'recovered' }
      })
    })
    await screen.findByText('登录复检：已恢复')
    await screen.findByText('登录已恢复，采集将自动继续。')
    fireEvent.click(screen.getByRole('button', { name: '关闭远程登录' }))
    await waitFor(() => expect(screen.queryByTestId('remote-login-modal')).toBeNull())
  })

  it('暂停态下与主卡相同的报错全页仅出现 1 次，不刷屏', async () => {
    const reason = '风神登录的企业与当前企业不一致。'
    fetchMock.mockResolvedValue(
      makeStatus({
        overallStatus: 'paused_company_mismatch',
        diagnosis: { reason, suggestion: null, suggestedAction: 'company_mismatch' },
        tasks: makeTasks('failed', reason)
      })
    )
    renderPage()
    await screen.findByText('采集已暂停 · 企业不匹配')
    expect(screen.getAllByText(reason)).toHaveLength(1)
    expect(screen.getByText('6 项 · 已暂停')).toBeTruthy()
  })

  it('正常态下单任务独立失败原因仅在该卡片内展示', async () => {
    const tasks = makeTasks('success').map((task) =>
      task.taskKey === 'realtime_attendance'
        ? { ...task, status: 'failed' as const, failureSummary: '考勤数据更新超时，请稍后重试。' }
        : task
    )
    fetchMock.mockResolvedValue(makeStatus({ tasks }))
    renderPage()
    await screen.findByText('数据采集运行正常')
    const failures = screen.getAllByText('考勤数据更新超时，请稍后重试。')
    expect(failures).toHaveLength(1)
    const card = screen.getByText('实时考勤').closest('li') as HTMLElement
    expect(card.contains(failures[0] as Node)).toBe(true)
    expect(screen.getByText('6 项 · 1 项更新失败')).toBeTruthy()
  })

  it('unlock_and_retry：展示一键解除保护并重试并调用 RPC', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({
        overallStatus: 'locked',
        diagnosis: {
          reason: '连续更新失败，采集已暂停以避免反复失败。',
          suggestion: null,
          suggestedAction: 'unlock_and_retry'
        },
        tasks: makeTasks('paused')
      })
    )
    renderPage()
    await screen.findByText('采集已暂停 · 保护锁定')
    await waitIdle('一键解除保护并重试')
    fireEvent.click(screen.getByRole('button', { name: '一键解除保护并重试' }))
    await waitFor(() => expect(performMock).toHaveBeenCalledWith({ action: 'unlock_and_retry' }))
  })

  it('switch_to_cloud：展示切换为云端托管并调用 RPC', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({
        diagnosis: {
          reason: '当前采集方式未能正常更新数据。',
          suggestion: null,
          suggestedAction: 'switch_to_cloud'
        }
      })
    )
    renderPage()
    await screen.findByText('采集需要处理')
    expect(screen.getByText('待处理')).toBeTruthy()
    await waitIdle('切换为云端托管')
    fireEvent.click(screen.getByRole('button', { name: '切换为云端托管' }))
    await waitFor(() =>
      expect(performMock).toHaveBeenCalledWith({ action: 'switch_mode', mode: 'cloud' })
    )
  })

  it('escalate_to_ops：展示运维安抚提示且不显示重试按钮', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({
        overallStatus: 'locked',
        diagnosis: {
          reason: '这次异常需要进一步排查。',
          suggestion: null,
          suggestedAction: 'escalate_to_ops'
        },
        tasks: makeTasks('paused')
      })
    )
    renderPage()
    await screen.findByText('已自动通知运维团队排查，您可以稍后回来查看，无需重复扫码。')
    expect(screen.queryByText('一键解除保护并重试')).toBeNull()
    expect(screen.queryByText('远程登录风神')).toBeNull()
    expect(orangeButtons()).toHaveLength(0)
    expect(screen.getByRole('button', { name: '智能诊断' })).toBeTruthy()
  })

  it('正常运行态：翠绿主卡、同步中徽章，无暖橙主按钮', async () => {
    const { container } = renderPage()
    await screen.findByText('数据采集运行正常')
    const mainCard = container.querySelector('section') as HTMLElement
    expect(mainCard.className).toContain('bg-[#F3FBF6]')
    expect(within(mainCard).getByText('同步中')).toBeTruthy()
    expect(orangeButtons()).toHaveLength(0)
    expect(screen.getByRole('button', { name: '智能诊断' })).toBeTruthy()
    expect(screen.getByText('各项经营数据将按计划自动更新，暂时无需处理。')).toBeTruthy()
    expect(screen.getByText('6 项 · 全部正常')).toBeTruthy()
  })

  it('非管理员只读：隐藏全部写操作并展示只读提示', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({
        canManage: false,
        overallStatus: 'paused_login_expired',
        diagnosis: {
          reason: '风神登录已过期，暂时无法更新数据。',
          suggestion: null,
          suggestedAction: 'relogin_required'
        },
        tasks: makeTasks('paused')
      })
    )
    renderPage()
    await screen.findByText('采集已暂停 · 登录已过期')
    expect(screen.queryByRole('button', { name: '远程登录风神' })).toBeNull()
    expect(screen.queryByRole('button', { name: '一键解除保护并重试' })).toBeNull()
    expect(screen.queryByRole('button', { name: '切换为本地扩展' })).toBeNull()
    expect(screen.queryByRole('button', { name: '全部立即更新' })).toBeNull()
    expect(screen.queryByRole('button', { name: '立即刷新实时运营' })).toBeNull()
    expect(
      screen.getByText(
        '当前账号仅可查看采集状态与智能诊断，如需处理异常或手动刷新请联系企业管理员。'
      )
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新状态' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '智能诊断' })).toBeTruthy()
  })

  it('管理员操作正确调用对应 RPC', async () => {
    renderPage()
    await screen.findByText('数据采集运行正常')
    await waitIdle('切换为本地扩展')
    fireEvent.click(screen.getByRole('button', { name: '切换为本地扩展' }))
    await waitFor(() =>
      expect(performMock).toHaveBeenCalledWith({ action: 'switch_mode', mode: 'local_extension' })
    )
    await waitIdle('全部立即更新')
    fireEvent.click(screen.getByRole('button', { name: '全部立即更新' }))
    await waitFor(() => expect(performMock).toHaveBeenCalledWith({ action: 'trigger' }))
    await waitIdle('立即刷新实时考勤')
    fireEvent.click(screen.getByRole('button', { name: '立即刷新实时考勤' }))
    await waitFor(() =>
      expect(performMock).toHaveBeenCalledWith({
        action: 'trigger',
        taskKey: 'realtime_attendance'
      })
    )
    await waitIdle('智能诊断')
    const fetchCallsBefore = fetchMock.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '智能诊断' }))
    await waitFor(() => expect(diagnoseMock).toHaveBeenCalledTimes(1))
    await screen.findByText('诊断已完成，请查看下方处理建议。')
    expect(fetchMock.mock.calls.length).toBeGreaterThan(fetchCallsBefore)
    await waitIdle('刷新状态')
    fireEvent.click(screen.getByRole('button', { name: '刷新状态' }))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(fetchCallsBefore + 1))
  })
})
