// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
  type UiCollectionStatus
} from './fengshen-rpc-client'
import {
  deleteManagedChatSession,
  resetToNewManagedChat,
  selectManagedChatSession,
  startCollectionDiagnosisChat,
  startNewManagedAdvisorChat
} from './managed-chat-store'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { ManagedSidebarNav } from './ManagedSidebarNav'
import type { ModuleReportPage } from './ModuleReportPage'
import type * as TypesModule from './types'
import type { ManagedCronJob, ManagedCronRunRecord } from './types'

vi.mock('@/store/actions', () => ({
  appStoreActions: {
    setActiveView: vi.fn(),
    openPluginsPage: vi.fn(),
    openAutomationsPage: vi.fn()
  }
}))
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: () => 'terminal' }))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => <p>参谋首页</p> }))
const managedChatMock = vi.hoisted(() => {
  type MockSession = {
    sessionId: string
    title: string
    createdAt: number
    kind?: 'advisor' | 'collection_diagnosis'
  }
  const state: { sessions: MockSession[]; activeSessionId: string | null } = {
    sessions: [],
    activeSessionId: null
  }
  const listeners = new Set<() => void>()
  let snapshot: { sessions: MockSession[]; activeSessionId: string | null } = {
    sessions: state.sessions,
    activeSessionId: state.activeSessionId
  }
  function publish(): void {
    snapshot = { sessions: state.sessions, activeSessionId: state.activeSessionId }
    listeners.forEach((listener) => listener())
  }
  return {
    state,
    listeners,
    publish,
    getSnapshot: () => snapshot,
    reset(): void {
      state.sessions = []
      state.activeSessionId = null
      publish()
    },
    remove(id: string): void {
      state.sessions = state.sessions.filter((item) => item.sessionId !== id)
      if (state.activeSessionId === id) {
        state.activeSessionId = null
      }
      publish()
    }
  }
})

vi.mock('./managed-chat-store', async () => {
  const { useSyncExternalStore } = await import('react')
  let counter = 0
  function subscribe(listener: () => void): () => void {
    managedChatMock.listeners.add(listener)
    return () => {
      managedChatMock.listeners.delete(listener)
    }
  }
  function addSession(entry: {
    sessionId: string
    title: string
    createdAt: number
    kind?: 'advisor' | 'collection_diagnosis'
  }): typeof entry {
    managedChatMock.state.sessions = [entry, ...managedChatMock.state.sessions]
    managedChatMock.state.activeSessionId = entry.sessionId
    managedChatMock.publish()
    return entry
  }
  return {
    groupChatSessionsByRecency: <T extends { createdAt: number }>(sessions: readonly T[]) =>
      sessions.length > 0
        ? [
            {
              key: 'today',
              label: '今天',
              items: [...sessions].sort((a, b) => b.createdAt - a.createdAt)
            }
          ]
        : [],
    useManagedChatStore: () => useSyncExternalStore(subscribe, managedChatMock.getSnapshot),
    refreshManagedChatHistory: vi.fn(),
    resetToNewManagedChat: vi.fn(() => {
      managedChatMock.state.activeSessionId = null
      managedChatMock.publish()
    }),
    selectManagedChatSession: vi.fn((sessionId: string | null) => {
      managedChatMock.state.activeSessionId = sessionId
      managedChatMock.publish()
    }),
    startNewManagedAdvisorChat: vi.fn((options?: { title?: string }) => {
      counter += 1
      return addSession({
        sessionId: `chat-${counter}`,
        title: options?.title?.trim() || `参谋对话 ${counter}`,
        createdAt: Date.now()
      })
    }),
    startCollectionDiagnosisChat: vi.fn((options?: { title?: string }) => {
      counter += 1
      return addSession({
        sessionId: `diag-${counter}`,
        title: options?.title?.trim() || '数据采集诊断',
        createdAt: Date.now(),
        kind: 'collection_diagnosis'
      })
    }),
    deleteManagedChatSession: vi.fn(async (sessionId: string) => {
      managedChatMock.remove(sessionId)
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
  function publish(next: ManagedCronJob[]): void {
    jobs = next
    listeners.forEach((listener) => listener())
  }
  function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  return {
    useManagedCronJobs: () => useSyncExternalStore(subscribe, () => jobs),
    upsertManagedCronJob: (job: ManagedCronJob) =>
      publish([...jobs.filter((item) => item.id !== job.id), job]),
    deleteManagedCronJob: (id: string) => publish(jobs.filter((job) => job.id !== id)),
    toggleManagedCronJob: (id: string) =>
      publish(jobs.map((job) => (job.id === id ? { ...job, enabled: !job.enabled } : job))),
    appendManagedCronRun: (id: string, record: ManagedCronRunRecord) =>
      publish(jobs.map((job) => (job.id === id ? { ...job, runs: [record, ...job.runs] } : job)))
  }
})
vi.mock('./CronEditorPage', () => ({
  CronEditorPage: ({
    initialJob,
    onBack,
    onSubmit
  }: React.ComponentProps<typeof CronEditorPage>) => (
    <>
      <h1>{initialJob ? `编辑${initialJob.name}` : '选择早报内容'}</h1>
      <button type="button" onClick={onBack}>
        返回
      </button>
      <button type="button" onClick={() => void onSubmit(initialJob ?? PUSH_JOB)}>
        保存
      </button>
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
  }: React.ComponentProps<typeof CronDetailPage>) => (
    <>
      <h1>{job.name}详情</h1>
      <button type="button" onClick={onBack}>
        返回列表
      </button>
      <button type="button" onClick={onEdit}>
        编辑设置
      </button>
      <button type="button" onClick={onDelete}>
        删除
      </button>
      {job.runs.map((record) => (
        <button key={record.id} type="button" onClick={() => onViewRunReport(record)}>
          查看报表
        </button>
      ))}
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
  }: React.ComponentProps<typeof ModuleReportPage>) => (
    <>
      <h1>{title}</h1>
      <p>{badgeLabel}</p>
      <button type="button" onClick={onBack}>
        {backLabel}
      </button>
      <button type="button" onClick={onBringToChat}>
        带入对话
      </button>
    </>
  )
}))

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
  preset: { mode: 'dws_poll', frequency: 'interval', time: '09:00', intervalMinutes: 30 },
  enabled: false
}

function status(overallStatus: UiCollectionStatus['overallStatus']): UiCollectionStatus {
  return {
    overallStatus,
    mode: 'cloud',
    lastSuccessAt: '2026-12-20T08:30:00+08:00',
    canManage: true,
    diagnosis: { reason: null, suggestion: null, suggestedAction: 'none' },
    tasks: []
  }
}

function viewport(matches: boolean): void {
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }))
}

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name })
}

function openDetail(name: string): void {
  const card = screen.getByRole('article', { name })
  fireEvent.click(within(card).getByRole('button', { name: '详情' }))
}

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
  managedChatMock.reset()
  resetCollectionStatusStore()
  vi.mocked(fetchFengshenCollectionStatus).mockResolvedValue(status('normal'))
  vi.mocked(callFengshenRpc).mockReset().mockResolvedValue({})
  deleteManagedCronJob(REPORT_JOB.id)
  deleteManagedCronJob(PUSH_JOB.id)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('观澜侧边栏', () => {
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
    fireEvent.click(button('删除对话'))
    expect(selectManagedChatSession).not.toHaveBeenCalled()
    expect(screen.getByText('库存周转分析')).toBeTruthy()
    expect(button('删除').className).toContain('bg-[#DC2626]')
    expect(button('取消')).toBeTruthy()
    fireEvent.click(button('取消'))
    expect(deleteManagedChatSession).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull()
    expect(screen.getByRole('button', { name: '库存周转分析' })).toBeTruthy()
  })

  it('确认删除调用存储，删除中禁用重复点击，成功后移出列表', async () => {
    startNewManagedAdvisorChat({ title: '门店客流复盘' })
    const id = managedChatMock.state.sessions[0].sessionId
    let finishDelete: (result: { ok: boolean; error?: string }) => void = () => undefined
    const pending = new Promise<{ ok: boolean; error?: string }>((resolve) => {
      finishDelete = resolve
    })
    vi.mocked(deleteManagedChatSession).mockImplementationOnce(async (sessionId: string) => {
      const result = await pending
      if (result.ok) {
        managedChatMock.remove(sessionId)
      }
      return result
    })
    render(<ManagedSidebarNav />)
    fireEvent.click(button('删除对话'))
    fireEvent.click(button('删除'))
    expect(deleteManagedChatSession).toHaveBeenCalledWith(id)
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: '删除' })
    const cancel = screen.getByRole<HTMLButtonElement>('button', { name: '取消' })
    expect(confirm.disabled).toBe(true)
    expect(cancel.disabled).toBe(true)
    fireEvent.click(confirm)
    fireEvent.click(cancel)
    expect(deleteManagedChatSession).toHaveBeenCalledTimes(1)
    await act(async () => {
      finishDelete({ ok: true })
    })
    expect(screen.queryByRole('button', { name: '门店客流复盘' })).toBeNull()
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('删除当前选中会话后自动回到新对话欢迎态', async () => {
    startNewManagedAdvisorChat({ title: '旺季备货建议' })
    const id = managedChatMock.state.sessions[0].sessionId
    render(<ManagedSidebarNav />)
    expect(screen.getByRole('button', { name: '旺季备货建议' }).getAttribute('aria-current')).toBe(
      'page'
    )
    fireEvent.click(button('删除对话'))
    await act(async () => {
      fireEvent.click(button('删除'))
    })
    expect(deleteManagedChatSession).toHaveBeenCalledWith(id)
    expect(screen.queryByRole('button', { name: '旺季备货建议' })).toBeNull()
    expect(managedChatMock.state.activeSessionId).toBeNull()
    expect(screen.getByRole('button', { name: '新对话' }).getAttribute('aria-current')).toBe('page')
  })

  it('诊断会话可正常触发行内删除', async () => {
    startCollectionDiagnosisChat({ title: '采集异常诊断' })
    const id = managedChatMock.state.sessions[0].sessionId
    expect(id.startsWith('diag-')).toBe(true)
    render(<ManagedSidebarNav />)
    fireEvent.click(button('删除对话'))
    await act(async () => {
      fireEvent.click(button('删除'))
    })
    expect(deleteManagedChatSession).toHaveBeenCalledWith(id)
    expect(screen.queryByRole('button', { name: '采集异常诊断' })).toBeNull()
  })

  it('删除失败保留记录并在列表顶部显示纯中文提示', async () => {
    startNewManagedAdvisorChat({ title: '会员复购分析' })
    vi.mocked(deleteManagedChatSession).mockResolvedValueOnce({
      ok: false,
      error: '删除对话失败，请稍后重试。'
    })
    render(<ManagedSidebarNav />)
    fireEvent.click(button('删除对话'))
    await act(async () => {
      fireEvent.click(button('删除'))
    })
    expect(screen.getByRole('button', { name: '会员复购分析' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull()
    const section = screen.getByRole('region', { name: '近期参谋记录' })
    const alert = within(section).getByRole('alert')
    expect(alert.textContent).toBe('删除对话失败，请稍后重试。')
    expect(alert.textContent).not.toMatch(/[A-Za-z]/)
  })
})

describe('定时早报', () => {
  async function renderBoard(): Promise<void> {
    upsertManagedCronJob(REPORT_JOB)
    upsertManagedCronJob(PUSH_JOB)
    await act(async () => void render(<FengshenCronPage />))
  }

  it('工具栏显示筛选、免费余量与新建，启停后计数和空态同步更新', async () => {
    await renderBoard()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByText(/定时任务|钉钉协同|接口|观澜 · /)).toBeNull()
    expect(screen.getByText('定时报表')).toBeTruthy()
    expect(screen.getByText('钉钉推送')).toBeTruthy()
    const create = button('新建定时早报')
    expect(create.className).toContain('bg-[#EA580C]')
    fireEvent.click(button('钉钉本月免费余量 1,234 次'))
    expect(appStoreActions.openPluginsPage).toHaveBeenCalledOnce()
    const filters = within(screen.getByRole('group', { name: '筛选定时早报' }))
    expect(filters.getByRole('button', { name: '全部 2' }).getAttribute('aria-pressed')).toBe(
      'true'
    )
    fireEvent.click(filters.getByRole('button', { name: '已暂停 1' }))
    expect(screen.queryByRole('article', { name: REPORT_JOB.name })).toBeNull()
    const toggle = screen.getByRole('switch', { name: `启用 ${PUSH_JOB.name}` })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(filters.getByRole('button', { name: '已暂停 0' })).toBeTruthy()
    expect(screen.getByText('当前筛选下暂无定时早报。')).toBeTruthy()
    fireEvent.click(filters.getByRole('button', { name: '已启用 2' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(
      screen.getByRole('switch', { name: `启用 ${PUSH_JOB.name}` }).getAttribute('aria-checked')
    ).toBe('true')
    fireEvent.click(create)
    expect(screen.getByRole('heading', { name: '选择早报内容' })).toBeTruthy()
    fireEvent.click(button('返回'))
    expect(button('新建定时早报')).toBeTruthy()
  })

  it('立即试跑报表，浮层自动关闭，详情可看报表并带入对话', async () => {
    await renderBoard()
    vi.useFakeTimers()
    let finishRun: (result: { rowCount: number; title: string }) => void = () => undefined
    const result = new Promise<{ rowCount: number; title: string }>((resolve) => {
      finishRun = resolve
    })
    vi.mocked(callFengshenRpc).mockReturnValueOnce(result)
    const run = screen.getByRole<HTMLButtonElement>('button', {
      name: `立即试跑 ${REPORT_JOB.name}`
    })
    fireEvent.click(run)
    expect(run.disabled).toBe(true)
    expect(callFengshenRpc).toHaveBeenLastCalledWith(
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
    fireEvent.click(button('查看报表'))
    expect(screen.getByRole('heading', { name: '汇总报表' })).toBeTruthy()
    expect(screen.getByText(/早报记录 · /)).toBeTruthy()
    fireEvent.click(button('带入对话'))
    expect(startNewManagedAdvisorChat).toHaveBeenCalledWith(
      expect.objectContaining({ title: '汇总报表' })
    )
    fireEvent.click(button('返回早报详情'))
    fireEvent.click(button('返回列表'))
    expect(button('全部 2')).toBeTruthy()
  })

  it('钉钉试跑刷新余量，提示可关闭，编辑和删除仍可返回列表', async () => {
    await renderBoard()
    await act(async () => void fireEvent.click(button(`立即试跑 ${PUSH_JOB.name}`)))
    expect(refreshDingTalkQuota).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('cron-floating-toast').textContent).toContain('免费余量核验')
    fireEvent.click(button('关闭提示'))
    expect(screen.queryByTestId('cron-floating-toast')).toBeNull()
    openDetail(PUSH_JOB.name)
    fireEvent.click(button('编辑设置'))
    expect(screen.getByRole('heading', { name: '编辑门店提醒' })).toBeTruthy()
    await act(async () => void fireEvent.click(button('保存')))
    expect(callFengshenRpc).toHaveBeenLastCalledWith(
      'fengshen.cron.validateInterval',
      { jobId: PUSH_JOB.id, cronExpr: PUSH_JOB.cronExpr, intervalSeconds: 1800 },
      10_000
    )
    openDetail(PUSH_JOB.name)
    fireEvent.click(button('删除'))
    expect(button('全部 1')).toBeTruthy()
    expect(screen.queryByRole('article', { name: PUSH_JOB.name })).toBeNull()
  })
})
