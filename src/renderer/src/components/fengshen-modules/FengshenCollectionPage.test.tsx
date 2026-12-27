// @vitest-environment happy-dom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { appStoreActions } from '@/store/actions'
import {
  CollectionDiagnosisChatView,
  resetCollectionDiagnosisChatCache
} from './CollectionDiagnosisChatView'
import FengshenCollectionPage from './FengshenCollectionPage'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import {
  getCollectionStatusSnapshot,
  resetCollectionStatusStore,
  resolveLiveDataSyncBadgeState,
  setCollectionStatusSnapshot
} from './collection-status-store'
import { getManagedChatStoreSnapshot } from './managed-chat-store'
import {
  diagnoseFengshenCollection,
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  recheckFengshenRemoteLogin,
  type UiCollectionDiagnosis,
  type UiCollectionStatus,
  type UiCollectionTaskItem,
  type UiCollectionTaskStatus,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import { RemoteLoginModal } from './RemoteLoginModal'

vi.mock('@/store/actions', () => ({ appStoreActions: { setActiveView: vi.fn() } }))
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: () => 'terminal' }))
vi.mock('@/lib/agent-session/launch/structured-agent-session-launch', () => ({
  startStructuredAgentLaunch: vi.fn()
}))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('./ManagedSidebarNav', () => ({ ManagedSidebarNav: () => null }))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => null }))
vi.mock('./types', () => ({
  readStoredManagedUserSummary: () => ({ collectStatus: 'ok' }),
  resolveDataSyncBadgeState: () => ({
    tone: 'normal',
    label: '数据已更新',
    detail: '数据已更新',
    actionHref: '',
    actionLabel: '查看数据'
  })
}))
vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: vi.fn().mockResolvedValue([]),
  getActiveManagedRuntimeBinding: vi.fn(),
  fetchFengshenCollectionStatus: vi.fn(),
  diagnoseFengshenCollection: vi.fn(),
  performFengshenCollectionAction: vi.fn(),
  recheckFengshenRemoteLogin: vi.fn()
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
const recheckMock = vi.mocked(recheckFengshenRemoteLogin)
const modalMock = vi.mocked(RemoteLoginModal)

const RECOVERED: UiRemoteLoginRecheckResult = {
  outcome: 'recovered',
  message: '登录已恢复，采集将自动继续。',
  recheckTriggered: true,
  readOnlyGrace: false,
  diagnosis: { ...NONE_DIAGNOSIS, code: 'recovered' }
}

function finishRemoteLogin(result: UiRemoteLoginRecheckResult): void {
  const props = modalMock.mock.calls.at(-1)?.[0]
  if (!props) {
    throw new Error('未打开远程登录')
  }
  act(() => props.onRecheckFinished(result))
}

function orangeButtons(): HTMLElement[] {
  return screen.getAllByRole('button').filter((button) => button.className.includes('bg-[#EA580C]'))
}

async function waitIdle(name: string): Promise<void> {
  await waitFor(() =>
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false)
  )
}

function expectCloudOnlyFooter(container: HTMLElement): void {
  for (const banned of ['采集方式', '本地扩展', '云端托管', '切换为云端托管']) {
    expect(container.textContent).not.toContain(banned)
  }
  expect(screen.queryByRole('button', { name: /切换/ })).toBeNull()
  const footer = container.querySelector('.border-t') as HTMLElement
  expect(footer.textContent).toContain('最近同步成功：')
  expect(footer.textContent).not.toContain('|')
  expect(
    within(footer)
      .getAllByRole('button')
      .map((button) => button.textContent?.trim())
  ).toEqual(['刷新状态'])
}

beforeEach(() => {
  vi.clearAllMocks()
  resetCollectionStatusStore()
  resetCollectionDiagnosisChatCache()
  fetchMock.mockReset().mockResolvedValue(makeStatus())
  diagnoseMock.mockReset().mockResolvedValue(NONE_DIAGNOSIS)
  performMock.mockReset().mockResolvedValue({ ok: true, message: '操作已提交，请留意采集状态。' })
  recheckMock.mockReset().mockResolvedValue(RECOVERED)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('FengshenCollectionPage', () => {
  it('纯白画布、无旧页头，6 项任务使用 3×2 网格', async () => {
    const { container } = renderPage()
    await screen.findByText('数据采集运行正常')
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('bg-[#FFFFFF]')
    expect(root.className).not.toContain('#faf8f5')
    expect(screen.queryByText('观澜 · 经营参谋')).toBeNull()
    expect(screen.getByRole('heading', { name: '日常采集进度' })).toBeTruthy()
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

  const loginExpiredReason = '风神登录已过期，暂时无法更新数据。'

  it.each([
    {
      outcome: 'rechecking',
      message: '正在核查登录情况。',
      expected: '登录复检：正在复检 · 正在核查登录情况。',
      role: 'status',
      tone: 'bg-white'
    },
    {
      outcome: 'recovered',
      message: RECOVERED.message,
      expected: '登录复检：已恢复 · 登录已恢复，采集将自动继续。',
      role: 'status',
      tone: 'bg-[#F3FBF6]'
    },
    {
      outcome: 'needs_attention',
      message: loginExpiredReason,
      expected: '登录复检：仍需处理',
      role: 'alert',
      tone: 'bg-[#FFF8F4]'
    }
  ] as const)(
    '登录复检 $outcome 仅显示右上角浮层，四秒后消失',
    async ({ outcome, message, expected, role, tone }) => {
      const blocked = makeStatus({
        overallStatus: 'paused_login_expired',
        diagnosis: {
          ...NONE_DIAGNOSIS,
          reason: loginExpiredReason,
          suggestedAction: 'unlock_and_retry'
        },
        tasks: makeTasks('paused', loginExpiredReason)
      })
      fetchMock.mockResolvedValueOnce(blocked)
      const { container } = renderPage()
      await waitIdle('远程登录风神')
      expect(screen.queryByRole('button', { name: '一键解除保护并重试' })).toBeNull()
      expect(orangeButtons()).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: '远程登录风神' }))
      expect(screen.getByTestId('remote-login-modal')).toBeTruthy()

      vi.useFakeTimers()
      const recovered = outcome === 'recovered'
      const latest = recovered ? makeStatus() : blocked
      fetchMock.mockResolvedValueOnce(latest)
      const result = { ...RECOVERED, outcome, message }
      await act(async () => finishRemoteLogin(result))
      fireEvent.click(screen.getByRole('button', { name: '关闭远程登录' }))
      expect(screen.queryByTestId('remote-login-modal')).toBeNull()

      const toast = screen.getByRole(role)
      expect(toast.textContent).toBe(expected)
      expect(Array.from(toast.classList)).toEqual(
        expect.arrayContaining(['fixed', 'right-4', 'top-16', 'z-40', tone])
      )
      const regionName = recovered ? '数据采集运行正常' : '采集已暂停 · 登录已过期'
      const mainCard = screen.getByRole('region', { name: regionName })
      expect(mainCard.parentElement?.firstElementChild).toBe(mainCard)
      expect(container.firstElementChild?.firstElementChild).toBe(mainCard.parentElement)
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
      expect(mainCard.querySelectorAll('p')).toHaveLength(1)
      expect(mainCard.textContent).not.toContain('登录复检')
      expect(screen.getAllByText(/登录复检/)).toEqual([toast])
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(getCollectionStatusSnapshot()).toMatchObject({ status: latest, recheckResult: result })

      act(() => vi.advanceTimersByTime(3999))
      expect(screen.getByRole(role)).toBe(toast)
      act(() => vi.advanceTimersByTime(1))
      expect(screen.queryByText(/登录复检/)).toBeNull()
      expect(getCollectionStatusSnapshot().recheckResult).toEqual(result)
    }
  )

  it('刷新失败仅显示四秒浮层，并保留上次状态', async () => {
    renderPage()
    await screen.findByText('数据采集运行正常')
    await waitIdle('刷新状态')
    vi.useFakeTimers()
    fetchMock.mockRejectedValueOnce(new Error('4409 SELECT tenant_id'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刷新状态' }))
    })
    const toast = screen.getByRole('alert')
    expect(toast.textContent).toBe('暂时无法刷新采集状态，请稍后重试。')
    expect(toast.className).toContain('fixed')
    expect(screen.getByRole('region', { name: '数据采集运行正常' }).contains(toast)).toBe(false)
    act(() => {
      vi.advanceTimersByTime(4000)
    })
    expect(screen.queryByRole('alert')).toBeNull()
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
    expect(
      screen.getByRole('progressbar', { name: '实时运营采集进度' }).getAttribute('aria-valuenow')
    ).toBe('0')
  })

  it('采集中显示总进度及已更新、采集中和排队中的独立进度条', async () => {
    const tasks = makeTasks('success').map((task, index): UiCollectionTaskItem => {
      if (index === 3) {
        return { ...task, status: 'running' }
      }
      return index > 3 ? { ...task, status: 'pending', failureSummary: '还没有更新成功。' } : task
    })
    fetchMock.mockResolvedValue(makeStatus({ overallStatus: 'collecting', tasks }))
    renderPage()
    const card = await screen.findByRole('region', { name: '数据正在采集中' })
    expect(within(card).getByText('已完成 3 / 6 项 · 正在同步 KA门店达标')).toBeTruthy()
    const total = within(card).getByRole('progressbar', { name: '整体同步进度' })
    expect(total.getAttribute('aria-valuenow')).toBe('50')
    const tasksSection = screen.getByRole('region', { name: '日常采集进度' })
    expect(within(tasksSection).getByText('已完成 3 / 6 · 正在同步 KA门店达标')).toBeTruthy()
    expect(within(tasksSection).getAllByRole('progressbar')).toHaveLength(6)
    const updated = screen.getByRole('progressbar', { name: '实时运营采集进度' })
    expect(updated.getAttribute('aria-valuenow')).toBe('100')
    expect(updated.className).toContain('bg-[#10B981]')
    expect(updated.closest('li')?.textContent).toContain('已更新')
    const running = screen.getByRole('progressbar', { name: 'KA门店达标采集进度' })
    expect(running.getAttribute('aria-valuenow')).toBe('64')
    expect(running.className).toContain('bg-[#EA580C] animate-pulse')
    expect(running.closest('li')?.textContent).toContain('采集中')
    const pending = screen.getByRole('progressbar', { name: '骑手花名册采集进度' })
    expect(pending.getAttribute('aria-valuenow')).toBe('0')
    expect(pending.parentElement?.className).toContain('bg-[#EFEFEF]')
    expect(pending.closest('li')?.textContent).toContain('排队中')
    expect(screen.queryByText('还没有更新成功。')).toBeNull()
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

  it('switch_to_cloud：不展示切换入口，仅温和提示且不调用 switch_mode', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({
        diagnosis: {
          reason: null,
          suggestion: null,
          suggestedAction: 'switch_to_cloud'
        }
      })
    )
    const { container } = renderPage()
    await screen.findByText('采集需要处理')
    expect(screen.getByText('待处理')).toBeTruthy()
    expect(
      screen.getByText('数据采集暂时未能正常更新，请稍后重试或联系工作人员排查。')
    ).toBeTruthy()
    expectCloudOnlyFooter(container)
    expect(orangeButtons()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: '切换为云端托管' })).toBeNull()
    expect(performMock).not.toHaveBeenCalled()
  })

  const opsReason = '连续更新失败，已自动通知运维团队排查，无需重复扫码，请稍候查看。'
  const opsFallback = '已自动通知运维团队排查，您无需重复扫码，稍后回来查看即可。'

  it.each([
    ['后端原因已包含运维提示', opsReason, opsReason],
    ['后端未提供原因', null, opsFallback],
    ['后端原因未提及运维或排查', '连续更新失败', opsFallback]
  ])('保护锁定：%s 时主卡仅展示一句说明', async (_scenario, reason, expected) => {
    fetchMock.mockResolvedValue(
      makeStatus({
        overallStatus: 'locked',
        diagnosis: { reason, suggestion: opsReason, suggestedAction: 'escalate_to_ops' },
        tasks: makeTasks('failed', opsReason)
      })
    )
    const { container } = renderPage()
    const mainCard = await screen.findByRole('region', { name: '采集已暂停 · 保护锁定' })
    expect(
      Array.from(mainCard.querySelectorAll('p'), (paragraph) => paragraph.textContent)
    ).toEqual([expected])
    expect(container.textContent?.match(/运维/g)).toHaveLength(1)
    expect(container.textContent?.match(/无需重复扫码/g)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '一键解除保护并重试' })).toBeNull()
    expect(screen.queryByRole('button', { name: '远程登录风神' })).toBeNull()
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
    expect(screen.getByText('6 项 · 全部最新')).toBeTruthy()
    expectCloudOnlyFooter(container)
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
    const { container } = renderPage()
    await screen.findByText('采集已暂停 · 登录已过期')
    expect(screen.queryByRole('button', { name: '远程登录风神' })).toBeNull()
    expect(screen.queryByRole('button', { name: '一键解除保护并重试' })).toBeNull()
    expectCloudOnlyFooter(container)
    expect(screen.queryByRole('button', { name: '全部立即更新' })).toBeNull()
    expect(screen.queryByRole('button', { name: '立即刷新实时运营' })).toBeNull()
    expect(screen.getByText('当前账号仅可查看，处理或更新请联系企业管理员。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新状态' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '智能诊断' })).toBeTruthy()
  })

  it('管理员操作正确调用对应 RPC', async () => {
    renderPage()
    await screen.findByText('数据采集运行正常')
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
    const toast = await screen.findByText('操作已提交，请留意采集状态。')
    expect(toast.className).toContain('fixed')
    await waitIdle('刷新状态')
    fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'collecting' }))
    fireEvent.click(screen.getByRole('button', { name: '刷新状态' }))
    await screen.findByText('数据正在采集中')
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('collecting')
  })

  it('点击智能诊断创建并持久化诊断会话，切到参谋对话', async () => {
    renderPage()
    await screen.findByText('数据采集运行正常')
    fireEvent.click(screen.getByRole('button', { name: '智能诊断' }))
    const { sessions, activeSessionId } = getManagedChatStoreSnapshot()
    expect(sessions[0]).toMatchObject({
      sessionId: expect.stringMatching(/^diag-/),
      title: '数据采集诊断',
      kind: 'collection_diagnosis'
    })
    expect(activeSessionId).toBe(sessions[0]?.sessionId)
    const persisted = JSON.parse(window.sessionStorage.getItem('orca.managedChatSessions') ?? '[]')
    expect(persisted[0]).toMatchObject({ sessionId: activeSessionId, kind: 'collection_diagnosis' })
    expect(appStoreActions.setActiveView).toHaveBeenCalledWith('terminal')
    expect(diagnoseMock).not.toHaveBeenCalled()
  })
})

describe('全局采集状态灯', () => {
  it.each([
    ['paused_company_mismatch', '采集已暂停 · 企业不匹配'],
    ['paused_login_expired', '采集已暂停 · 登录过期'],
    ['locked', '采集已暂停']
  ] as [UiCollectionStatus['overallStatus'], string][])(
    '顶栏跟随实时状态 %s 并支持站内跳转',
    async (overallStatus, label) => {
      fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus }))
      render(<ManagedGuanlanShell />)
      const header = within(screen.getByRole('banner'))
      const warning = await header.findByRole('button', { name: label })
      expect(warning.className).toContain('bg-[#E85D1F]/10')
      expect(warning.querySelector('[aria-hidden="true"]')?.className).toContain('bg-current')
      expect(header.queryByText('数据已更新')).toBeNull()
      fireEvent.click(warning)
      expect(appStoreActions.setActiveView).toHaveBeenLastCalledWith('artifacts')
      act(() => setCollectionStatusSnapshot(makeStatus()))
      const normal = await header.findByText('数据已更新')
      expect(normal.closest('summary')?.querySelector('span')?.className).toContain(
        'bg-emerald-500'
      )
      expect(header.queryByText(label)).toBeNull()
      const details = normal.closest('details') as HTMLDetailsElement
      details.open = true
      fireEvent.click(header.getByRole('button', { name: '查看采集状态' }))
      expect(details.open).toBe(false)
      expect(appStoreActions.setActiveView).toHaveBeenCalledTimes(2)
    }
  )

  it('采集中显示进度入口，有异常建议时不亮绿灯', () => {
    expect(
      resolveLiveDataSyncBadgeState({}, makeStatus({ overallStatus: 'collecting' }))
    ).toMatchObject({
      tone: 'normal',
      label: '数据同步中',
      actionLabel: '查看采集进度',
      openCollectionInApp: true
    })
    const status = makeStatus({
      diagnosis: { ...NONE_DIAGNOSIS, suggestedAction: 'switch_to_cloud' }
    })
    expect(resolveLiveDataSyncBadgeState({}, status)).toMatchObject({
      tone: 'warning',
      label: '采集异常'
    })
  })
})

describe('采集诊断对话', () => {
  it.each([
    ['paused_login_expired', '风神登录已过期'],
    ['paused_company_mismatch', '风神登录的企业与当前企业不一致']
  ] as [UiCollectionStatus['overallStatus'], string][])(
    '进入 %s 自动诊断，完成远程登录后复检并报告恢复',
    async (overallStatus, reason) => {
      const conflictingDiagnosis = {
        ...NONE_DIAGNOSIS,
        suggestedAction: 'unlock_and_retry' as const
      }
      diagnoseMock.mockResolvedValueOnce(conflictingDiagnosis)
      fetchMock.mockResolvedValueOnce(
        makeStatus({ overallStatus, diagnosis: conflictingDiagnosis })
      )
      render(<CollectionDiagnosisChatView sessionId="login" />)
      expect(screen.getByText('正在帮您全面核查数据采集状态与登录情况…')).toBeTruthy()
      expect(await screen.findByText(new RegExp(reason))).toBeTruthy()
      expect(diagnoseMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(getCollectionStatusSnapshot().status?.overallStatus).toBe(overallStatus)
      expect(screen.queryByRole('button', { name: '一键修复并重试' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '远程登录风神' }))
      expect(screen.getByTestId('remote-login-modal')).toBeTruthy()
      finishRemoteLogin(RECOVERED)
      fireEvent.click(screen.getByRole('button', { name: '关闭远程登录' }))
      expect(await screen.findByText(/复检完成，数据采集已恢复/)).toBeTruthy()
      expect(screen.getByRole('button', { name: '前往数据采集' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: '远程登录风神' })).toBeNull()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(getCollectionStatusSnapshot()).toMatchObject({
        status: { overallStatus: 'normal' },
        recheckResult: RECOVERED
      })
    }
  )

  it('登录复检仍在进行时反馈进度，不提前宣布采集恢复', async () => {
    const blocked = makeStatus({ overallStatus: 'paused_company_mismatch' })
    fetchMock.mockResolvedValue(blocked)
    render(<CollectionDiagnosisChatView sessionId="rechecking" />)
    fireEvent.click(await screen.findByRole('button', { name: '远程登录风神' }))
    finishRemoteLogin({ ...RECOVERED, outcome: 'rechecking', message: '正在核查登录情况。' })
    fireEvent.click(screen.getByRole('button', { name: '关闭远程登录' }))
    expect(await screen.findByText(/登录复检：正在复检/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '远程登录风神' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '重新检测' })).toBeTruthy()
    expect(screen.queryByText(/数据采集已恢复/)).toBeNull()
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('paused_company_mismatch')
  })

  it('关闭远程登录没有回执时也会检测并保留登录入口', async () => {
    const blocked = makeStatus({ overallStatus: 'paused_login_expired' })
    fetchMock.mockResolvedValue(blocked)
    render(<CollectionDiagnosisChatView sessionId="closed" />)
    fireEvent.click(await screen.findByRole('button', { name: '远程登录风神' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭远程登录' }))
    await waitFor(() => expect(screen.getAllByText(/风神登录已过期/)).toHaveLength(2))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: '远程登录风神' })).toBeTruthy()
  })

  it('发送「我弄好了」后展示用户消息并复检，再进入会话保留完整记录', async () => {
    fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'paused_login_expired' }))
    const view = render(<CollectionDiagnosisChatView sessionId="confirmation" />)
    await screen.findByRole('button', { name: '远程登录风神' })
    fireEvent.change(screen.getByRole('textbox', { name: '回复观澜参谋' }), {
      target: { value: '我弄好了' }
    })
    fireEvent.click(screen.getByRole('button', { name: '发送回复' }))
    const log = screen.getByRole('log')
    expect(within(log).getByText('我弄好了').className).toContain('bg-[#F4F4F4]')
    expect(recheckMock).toHaveBeenCalledTimes(1)
    await within(log).findByText(/复检完成，数据采集已恢复/)
    view.unmount()
    render(<CollectionDiagnosisChatView sessionId="confirmation" />)
    expect(screen.getByText('我弄好了')).toBeTruthy()
    expect(screen.getByText(/复检完成，数据采集已恢复/)).toBeTruthy()
    expect(diagnoseMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('允许管理员一键解除保护并自动复检', async () => {
    fetchMock.mockResolvedValueOnce(
      makeStatus({ diagnosis: { ...NONE_DIAGNOSIS, suggestedAction: 'unlock_and_retry' } })
    )
    render(<CollectionDiagnosisChatView sessionId="repair" />)
    fireEvent.click(await screen.findByRole('button', { name: '一键修复并重试' }))
    expect(await screen.findByText(/处理已提交。当前数据采集正常/)).toBeTruthy()
    expect(performMock).toHaveBeenCalledWith({ action: 'unlock_and_retry' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(diagnoseMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: '一键修复并重试' })).toBeNull()
  })

  it('switch_to_cloud：不提供切换入口，仅温和排障提示且不触发 switch_mode', async () => {
    fetchMock.mockResolvedValueOnce(
      makeStatus({ diagnosis: { ...NONE_DIAGNOSIS, suggestedAction: 'switch_to_cloud' } })
    )
    const { container } = render(<CollectionDiagnosisChatView sessionId="cloud-only" />)
    expect(await screen.findByText(/可以稍后重新检测，如仍未恢复请联系工作人员处理。/)).toBeTruthy()
    for (const banned of ['采集方式', '本地扩展', '云端托管', '切换为云端托管']) {
      expect(container.textContent).not.toContain(banned)
    }
    expect(screen.queryByRole('button', { name: /切换/ })).toBeNull()
    expect(
      within(screen.getByRole('log'))
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['重新检测'])
    expect(performMock).not.toHaveBeenCalled()
  })

  it('系统异常说明已通知运维，仅提供重新检测', async () => {
    diagnoseMock.mockResolvedValueOnce({ ...NONE_DIAGNOSIS, suggestedAction: 'escalate_to_ops' })
    fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'unknown' }))
    render(<CollectionDiagnosisChatView sessionId="ops" />)
    expect(await screen.findByText(/已自动通知运维团队跟进排查/)).toBeTruthy()
    expect(
      within(screen.getByRole('log'))
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['重新检测'])
  })

  it('非管理员没有写操作，快捷确认仅做状态检测', async () => {
    fetchMock.mockResolvedValue(
      makeStatus({ overallStatus: 'paused_company_mismatch', canManage: false })
    )
    render(<CollectionDiagnosisChatView sessionId="read-only" />)
    await screen.findByText(/请联系企业管理员重新登录/)
    expect(screen.queryByRole('button', { name: '远程登录风神' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '我弄好了，帮我复检' }))
    await waitFor(() => expect(screen.getAllByText(/请联系企业管理员重新登录/)).toHaveLength(2))
    expect(diagnoseMock).toHaveBeenCalledTimes(2)
    expect(recheckMock).not.toHaveBeenCalled()
    expect(performMock).not.toHaveBeenCalled()
  })
})
