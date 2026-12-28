// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { ManagedSidebarNav } from './ManagedSidebarNav'
import UsageQuotaPage from './UsageQuotaPage'
import { callFengshenRpc } from './fengshen-rpc-client'
import { readStoredManagedUserSummary } from './types'

vi.mock('@/store/actions', () => ({
  appStoreActions: { setActiveView: vi.fn(), openAutomationsPage: vi.fn(), openPluginsPage: vi.fn() }
}))
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: vi.fn() }))
vi.mock('@/app-shell/startup/lazy-with-retry', async () => ({
  lazyWithRetry: (await import('react')).lazy
}))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: import('react').ReactNode }) => children
}))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => <div>参谋页</div> }))
vi.mock('./GuanlanBrand', () => ({ GuanlanSealLogo: () => null }))
vi.mock('./GuanlanCompanyAvatar', () => ({ GuanlanCompanyAvatar: () => null }))
vi.mock('./DingTalkIcon', () => ({ DingTalkIcon: () => null }))
vi.mock('./types', () => ({ readStoredManagedUserSummary: vi.fn() }))
vi.mock('./fengshen-rpc-client', () => ({ callFengshenRpc: vi.fn(), logoutManagedWebSession: vi.fn() }))
vi.mock('./collection-status-store', () => ({
  useCollectionStatusStore: () => null,
  resolveLiveDataSyncBadgeState: () => ({ tone: 'normal', detail: '数据采集', label: '数据采集' }),
  refreshGlobalCollectionStatus: vi.fn()
}))
vi.mock('./dingtalk-status-store', () => ({
  useDingTalkStore: () => ({ loaded: true, checking: false, connection: { status: 'connected' } }),
  refreshDingTalkStatus: vi.fn()
}))
vi.mock('./managed-chat-store', () => ({
  useManagedChatStore: () => ({ sessions: [], activeSessionId: null }),
  groupChatSessionsByRecency: () => [],
  refreshManagedChatHistory: vi.fn(),
  deleteManagedChatSession: vi.fn(),
  resetToNewManagedChat: vi.fn(),
  selectManagedChatSession: vi.fn()
}))

const rpc = vi.mocked(callFengshenRpc)
const user = vi.mocked(readStoredManagedUserSummary)
const activeView = vi.mocked(useAppStoreKey)
const technicalDetails =
  'Token Qwen DeepSeek TokenSwitch guanlan-simple 123e4567-e89b-12d3-a456-426614174000 SQL HMAC fs_db_ user_id'
const blacklisted = /token|qwen|deepseek|tokenswitch|guanlan-|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|sql|hmac|fs_db_|user_id/i

function expectPlainLanguage(): void {
  expect(document.body.textContent).not.toMatch(blacklisted)
}

function makeSummary(canManageTeam = true, period: 'today' | 'month' = 'today') {
  return {
    period,
    dateKey: '2026-12-28',
    monthKey: '2026-12',
    canManageTeam,
    personal: {
      usedToday: 3200,
      usedMonth: 125000,
      requestsToday: 3,
      requestsMonth: 45,
      dailyCap: 3200,
      remainingToday: 0,
      capExceededToday: true
    },
    company: {
      monthlyQuota: 1_000_000,
      usedToday: 50000,
      usedMonth: 800000,
      requestsToday: 12,
      requestsMonth: 240,
      remainingMonth: 200000,
      usagePercent: 80,
      quotaExceededMonth: false
    },
    tierBreakdown: { simple: 30000, pro: 12500, ultra: 7500, other: 0 },
    leaderboard: [
      {
        rank: 1,
        userId: 42,
        displayName: `小李 ${technicalDetails}`,
        requests: 5,
        used: 25000,
        sharePercent: 50,
        dailyCap: 25000,
        isCapExceeded: true
      },
      {
        rank: 2,
        userId: 73,
        displayName: '王小红',
        requests: 3,
        used: 12000,
        sharePercent: 24,
        dailyCap: 50000,
        isCapExceeded: false
      }
    ]
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  rpc.mockReset()
  user.mockReturnValue({ role: 'employee' })
  activeView.mockReturnValue('terminal')
})

afterEach(cleanup)

describe('额度统计入口', () => {
  it.each([
    { role: 'employee' },
    { role: 'owner', is_boss: true },
    { is_superadmin: true }
  ])('允许员工、老板和超管从侧栏进入：%j', (summary) => {
    user.mockReturnValue(summary)
    render(<ManagedSidebarNav />)
    fireEvent.click(screen.getByRole('button', { name: '额度统计' }))
    expect(appStoreActions.setActiveView).toHaveBeenCalledWith('activity')
  })

  it('运维协管没有入口，直接切到额度视图也只打开参谋页', async () => {
    user.mockReturnValue({ role: 'ops_readonly' })
    const sidebar = render(<ManagedSidebarNav />)
    expect(screen.queryByRole('button', { name: '额度统计' })).toBeNull()
    expect(screen.getByRole('button', { name: '平台运维' })).toBeTruthy()
    sidebar.unmount()

    activeView.mockReturnValue('activity')
    render(<ManagedGuanlanShell />)
    expect(await screen.findByText('参谋页')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /额度/ })).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('员工打开额度视图时才加载页面', async () => {
    rpc.mockResolvedValue(makeSummary(false))
    const { rerender } = render(<ManagedGuanlanShell />)
    expect(await screen.findByText('参谋页')).toBeTruthy()
    expect(rpc).not.toHaveBeenCalled()

    activeView.mockReturnValue('activity')
    rerender(<ManagedGuanlanShell />)
    expect(await screen.findByRole('heading', { name: '我的 AI 额度' })).toBeTruthy()
    expect(rpc).toHaveBeenCalledWith('fengshen.usage.summary', { period: 'today' })
  })
})

describe('额度统计', () => {
  it('员工只看到个人额度与公司状态，即使响应里带了团队数据', async () => {
    const response = makeSummary(false)
    rpc.mockResolvedValueOnce(response).mockResolvedValueOnce({
      ...response,
      personal: { ...response.personal, dailyCap: null, remainingToday: null, capExceededToday: false },
      company: { ...response.company, monthlyQuota: null, remainingMonth: null, usagePercent: null }
    })
    render(<UsageQuotaPage />)

    expect(await screen.findByRole('heading', { name: '我的 AI 额度' })).toBeTruthy()
    for (const name of ['我的今日已用', '我的今日剩余', '我的本月已用', '本公司额度状态']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy()
    }
    expect(screen.getByText('3,200 额度')).toBeTruthy()
    expect(screen.getByText('12.5 万额度')).toBeTruthy()
    expect(screen.getByText('今日已达上限，可联系管理员调额')).toBeTruthy()
    expect(screen.getByText('正常使用')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /团队使用排名|三档使用分布/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /调整限额|本月/ })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expectPlainLanguage()

    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(await screen.findByText('正常使用·不限量')).toBeTruthy()
    expect(screen.getByText('不限量')).toBeTruthy()
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  it('展示团队总览、分布与排名，切换周期重新读取并更新数据', async () => {
    const month = makeSummary(true, 'month')
    rpc.mockResolvedValueOnce(makeSummary()).mockResolvedValueOnce({
      ...month,
      company: { ...month.company, monthlyQuota: null, remainingMonth: null, usagePercent: null },
      tierBreakdown: null
    })
    render(<UsageQuotaPage />)

    expect(await screen.findByRole('heading', { name: 'AI 额度统计' })).toBeTruthy()
    for (const name of ['公司剩余额度', '公司已用额度', '额度使用占比', '对话总次数', '三档使用分布']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy()
    }
    expect(screen.getByRole('progressbar', { name: '本月额度使用占比' }).getAttribute('aria-valuenow')).toBe('80')
    for (const name of ['简单档', '高级档', '超级档']) {
      expect(screen.getByText(name)).toBeTruthy()
    }
    expect(screen.queryByText('常规档')).toBeNull()
    const table = within(screen.getByRole('table', { name: '团队使用排名' }))
    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      '排名', '成员', '对话次数', '已用额度', '团队占比', '每日限额', '操作'
    ])
    expect(table.getByText('成员 1')).toBeTruthy()
    expect(table.getByText('王小红')).toBeTruthy()
    expect(table.getByText('已达上限')).toBeTruthy()
    expect(screen.getByText('12 次')).toBeTruthy()
    expectPlainLanguage()

    fireEvent.click(screen.getByRole('button', { name: '本月' }))
    expect(await screen.findByText('240 次')).toBeTruthy()
    expect(rpc).toHaveBeenNthCalledWith(2, 'fengshen.usage.summary', { period: 'month' })
    expect(screen.getByText('不限量使用')).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByText('本周期暂无消耗记录')).toBeTruthy()
    expectPlainLanguage()
  })

  it('在居中弹窗内调整限额，保存失败只显示中文，重试成功后刷新', async () => {
    const response = makeSummary()
    rpc.mockResolvedValueOnce(response)
      .mockRejectedValueOnce(new Error(technicalDetails))
      .mockResolvedValueOnce({ ok: true, targetUserId: 42, dailyCap: 123456 })
      .mockResolvedValueOnce({
        ...response,
        leaderboard: [{ ...response.leaderboard[0], dailyCap: 123456, isCapExceeded: false }]
      })
    render(<UsageQuotaPage />)
    const [edit] = await screen.findAllByRole('button', { name: '调整限额' })
    fireEvent.click(edit)
    const dialog = await screen.findByRole('dialog', { name: '调整每日限额' })
    const modal = within(dialog)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.className.split(' ')).toEqual(expect.arrayContaining(['fixed', 'inset-0', 'm-auto', 'rounded-2xl']))
    expect(modal.getByText('成员：成员 1')).toBeTruthy()
    expectPlainLanguage()

    const input = modal.getByRole('textbox', { name: '自定义限额（整数额度）' }) as HTMLInputElement
    fireEvent.click(modal.getByRole('button', { name: '20 万额度' }))
    expect(input.value).toBe('200000')
    fireEvent.click(modal.getByRole('button', { name: '保存' }))
    expect((await modal.findByRole('alert')).textContent).toBe('每日限额暂时未能保存，请重试。')
    expect(rpc).toHaveBeenNthCalledWith(2, 'fengshen.usage.setEmployeeDailyCap', {
      targetUserId: 42, dailyCap: 200000
    })
    expectPlainLanguage()

    fireEvent.change(input, { target: { value: '123456' } })
    fireEvent.click(modal.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(rpc).toHaveBeenNthCalledWith(3, 'fengshen.usage.setEmployeeDailyCap', {
      targetUserId: 42, dailyCap: 123456
    })
    expect(await screen.findByText('12.3456 万额度')).toBeTruthy()
    expect(rpc).toHaveBeenNthCalledWith(4, 'fengshen.usage.summary', { period: 'today' })
    expectPlainLanguage()
  })

  it('读取失败不展示技术报错', async () => {
    rpc.mockRejectedValueOnce(new Error(technicalDetails))
    render(<UsageQuotaPage />)
    expect((await screen.findByRole('alert')).textContent).toBe('额度统计暂时无法读取，请点击刷新重试。')
    expectPlainLanguage()
  })
})
