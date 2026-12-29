// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStoreActions } from '@/store/actions'
import { startStructuredAgentLaunch } from '@/lib/agent-session/launch/structured-agent-session-launch'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  CollectionDiagnosisChatView,
  resetCollectionDiagnosisChatCache
} from './CollectionDiagnosisChatView'
import FengshenCollectionPage from './FengshenCollectionPage'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { COLLECTION_DIAGNOSIS_CHAT_TITLE } from './collection-schedule-model'
import {
  getCollectionStatusSnapshot,
  resetCollectionStatusStore,
  resolveLiveDataSyncBadgeState
} from './collection-status-store'
import {
  getManagedChatStoreSnapshot,
  resetToNewManagedChat,
  type ManagedChatSessionEntry
} from './managed-chat-store'
import * as managedChatStore from './managed-chat-store'
import {
  diagnoseFengshenCollection,
  fetchFengshenCollectionStatus,
  getActiveManagedRuntimeBinding,
  performFengshenCollectionAction,
  recheckFengshenRemoteLogin,
  type UiCollectionDiagnosis,
  type UiCollectionStatus,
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
  resolveDataSyncBadgeState: () => ({ tone: 'normal', label: '数据已更新' })
}))
vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: vi.fn().mockResolvedValue([]),
  getActiveManagedRuntimeBinding: vi.fn(),
  fetchFengshenCollectionStatus: vi.fn(),
  diagnoseFengshenCollection: vi.fn(),
  performFengshenCollectionAction: vi.fn(),
  updateFengshenCollectionSchedule: vi.fn(),
  recheckFengshenRemoteLogin: vi.fn()
}))
vi.mock('./RemoteLoginModal', () => ({
  RemoteLoginModal: vi.fn(({ onClose }: { onClose: () => void }) => (
    <button type="button" data-testid="remote-login-modal" onClick={onClose}>
      关闭远程登录
    </button>
  ))
}))

const TASKS = [
  ['realtime_operations', '实时运营'],
  ['realtime_attendance', '实时考勤'],
  ['shift_plan', '排班计划'],
  ['ka_store_compliance', 'KA门店达标'],
  ['rider_roster', '骑手花名册'],
  ['daily_business_summary', '每日经营汇总']
] as const
const synced = { lastSuccessAt: '2026-12-20T08:30:00+08:00' }
const taskDefaults = { ...synced, status: 'success', failureSummary: null } as const
const NORMAL = '数据采集运行正常'
const EXPIRED = '风神登录已过期，暂时无法更新数据。'
const MISMATCH = '风神登录的企业与当前企业不一致。'
const RECOVERY = /复检完成，数据采集已恢复/
const CLOUD_COPY = /采集方式|本地扩展|云端托管/
const NONE_DIAGNOSIS: UiCollectionDiagnosis = {
  reason: null,
  suggestion: null,
  suggestedAction: 'none'
}
const RECOVERED: UiRemoteLoginRecheckResult = {
  outcome: 'recovered',
  message: '登录已恢复，采集将自动继续。',
  recheckTriggered: true,
  readOnlyGrace: false,
  diagnosis: { ...NONE_DIAGNOSIS, code: 'recovered' }
}
const fetchMock = vi.mocked(fetchFengshenCollectionStatus)
const diagnoseMock = vi.mocked(diagnoseFengshenCollection)
const performMock = vi.mocked(performFengshenCollectionAction)
const recheckMock = vi.mocked(recheckFengshenRemoteLogin)
const launchMock = vi.mocked(startStructuredAgentLaunch)
const bindingMock = vi.mocked(getActiveManagedRuntimeBinding)
const runtimeBinding: NonNullable<ReturnType<typeof getActiveManagedRuntimeBinding>> = {
  environment: {
    id: 'env-1',
    name: '观澜测试',
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: 1,
    runtimeId: 'runtime-1',
    preferredEndpointId: 'ep-1',
    endpoints: []
  },
  target: { kind: 'environment', environmentId: 'env-1' },
  executionHostId: toRuntimeExecutionHostId('env-1')
}
const launchSession: ReturnType<typeof startStructuredAgentLaunch> = {
  joined: false,
  sessionId: 'chat-diag-ai-1',
  executionHostId: toRuntimeExecutionHostId('env-1'),
  launchResult: new Promise<never>(() => {}),
  isVisibilityUnknown: () => false,
  releaseCallerAfterUnknownOutcome: () => false
}

function makeStatus(overrides: Partial<UiCollectionStatus> = {}): UiCollectionStatus {
  return {
    overallStatus: 'normal',
    mode: 'cloud',
    ...synced,
    canManage: true,
    diagnosis: NONE_DIAGNOSIS,
    tasks: TASKS.map(([taskKey, name]) => ({ taskKey, name, ...taskDefaults })),
    ...overrides
  }
}

function finishRemoteLogin(result: UiRemoteLoginRecheckResult): void {
  const props = vi.mocked(RemoteLoginModal).mock.calls.at(-1)?.[0]
  act(() => props?.onRecheckFinished(result))
}

const button = (name: string): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', { name })
const findCard = (name: string): Promise<HTMLElement> => screen.findByRole('region', { name })
const waitIdle = (name: string): Promise<void> =>
  waitFor(() => expect(button(name).disabled).toBe(false))
const orangeButtons = (): HTMLElement[] =>
  screen.getAllByRole('button').filter((item) => item.className.includes('bg-[#EA580C]'))

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  resetCollectionStatusStore()
  resetCollectionDiagnosisChatCache()
  resetToNewManagedChat()
  fetchMock.mockReset().mockResolvedValue(makeStatus())
  diagnoseMock.mockReset().mockResolvedValue(NONE_DIAGNOSIS)
  performMock.mockReset().mockResolvedValue({ ok: true, message: '操作已提交，请留意采集状态。' })
  recheckMock.mockReset().mockResolvedValue(RECOVERED)
  bindingMock.mockReset().mockReturnValue(runtimeBinding)
  launchMock.mockReset().mockReturnValue(launchSession)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('FengshenCollectionPage', () => {
  it('正常态：纯白画布、翠绿主卡、无旧页头，六项任务自适应排列', async () => {
    const { container } = render(<FengshenCollectionPage />)
    const card = await findCard(NORMAL)
    expect(container.firstElementChild?.className).toContain('bg-[#FFFFFF]')
    expect(card.className).toContain('bg-[#F3FBF6]')
    expect(within(card).getByText('同步中')).toBeTruthy()
    expect(screen.queryByText('观澜 · 经营参谋')).toBeNull()
    const grid = container.querySelector('ul.grid') as HTMLElement
    expect(Array.from(grid.classList)).toEqual(
      expect.arrayContaining(['grid-cols-1', 'sm:grid-cols-2', 'lg:grid-cols-3'])
    )
    for (const [, name] of TASKS) {
      expect(within(grid).getByText(name)).toBeTruthy()
    }
    expect(orangeButtons()).toEqual([])
  })
  it('企业不匹配仅显示一次原因，唯一暖橙操作打开远程登录', async () => {
    const status = makeStatus({ overallStatus: 'paused_company_mismatch' })
    status.diagnosis = { reason: MISMATCH, suggestion: null, suggestedAction: 'company_mismatch' }
    status.tasks = status.tasks.map((task) => ({
      ...task,
      status: 'failed',
      failureSummary: MISMATCH
    }))
    fetchMock.mockResolvedValue(status)
    const onOpenRemoteLoginModal = vi.fn()
    render(<FengshenCollectionPage onOpenRemoteLoginModal={onOpenRemoteLoginModal} />)
    const card = await findCard('采集已暂停 · 企业不匹配')
    expect(card.className).toContain('bg-[#FFF8F4]')
    expect(screen.getAllByText(MISMATCH)).toHaveLength(1)
    expect(screen.queryByText('一键解除保护并重试')).toBeNull()
    expect(orangeButtons()).toEqual([button('远程登录风神')])
    await waitIdle('远程登录风神')
    fireEvent.click(button('远程登录风神'))
    expect(onOpenRemoteLoginModal).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('remote-login-modal')).toBeNull()
  })
  const rechecks = [
    ['rechecking', '正在核查登录情况。', '登录复检：正在复检', 'status', 'bg-white'],
    ['recovered', RECOVERED.message, '登录复检：已恢复', 'status', 'bg-[#F3FBF6]'],
    ['needs_attention', EXPIRED, '登录复检：仍需处理', 'alert', 'bg-[#FFF8F4]']
  ] as const
  it.each(rechecks)('复检 %s 用右上角浮层', async (outcome, message, text, role, tone) => {
    const blocked = makeStatus({
      overallStatus: 'paused_login_expired',
      diagnosis: { ...NONE_DIAGNOSIS, reason: EXPIRED, suggestedAction: 'unlock_and_retry' }
    })
    fetchMock.mockResolvedValueOnce(blocked)
    const { container } = render(<FengshenCollectionPage />)
    await waitIdle('远程登录风神')
    expect(orangeButtons()).toEqual([button('远程登录风神')])
    fireEvent.click(button('远程登录风神'))
    vi.useFakeTimers()
    const status = outcome === 'recovered' ? makeStatus() : blocked
    const result = { ...RECOVERED, outcome, message }
    fetchMock.mockResolvedValueOnce(status)
    await act(async () => finishRemoteLogin(result))
    fireEvent.click(button('关闭远程登录'))
    const toast = screen.getByRole(role)
    expect(toast.textContent).toBe(outcome === 'needs_attention' ? text : `${text} · ${message}`)
    expect(Array.from(toast.classList)).toEqual(
      expect.arrayContaining(['fixed', 'right-4', 'top-16', 'z-40', tone])
    )
    expect(container.querySelector('section')?.contains(toast)).toBe(false)
    expect(screen.getAllByText(/登录复检/)).toEqual([toast])
    expect(getCollectionStatusSnapshot()).toMatchObject({ status, recheckResult: result })
    act(() => vi.advanceTimersByTime(4000))
    expect(screen.queryByText(/登录复检/)).toBeNull()
  })
  it('刷新失败仅显示浮层，并保留上次状态', async () => {
    const { container } = render(<FengshenCollectionPage />)
    await waitIdle('刷新状态')
    vi.useFakeTimers()
    fetchMock.mockRejectedValueOnce(new Error('4409 SELECT tenant_id'))
    await act(async () => void fireEvent.click(button('刷新状态')))
    const toast = screen.getByRole('alert')
    expect(toast.textContent).toBe('暂时无法刷新采集状态，请稍后重试。')
    expect(toast.className).toContain('fixed')
    expect(container.querySelector('section')?.contains(toast)).toBe(false)
    act(() => vi.advanceTimersByTime(4000))
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it.each(['collecting', 'normal'] as const)('%s 的任务卡', async (overallStatus) => {
    const status = makeStatus({ overallStatus })
    const collecting = overallStatus === 'collecting'
    const reason = '考勤数据更新超时，请稍后重试。'
    status.tasks = status.tasks.map((task, i) => {
      if (!collecting) {
        return i === 1 ? { ...task, status: 'failed', failureSummary: reason } : task
      }
      return i < 3 ? task : { ...task, status: i === 3 ? 'running' : 'pending' }
    })
    fetchMock.mockResolvedValue(status)
    render(<FengshenCollectionPage />)
    const card = await findCard(collecting ? '数据正在采集中' : NORMAL)
    if (collecting) {
      expect(within(card).getByText('已完成 3 / 6 项 · 正在同步 KA门店达标')).toBeTruthy()
      const progress = { 实时运营: '100', KA门店达标: '64', 骑手花名册: '0' }
      for (const [name, value] of Object.entries(progress)) {
        const bar = screen.getByRole('progressbar', { name: `${name}采集进度` })
        expect(bar.getAttribute('aria-valuenow')).toBe(value)
      }
    } else {
      expect(screen.getAllByText(reason)).toHaveLength(1)
      expect(screen.getByText('实时考勤').closest('li')?.textContent).toContain(reason)
      expect(screen.getByText('6 项 · 1 项更新失败')).toBeTruthy()
    }
  })
  it.each(['已通知运维团队排查，无需重复扫码。', null, '连续更新失败'])(
    '保护锁定：原因 %s 时主卡只显示一句运维说明',
    async (reason) => {
      fetchMock.mockResolvedValue(
        makeStatus({
          overallStatus: 'locked',
          diagnosis: { ...NONE_DIAGNOSIS, reason, suggestedAction: 'escalate_to_ops' }
        })
      )
      render(<FengshenCollectionPage />)
      const card = await findCard('采集已暂停 · 保护锁定')
      const copy = '已自动通知运维团队排查，您无需重复扫码，稍后回来查看即可。'
      expect(Array.from(card.querySelectorAll('p'), (item) => item.textContent)).toEqual([
        reason?.includes('运维') ? reason : copy
      ])
      expect(orangeButtons()).toEqual([])
      expect(button('智能诊断')).toBeTruthy()
    }
  )
  it.each([false, true])('不显示云端切换或写操作；只读账号：%s', async (readOnly) => {
    const status = makeStatus({ canManage: !readOnly })
    status.overallStatus = readOnly ? 'paused_login_expired' : 'normal'
    status.diagnosis = {
      ...NONE_DIAGNOSIS,
      suggestedAction: readOnly ? 'relogin_required' : 'switch_to_cloud'
    }
    fetchMock.mockResolvedValue(status)
    const { container } = render(<FengshenCollectionPage />)
    await findCard(readOnly ? '采集已暂停 · 登录已过期' : '采集需要处理')
    expect(container.textContent).not.toMatch(CLOUD_COPY)
    const footer = container.querySelector('.border-t') as HTMLElement
    expect(footer.textContent).toContain('最近同步成功：')
    expect(within(footer).getAllByRole('button')).toEqual([button('刷新状态')])
    expect(orangeButtons()).toEqual([])
    expect(button('智能诊断')).toBeTruthy()
    expect(performMock).not.toHaveBeenCalled()
  })
  it('管理员可解除保护、更新全部或单项，并刷新全局状态', async () => {
    const diagnosis = { ...NONE_DIAGNOSIS, suggestedAction: 'unlock_and_retry' as const }
    fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'locked', diagnosis }))
    render(<FengshenCollectionPage />)
    for (const [name, payload] of [
      ['一键解除保护并重试', { action: 'unlock_and_retry' }],
      ['全部立即更新', { action: 'trigger' }],
      ['立即刷新实时考勤', { action: 'trigger', taskKey: 'realtime_attendance' }]
    ] as const) {
      await waitIdle(name)
      fireEvent.click(button(name))
      await waitFor(() => expect(performMock).toHaveBeenCalledWith(payload))
    }
    await waitIdle('刷新状态')
    fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'collecting' }))
    fireEvent.click(button('刷新状态'))
    await findCard('数据正在采集中')
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('collecting')
  })
  it('点击智能诊断发起真观澜 AI 会话并切到参谋对话', async () => {
    launchMock.mockReturnValue(launchSession)
    render(<FengshenCollectionPage />)
    await findCard(NORMAL)
    fireEvent.click(button('智能诊断'))
    await waitFor(() => expect(launchMock).toHaveBeenCalledOnce())
    const launchInput = JSON.stringify(launchMock.mock.calls[0] ?? [])
    for (const keyword of [
      '整体采集状态',
      '日常和低频任务',
      '单项解锁并重试',
      '错峰同步建议',
      '远程登录风神',
      '扫码续签',
      '2 小时自愈上限',
      '脱敏',
      '平台运维'
    ]) {
      expect(launchInput).toContain(keyword)
    }
    await waitFor(() => {
      const { sessions, activeSessionId } = getManagedChatStoreSnapshot()
      expect(activeSessionId).toBe('chat-diag-ai-1')
      expect(sessions[0]).toMatchObject({
        sessionId: 'chat-diag-ai-1',
        title: COLLECTION_DIAGNOSIS_CHAT_TITLE
      })
    })
    expect(getManagedChatStoreSnapshot().sessions[0]).not.toMatchObject({
      kind: 'collection_diagnosis'
    })
    expect(appStoreActions.setActiveView).toHaveBeenCalledWith('terminal')
    expect(diagnoseMock).not.toHaveBeenCalled()
  })
  it('智能诊断防连点：打开期间按钮禁用，仅发起一次会话', async () => {
    let resolveSession: ((value: ManagedChatSessionEntry | null) => void) | null = null
    const spy = vi.spyOn(managedChatStore, 'startNewManagedAdvisorChat').mockImplementation(
      () =>
        new Promise<ManagedChatSessionEntry | null>((resolve) => {
          resolveSession = resolve
        })
    )
    render(<FengshenCollectionPage />)
    await findCard(NORMAL)
    fireEvent.click(button('智能诊断'))
    await waitFor(() => expect(button('正在打开诊断…').disabled).toBe(true))
    expect(button('正在打开诊断…').getAttribute('aria-busy')).toBe('true')
    fireEvent.click(button('正在打开诊断…'))
    expect(spy).toHaveBeenCalledOnce()
    await act(async () => {
      resolveSession?.(null)
    })
    await waitFor(() => expect(button('智能诊断').disabled).toBe(false))
    expect(spy).toHaveBeenCalledOnce()
    spy.mockRestore()
  })
  it('登录会话断开时智能诊断提示重新登录', async () => {
    bindingMock.mockReturnValue(null)
    render(<FengshenCollectionPage />)
    await findCard(NORMAL)
    fireEvent.click(button('智能诊断'))
    const toast = await screen.findByRole('alert')
    expect(toast.textContent).toContain('重新登录')
    expect(launchMock).not.toHaveBeenCalled()
    await waitFor(() => expect(button('智能诊断').disabled).toBe(false))
  })
  it('智能诊断启动失败时提示稍后重试且不崩溃', async () => {
    launchMock.mockImplementation(() => {
      throw new Error('launch failed')
    })
    render(<FengshenCollectionPage />)
    await findCard(NORMAL)
    fireEvent.click(button('智能诊断'))
    const toast = await screen.findByRole('alert')
    expect(toast.textContent).toContain('请稍后重试')
    await waitFor(() => expect(button('智能诊断').disabled).toBe(false))
    const spy = vi
      .spyOn(managedChatStore, 'startNewManagedAdvisorChat')
      .mockRejectedValue(new Error('chat failed'))
    fireEvent.click(button('智能诊断'))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('暂时无法打开智能诊断对话，请稍后重试。')
    )
    await waitFor(() => expect(button('智能诊断').disabled).toBe(false))
    spy.mockRestore()
  })
})

describe('全局采集状态灯', () => {
  it('桌面展开没有主区顶栏，仍刷新全局采集状态', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'paused_company_mismatch' }))
    await act(async () => void render(<ManagedGuanlanShell />))
    expect(getCollectionStatusSnapshot().status?.overallStatus).toBe('paused_company_mismatch')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(screen.queryByRole('banner')).toBeNull()
  })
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
  it.each(['paused_login_expired', 'paused_company_mismatch'] as const)(
    '%s 关闭远程登录后可复检并恢复',
    async (overallStatus) => {
      const diagnosis = { ...NONE_DIAGNOSIS, suggestedAction: 'unlock_and_retry' as const }
      fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus, diagnosis }))
      diagnoseMock.mockResolvedValueOnce(diagnosis)
      render(<CollectionDiagnosisChatView sessionId="login" />)
      fireEvent.click(await screen.findByRole('button', { name: '远程登录风神' }))
      expect(screen.queryByText('一键修复并重试')).toBeNull()
      expect(getCollectionStatusSnapshot().status?.overallStatus).toBe(overallStatus)
      finishRemoteLogin(RECOVERED)
      fireEvent.click(button('关闭远程登录'))
      expect(await screen.findByText(RECOVERY)).toBeTruthy()
      expect(button('前往数据采集')).toBeTruthy()
      expect(getCollectionStatusSnapshot().recheckResult).toEqual(RECOVERED)
    }
  )
  it.each(['rechecking', null] as const)('登录回执 %s 未确认恢复', async (outcome) => {
    fetchMock.mockResolvedValue(makeStatus({ overallStatus: 'paused_login_expired' }))
    render(<CollectionDiagnosisChatView sessionId="pending" />)
    fireEvent.click(await screen.findByRole('button', { name: '远程登录风神' }))
    if (outcome) {
      finishRemoteLogin({ ...RECOVERED, outcome, message: '正在核查登录情况。' })
    }
    fireEvent.click(button('关闭远程登录'))
    await screen.findByRole('button', { name: '重新检测' })
    expect(screen.queryByText(RECOVERY)).toBeNull()
    expect(button('远程登录风神')).toBeTruthy()
  })
  it('发送「我弄好了」复检，再进入会话保留记录', async () => {
    fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'paused_login_expired' }))
    const view = render(<CollectionDiagnosisChatView sessionId="confirmation" />)
    await screen.findByRole('button', { name: '远程登录风神' })
    fireEvent.change(screen.getByRole('textbox', { name: '回复观澜参谋' }), {
      target: { value: '我弄好了' }
    })
    fireEvent.click(button('发送回复'))
    expect(await screen.findByText(RECOVERY)).toBeTruthy()
    expect(recheckMock).toHaveBeenCalledOnce()
    view.unmount()
    render(<CollectionDiagnosisChatView sessionId="confirmation" />)
    expect(screen.getByText('我弄好了')).toBeTruthy()
    expect(screen.getByText(RECOVERY)).toBeTruthy()
    expect(diagnoseMock).toHaveBeenCalledOnce()
  })
  it('管理员可一键解除保护并自动复检', async () => {
    diagnoseMock.mockResolvedValueOnce({ ...NONE_DIAGNOSIS, suggestedAction: 'unlock_and_retry' })
    render(<CollectionDiagnosisChatView sessionId="repair" />)
    fireEvent.click(await screen.findByRole('button', { name: '一键修复并重试' }))
    expect(await screen.findByText(/处理已提交。当前数据采集正常/)).toBeTruthy()
    expect(performMock).toHaveBeenCalledWith({ action: 'unlock_and_retry' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(diagnoseMock).toHaveBeenCalledTimes(2)
  })
  it.each(['switch_to_cloud', 'escalate_to_ops', 'none'] as const)(
    '诊断 %s 不提供写操作',
    async (suggestedAction) => {
      diagnoseMock.mockResolvedValueOnce({ ...NONE_DIAGNOSIS, suggestedAction })
      if (suggestedAction === 'none') {
        const overallStatus = 'paused_company_mismatch'
        fetchMock.mockResolvedValue(makeStatus({ overallStatus, canManage: false }))
      } else if (suggestedAction === 'escalate_to_ops') {
        fetchMock.mockResolvedValueOnce(makeStatus({ overallStatus: 'unknown' }))
      }
      const { container } = render(<CollectionDiagnosisChatView sessionId={suggestedAction} />)
      if (suggestedAction === 'none') {
        await screen.findByText(/请联系企业管理员重新登录/)
        expect(screen.queryByRole('button', { name: '远程登录风神' })).toBeNull()
        fireEvent.click(button('我弄好了，帮我复检'))
        await waitFor(() => expect(diagnoseMock).toHaveBeenCalledTimes(2))
      } else {
        await screen.findByRole('button', { name: '重新检测' })
        expect(within(screen.getByRole('log')).getAllByRole('button')).toEqual([button('重新检测')])
      }
      expect(container.textContent).not.toMatch(CLOUD_COPY)
      expect(recheckMock).not.toHaveBeenCalled()
      expect(performMock).not.toHaveBeenCalled()
    }
  )
})
