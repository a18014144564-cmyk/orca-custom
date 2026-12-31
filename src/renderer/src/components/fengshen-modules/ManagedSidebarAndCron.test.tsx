// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps, Key, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStoreActions } from '@/store/actions'
import { resetCollectionStatusStore, setCollectionStatusSnapshot } from './collection-status-store'
import { deleteManagedCronJob, upsertManagedCronJob } from './cron-jobs-store'
import type { CronDetailPage } from './CronDetailPage'
import type { CronEditorPage } from './CronEditorPage'
import { refreshDingTalkQuota } from './dingtalk-status-store'
import FengshenCronPage from './FengshenCronPage'
import {
  callFengshenRpc,
  fetchFengshenCollectionStatus,
  logoutManagedWebSession
} from './fengshen-rpc-client'
import type { UiCollectionStatus } from './fengshen-rpc-client'
import {
  deleteManagedChatSession,
  resetToNewManagedChat,
  selectManagedChatSession,
  startNewManagedAdvisorChat
} from './managed-chat-store'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { ManagedSidebarNav } from './ManagedSidebarNav'
import type { ModuleReportPage } from './ModuleReportPage'
import type * as TypesModule from './types'
import type { ManagedCronJob, ManagedCronRunRecord } from './types'
import {
  getUsageQuotaSnapshot,
  resetUsageQuotaStore,
  setUsageQuotaSummaryForTest
} from './usage-quota-store'
import type { UsageSummary } from './usage-quota-store'

vi.mock('@/store/actions', () => ({
  appStoreActions: {
    setActiveView: vi.fn(),
    openPluginsPage: vi.fn(),
    openAutomationsPage: vi.fn()
  }
}))
const appView = vi.hoisted(() => ({ current: 'terminal' }))
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: () => appView.current }))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: ReactNode }) => children
}))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => <p>参谋首页</p> }))
const chat = vi.hoisted(() => {
  type Session = {
    sessionId: string
    title: string
    createdAt: number
    kind: 'advisor' | 'collection_diagnosis'
  }
  type State = { sessions: Session[]; activeSessionId: string | null }
  let state: State = { sessions: [], activeSessionId: null }
  let counter = 0
  const listeners = new Set<() => void>()
  function publish(next: State): void {
    state = next
    listeners.forEach((listener) => listener())
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    snapshot: () => state,
    reset: () => publish({ sessions: [], activeSessionId: null }),
    select: (activeSessionId: string | null) => publish({ ...state, activeSessionId }),
    remove: (id: string) =>
      publish({
        sessions: state.sessions.filter((item) => item.sessionId !== id),
        activeSessionId: state.activeSessionId === id ? null : state.activeSessionId
      }),
    add(kind: Session['kind'], title: string): Session {
      const item = {
        sessionId: `${kind === 'advisor' ? 'chat' : 'diag'}-${++counter}`,
        title,
        kind,
        createdAt: Date.now()
      }
      publish({ sessions: [item, ...state.sessions], activeSessionId: item.sessionId })
      return item
    }
  }
})
vi.mock('./managed-chat-store', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    groupChatSessionsByRecency: <T extends { createdAt: number }>(sessions: readonly T[]) =>
      sessions.length
        ? [
            {
              key: 'today',
              label: '今天',
              items: [...sessions].sort((a, b) => b.createdAt - a.createdAt)
            }
          ]
        : [],
    useManagedChatStore: () => useSyncExternalStore(chat.subscribe, chat.snapshot),
    refreshManagedChatHistory: vi.fn(),
    resetToNewManagedChat: vi.fn(() => chat.select(null)),
    selectManagedChatSession: vi.fn(chat.select),
    startNewManagedAdvisorChat: vi.fn((options?: { title?: string }) =>
      chat.add('advisor', options?.title?.trim() || '参谋对话')
    ),
    startCollectionDiagnosisChat: vi.fn((options?: { title?: string }) =>
      chat.add('collection_diagnosis', options?.title?.trim() || '数据采集诊断')
    ),
    deleteManagedChatSession: vi.fn(async (id: string) => {
      chat.remove(id)
      return { ok: true }
    })
  }
})
vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: vi.fn(),
  fetchFengshenCollectionStatus: vi.fn(),
  getActiveManagedRuntimeBinding: vi.fn(),
  logoutManagedWebSession: vi.fn()
}))
vi.mock('./dingtalk-status-store', () => ({
  useDingTalkStore: () => ({
    loaded: true,
    checking: false,
    connection: { status: 'connected' },
    quota: { remaining: 1234 }
  }),
  refreshDingTalkStatus: vi.fn(),
  refreshDingTalkQuota: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('./types', async (importOriginal) => ({
  ...(await importOriginal<typeof TypesModule>()),
  readStoredManagedUserSummary: () => ({ collectStatus: 'ok', role: 'owner', displayName: 'demo' }),
  formatScheduleLabel: () => '每天早上 8 点'
}))
vi.mock('./cron-jobs-store', async () => {
  const { useSyncExternalStore } = await import('react')
  let jobs: ManagedCronJob[] = []
  const listeners = new Set<() => void>()
  const publish = (next: ManagedCronJob[]): void => {
    jobs = next
    listeners.forEach((listener) => listener())
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const update = (id: string, change: (job: ManagedCronJob) => ManagedCronJob) =>
    publish(jobs.map((job) => (job.id === id ? change(job) : job)))
  return {
    useManagedCronJobs: () => useSyncExternalStore(subscribe, () => jobs),
    upsertManagedCronJob: (job: ManagedCronJob) =>
      publish([...jobs.filter((item) => item.id !== job.id), job]),
    deleteManagedCronJob: (id: string) => publish(jobs.filter((job) => job.id !== id)),
    toggleManagedCronJob: (id: string) => update(id, (job) => ({ ...job, enabled: !job.enabled })),
    appendManagedCronRun: (id: string, record: ManagedCronRunRecord) =>
      update(id, (job) => ({ ...job, runs: [record, ...job.runs] }))
  }
})
vi.mock('./CronEditorPage', () => ({
  CronEditorPage: ({ initialJob, onBack, onSubmit }: ComponentProps<typeof CronEditorPage>) => (
    <>
      <h1>{initialJob ? `编辑${initialJob.name}` : '选择早报内容'}</h1>
      {mockAction('返回', onBack)}
      {mockAction('保存', () => void onSubmit(initialJob ?? PUSH_JOB))}
    </>
  )
}))
vi.mock('./CronDetailPage', () => ({
  CronDetailPage: ({
    job,
    onBack,
    onEdit,
    onDelete,
    onViewRunReport
  }: ComponentProps<typeof CronDetailPage>) => (
    <>
      <h1>{job.name}详情</h1>
      {mockAction('返回列表', onBack)}
      {mockAction('编辑设置', onEdit)}
      {mockAction('删除', onDelete)}
      {job.runs.map((record) => mockAction('查看报表', () => onViewRunReport(record), record.id))}
    </>
  )
}))
vi.mock('./ModuleReportPage', () => ({
  ModuleReportPage: ({
    title,
    badgeLabel,
    backLabel,
    onBack,
    onBringToChat
  }: ComponentProps<typeof ModuleReportPage>) => (
    <>
      <h1>{title}</h1>
      <p>{badgeLabel}</p>
      {mockAction(backLabel, onBack)}
      {mockAction('带入对话', onBringToChat)}
    </>
  )
}))
function mockAction(label: ReactNode, onClick?: () => void, key?: Key): React.JSX.Element {
  return (
    <button type="button" key={key} onClick={onClick}>
      {label}
    </button>
  )
}

const REPORT_JOB: ManagedCronJob = {
  id: 'report',
  mode: 'zero_token',
  name: '经营早报',
  moduleId: 'overview',
  moduleScope: 'official',
  moduleTitle: '每日经营汇总',
  preset: { mode: 'zero_token', frequency: 'daily', time: '08:00', intervalMinutes: 15 },
  cronExpr: '0 8 * * *',
  enabled: true,
  lastStatus: 'idle',
  runs: []
}
const PUSH_JOB: ManagedCronJob = {
  ...REPORT_JOB,
  id: 'push',
  mode: 'dws_poll',
  name: '门店提醒',
  moduleTitle: '钉钉协同动态',
  enabled: false,
  preset: { mode: 'dws_poll', frequency: 'interval', time: '09:00', intervalMinutes: 30 }
}
const rpc = vi.mocked(callFengshenRpc)
function status(overallStatus: UiCollectionStatus['overallStatus']): UiCollectionStatus {
  return {
    overallStatus,
    mode: 'cloud',
    lastSuccessAt: '2026-12-20T08:30:00+08:00',
    canManage: true,
    tasks: [],
    diagnosis: { reason: null, suggestion: null, suggestedAction: 'none' }
  }
}
function viewport(matches: boolean): void {
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }))
}
function button(name: string): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name })
}
function click(name: string): void {
  fireEvent.click(button(name))
}
const openDetail = (name: string): boolean =>
  fireEvent.click(
    within(screen.getByRole('article', { name })).getByRole('button', { name: '详情' })
  )
function expectMinimalBanner(): HTMLElement {
  const banner = within(screen.getByRole('banner'))
  const expand = banner.getByRole('button', { name: '展开侧边栏' })
  expect(banner.getAllByRole('button')).toEqual([expand])
  expect(banner.queryByTestId('sidebar-collection-status')).toBeNull()
  expect(banner.queryByText(/观澜|经营参谋|采集|数据已更新/)).toBeNull()
  return expand
}

beforeEach(() => {
  vi.clearAllMocks()
  chat.reset()
  appView.current = 'terminal'
  window.localStorage.clear()
  resetCollectionStatusStore()
  resetUsageQuotaStore()
  vi.mocked(fetchFengshenCollectionStatus).mockResolvedValue(status('normal'))
  rpc.mockReset().mockResolvedValue({})
  deleteManagedCronJob(REPORT_JOB.id)
  deleteManagedCronJob(PUSH_JOB.id)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function makeQuota(canManageTeam: boolean, used: number, cap: number | null): UsageSummary {
  const remaining = cap === null ? null : Math.max(0, cap - used)
  return {
    period: 'today',
    canManageTeam,
    unit: 'compute_points',
    tierBreakdown: null,
    tierBreakdownPoints: null,
    leaderboard: null,
    company: {
      monthlyQuota: cap,
      monthlyQuotaPoints: cap,
      usedToday: used,
      usedMonth: used,
      usedTodayPoints: used,
      usedMonthPoints: used,
      requestsToday: 2,
      requestsMonth: 2,
      remainingMonth: remaining,
      remainingMonthPoints: remaining,
      usagePercent: cap === null ? null : (used / cap) * 100,
      quotaExceededMonth: false
    },
    personal: {
      dailyCap: cap,
      dailyCapPoints: cap,
      usedToday: used,
      usedMonth: used,
      usedTodayPoints: used,
      usedMonthPoints: used,
      requestsToday: 2,
      requestsMonth: 2,
      remainingToday: remaining,
      remainingTodayPoints: remaining,
      capExceededToday: false
    }
  }
}
describe('侧边栏账号与额度进度融合卡', () => {
  it.each([
    [true, 320, 2000, '剩余 1,680 / 2,000', '16%', 'bg-emerald-500'],
    [true, 1600, 2000, '剩余 400 / 2,000', '80%', 'bg-[#EA580C]'],
    [true, 2000, 2000, '剩余 0 / 2,000', '100%', 'bg-red-500'],
    [true, 0, null, '观澜算力 · 不限量', null, null],
    [false, 100, 200, '剩余 100 / 200', '50%', 'bg-emerald-500'],
    [false, 0, null, '观澜算力 · 不限量', null, null]
  ] as const)(
    '根据权限 %s、已用 %s 与上限 %s 静默显示余量',
    async (manager, used, cap, label, percent, color) => {
      rpc.mockResolvedValueOnce(makeQuota(manager, used, cap))
      const navigate = vi.fn()
      render(<ManagedSidebarNav onNavigate={navigate} />)
      const entry = await screen.findByTestId('sidebar-quota-entry')
      expect(rpc.mock.calls).toEqual([['fengshen.usage.summary', { period: 'today' }]])
      const fill = entry.querySelector('[aria-hidden] > span')
      expect(entry.textContent).toBe(`${label}${percent ?? ''}`)
      expect(color === null ? fill === null : fill?.classList.contains(color)).toBe(true)
      const avatar = screen.getByRole('button', { name: '修改公司头像简称' })
      expect(entry.closest('.bg-white')?.contains(avatar)).toBe(true)
      expect(avatar.className.split(' ')).toContain('size-7')
      click('退出登录')
      expect(logoutManagedWebSession).toHaveBeenCalledOnce()
      fireEvent.click(entry)
      expect(appStoreActions.setActiveView).toHaveBeenCalledWith('activity')
      expect(navigate).toHaveBeenCalledOnce()
    }
  )
  it('读取失败静默隐藏进度，不重试或展示报错', async () => {
    rpc.mockRejectedValueOnce(new Error('user_id TokenSwitch'))
    await act(async () => {
      render(<ManagedSidebarNav />)
    })
    expect(getUsageQuotaSnapshot()).toMatchObject({
      summary: null,
      loaded: true,
      loading: false,
      error: false
    })
    expect(rpc).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('sidebar-quota-entry')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toMatch(/user_id|tokenswitch/i)
  })
})

describe('观澜侧边栏', () => {
  beforeEach(() => setUsageQuotaSummaryForTest(null))
  it('融合品牌和采集副行，随状态更新并支持两个站内入口', () => {
    const navigate = vi.fn()
    setCollectionStatusSnapshot(status('paused_company_mismatch'))
    render(<ManagedSidebarNav onNavigate={navigate} />)
    const brand = button('观澜 经营参谋')
    expect(within(brand).getByText('观澜')).toBeTruthy()
    expect(within(brand).getByText('经营参谋')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '新建对话' })).toBeNull()
    expect(screen.getAllByRole('button', { name: '新对话' })).toHaveLength(1)
    const badge = screen.getByTestId('sidebar-collection-status')
    expect(badge.getAttribute('title')).toBeTruthy()
    const dot = badge.querySelector('[aria-hidden="true"]')
    expect(badge.textContent).toBe('采集已暂停 · 企业不匹配')
    expect(dot?.className).toContain('bg-[#EA580C]')
    expect(dot?.className).not.toContain('animate-pulse')
    act(() => setCollectionStatusSnapshot(status('collecting')))
    expect(badge.textContent).toBe('数据同步中')
    expect(dot?.className).toContain('animate-pulse motion-reduce:animate-none')
    act(() => setCollectionStatusSnapshot(status('normal')))
    expect(badge.textContent).toBe('数据已更新')
    expect(dot?.className).toContain('bg-[#059669]')
    fireEvent.click(brand)
    expect(resetToNewManagedChat).toHaveBeenCalledOnce()
    fireEvent.click(badge)
    expect(appStoreActions.setActiveView).toHaveBeenCalledWith('artifacts')
    expect(navigate).toHaveBeenCalledTimes(2)
  })
  it('管理与配置默认收起带待办提示，展开可见子项，切到子视图自动展开', () => {
    setCollectionStatusSnapshot(status('collecting'))
    const { rerender } = render(<ManagedSidebarNav />)
    const toggle = screen.getByRole('button', { name: /管理与配置/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('同步中')
    expect(screen.queryByRole('button', { name: '数据采集' })).toBeNull()
    expect(screen.queryByRole('button', { name: /钉钉连接/ })).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: /管理与配置/ }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: '数据采集' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /钉钉连接/ }).textContent).toContain('已连接')
    fireEvent.click(screen.getByRole('button', { name: /管理与配置/ }))
    expect(screen.getByRole('button', { name: /管理与配置/ }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: '数据采集' })).toBeNull()
    appView.current = 'artifacts'
    rerender(<ManagedSidebarNav />)
    expect(screen.getByRole('button', { name: /管理与配置/ }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: '数据采集' }).getAttribute('aria-current')).toBe('page')
  })
  it('桌面展开没有顶栏，收起后只显示展开按钮', async () => {
    viewport(true)
    render(<ManagedGuanlanShell />)
    await screen.findByText('参谋首页')
    expect(screen.queryByRole('banner')).toBeNull()
    const sidebar = screen.getByRole('complementary', { name: '观澜侧边栏' })
    expect(within(sidebar).getByTestId('sidebar-collection-status')).toBeTruthy()
    fireEvent.click(within(sidebar).getByRole('button', { name: '收起侧边栏' }))
    const expand = expectMinimalBanner()
    expect(document.activeElement).toBe(expand)
    fireEvent.click(expand)
    expect(screen.queryByRole('banner')).toBeNull()
    expect(document.activeElement).toBe(sidebar)
  })
  it('窄屏仅显示轻顶栏，抽屉支持 Escape 关闭并归还焦点', async () => {
    viewport(false)
    render(<ManagedGuanlanShell />)
    await screen.findByText('参谋首页')
    const expand = expectMinimalBanner()
    fireEvent.click(expand)
    const drawer = screen.getByRole('dialog', { name: '观澜侧边栏' })
    expect(within(drawer).getByRole('button', { name: '观澜 经营参谋' })).toBeTruthy()
    expect(document.activeElement).toBe(drawer)
    fireEvent.keyDown(drawer, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(expand)
    expectMinimalBanner()
  })
  it('记录行删除按钮进入行内二次确认，取消不打开对话也不删除', () => {
    startNewManagedAdvisorChat({ title: '库存周转分析' })
    render(<ManagedSidebarNav />)
    click('删除对话')
    expect(selectManagedChatSession).not.toHaveBeenCalled()
    expect(screen.getByText('库存周转分析')).toBeTruthy()
    expect(button('删除').className).toContain('bg-[#DC2626]')
    click('取消')
    expect(deleteManagedChatSession).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull()
    expect(button('库存周转分析')).toBeTruthy()
  })
  it('确认删除调用存储，删除中禁用重复点击，成功后移出列表', async () => {
    const { sessionId: id } = chat.add('advisor', '门店客流复盘')
    let finishDelete: (result: { ok: boolean }) => void = () => undefined
    const pending = new Promise<{ ok: boolean }>((resolve) => {
      finishDelete = resolve
    })
    vi.mocked(deleteManagedChatSession).mockImplementationOnce(async (sessionId) => {
      const result = await pending
      if (result.ok) {
        chat.remove(sessionId)
      }
      return result
    })
    render(<ManagedSidebarNav />)
    click('删除对话')
    click('删除')
    expect(deleteManagedChatSession).toHaveBeenCalledWith(id)
    for (const name of ['删除', '取消']) {
      expect(button(name).disabled).toBe(true)
      click(name)
    }
    expect(deleteManagedChatSession).toHaveBeenCalledTimes(1)
    await act(async () => finishDelete({ ok: true }))
    for (const name of ['门店客流复盘', '删除']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it.each([
    ['advisor', '旺季备货建议'],
    ['collection_diagnosis', '采集异常诊断']
  ] as const)('删除 %s 会话并回到新对话欢迎态', async (kind, title) => {
    const { sessionId: id } = chat.add(kind, title)
    render(<ManagedSidebarNav />)
    expect(button(title).getAttribute('aria-current')).toBe('page')
    click('删除对话')
    await act(async () => click('删除'))
    expect(deleteManagedChatSession).toHaveBeenCalledWith(id)
    expect(screen.queryByRole('button', { name: title })).toBeNull()
    expect(chat.snapshot().activeSessionId).toBeNull()
    expect(button('新对话').getAttribute('aria-current')).toBe('page')
  })
  it('删除失败保留记录并在列表顶部显示纯中文提示', async () => {
    startNewManagedAdvisorChat({ title: '会员复购分析' })
    vi.mocked(deleteManagedChatSession).mockResolvedValueOnce({
      ok: false,
      error: '删除对话失败，请稍后重试。'
    })
    render(<ManagedSidebarNav />)
    click('删除对话')
    await act(async () => click('删除'))
    expect(button('会员复购分析')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull()
    const alert = within(screen.getByRole('region', { name: '近期参谋记录' })).getByRole('alert')
    expect(alert.textContent).toBe('删除对话失败，请稍后重试。')
    expect(alert.textContent).not.toMatch(/[A-Za-z]/)
  })
})

describe('机器人播报', () => {
  beforeEach(async () => {
    upsertManagedCronJob(REPORT_JOB)
    upsertManagedCronJob(PUSH_JOB)
    await act(async () => {
      render(<FengshenCronPage />)
    })
  })
  it('统一概览主卡显示双标签页、筛选与新建，去掉个人钉钉免费余量，启停后计数和空态同步更新', () => {
    expect(screen.getByRole('heading', { name: '机器人播报' })).toBeTruthy()
    expect(screen.getByText('群机器人独立推送 · 免绑个人钉钉')).toBeTruthy()
    expect(screen.queryByText(/定时任务|定时早报|钉钉协同|钉钉本月免费余量|接口|观澜 · /)).toBeNull()
    const tablist = within(screen.getByRole('tablist', { name: '机器人播报' }))
    expect(tablist.getByRole('tab', { name: /播报任务/ }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(tablist.getByRole('tab', { name: /播报群管理/ }).getAttribute('aria-selected')).toBe(
      'false'
    )
    for (const name of ['定时报表', '钉钉推送']) {
      expect(screen.getByText(name)).toBeTruthy()
    }
    expect(button('新建播报任务').className).toContain('bg-[#EA580C]')
    fireEvent.click(tablist.getByRole('tab', { name: /播报群管理/ }))
    expect(screen.getByRole('heading', { name: '机器人播报' })).toBeTruthy()
    expect(button('新增播报群').className).toContain('bg-[#EA580C]')
    fireEvent.click(tablist.getByRole('tab', { name: /播报任务/ }))
    const filters = within(screen.getByRole('group', { name: '筛选播报任务' }))
    expect(filters.getByRole('button', { name: '全部 2' }).getAttribute('aria-pressed')).toBe(
      'true'
    )
    click('已暂停 1')
    expect(screen.queryByRole('article', { name: REPORT_JOB.name })).toBeNull()
    const toggle = screen.getByRole('switch', { name: `启用 ${PUSH_JOB.name}` })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(filters.getByRole('button', { name: '已暂停 0' })).toBeTruthy()
    expect(screen.getByText('当前筛选下暂无播报任务。')).toBeTruthy()
    click('已启用 2')
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(
      screen.getByRole('switch', { name: `启用 ${PUSH_JOB.name}` }).getAttribute('aria-checked')
    ).toBe('true')
    click('新建播报任务')
    expect(screen.getByRole('heading', { name: '选择早报内容' })).toBeTruthy()
    click('返回')
    expect(button('新建播报任务')).toBeTruthy()
  })
  it('立即试跑报表，浮层自动关闭，详情可看报表并带入对话', async () => {
    vi.useFakeTimers()
    let finishRun: (result: { rowCount: number; title: string }) => void = () => undefined
    rpc.mockReturnValueOnce(
      new Promise<{ rowCount: number; title: string }>((resolve) => {
        finishRun = resolve
      })
    )
    const run = button(`立即试跑 ${REPORT_JOB.name}`)
    fireEvent.click(run)
    expect(run.disabled).toBe(true)
    expect(rpc).toHaveBeenLastCalledWith(
      'fengshen.modules.runZeroToken',
      { scope: 'official', moduleId: 'overview', params: {} },
      30_000
    )
    await act(async () => finishRun({ rowCount: 2, title: '汇总报表' }))
    const toast = screen.getByTestId('cron-floating-toast')
    expect(Array.from(toast.classList)).toEqual(
      expect.arrayContaining(['fixed', 'top-4', 'right-4', 'z-40'])
    )
    expect(toast.textContent).toContain('试跑完成：共生成 2 条记录')
    expect(screen.getByText(/最近：执行成功 · 生成 2 条汇总记录/)).toBeTruthy()
    expect(run.disabled).toBe(false)
    act(() => vi.advanceTimersByTime(4500))
    expect(screen.queryByTestId('cron-floating-toast')).toBeNull()
    openDetail(REPORT_JOB.name)
    expect(screen.getByRole('heading', { name: '经营早报详情' })).toBeTruthy()
    click('查看报表')
    expect(screen.getByRole('heading', { name: '汇总报表' })).toBeTruthy()
    expect(screen.getByText(/播报记录 · /)).toBeTruthy()
    click('带入对话')
    expect(startNewManagedAdvisorChat).toHaveBeenCalledWith(
      expect.objectContaining({ title: '汇总报表' })
    )
    click('返回任务详情')
    click('返回列表')
    expect(button('全部 2')).toBeTruthy()
  })
  it('钉钉试跑刷新余量，提示可关闭，编辑和删除仍可返回列表', async () => {
    await act(async () => click(`立即试跑 ${PUSH_JOB.name}`))
    expect(refreshDingTalkQuota).toHaveBeenCalledOnce()
    expect(screen.getByTestId('cron-floating-toast').textContent).toContain('免费余量核验')
    click('关闭提示')
    expect(screen.queryByTestId('cron-floating-toast')).toBeNull()
    openDetail(PUSH_JOB.name)
    click('编辑设置')
    expect(screen.getByRole('heading', { name: '编辑门店提醒' })).toBeTruthy()
    await act(async () => click('保存'))
    expect(rpc).toHaveBeenLastCalledWith(
      'fengshen.cron.validateInterval',
      { jobId: PUSH_JOB.id, cronExpr: PUSH_JOB.cronExpr, intervalSeconds: 1800 },
      10_000
    )
    openDetail(PUSH_JOB.name)
    click('删除')
    expect(button('全部 1')).toBeTruthy()
    expect(screen.queryByRole('article', { name: PUSH_JOB.name })).toBeNull()
  })
})
