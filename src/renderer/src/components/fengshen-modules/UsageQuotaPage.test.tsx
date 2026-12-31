// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { ManagedSidebarNav } from './ManagedSidebarNav'
import UsageQuotaPage from './UsageQuotaPage'
import { callFengshenRpc } from './fengshen-rpc-client'
import { readStoredManagedUserSummary } from './types'
import {
  getUsageQuotaSnapshot,
  refreshUsageQuota,
  resetUsageQuotaStore,
  setUsageQuotaSummaryForTest
} from './usage-quota-store'
import type { UsagePeriod, UsageSummary } from './usage-quota-store'

vi.mock('@/store/actions', () => ({
  appStoreActions: {
    setActiveView: vi.fn(),
    openAutomationsPage: vi.fn(),
    openPluginsPage: vi.fn()
  }
}))
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: vi.fn() }))
vi.mock('@/app-shell/startup/lazy-with-retry', async () => ({
  lazyWithRetry: (await import('react')).lazy
}))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: ReactNode }) => children
}))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => <div>参谋页</div> }))
vi.mock('./GuanlanBrand', () => ({ GuanlanSealLogo: () => null }))
vi.mock('./GuanlanCompanyAvatar', () => ({ GuanlanCompanyAvatar: () => null }))
vi.mock('./DingTalkIcon', () => ({ DingTalkIcon: () => null }))
vi.mock('./types', () => ({ readStoredManagedUserSummary: vi.fn() }))
vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: vi.fn(),
  logoutManagedWebSession: vi.fn()
}))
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
const blacklisted =
  /token|qwen|deepseek|tokenswitch|guanlan-|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|sql|hmac|fs_db_|user_id/i

function expectPlainLanguage(): void {
  expect(document.body.textContent).not.toMatch(blacklisted)
}

function makeSummary(canManageTeam = true, period: UsagePeriod = 'today'): UsageSummary {
  return {
    period,
    canManageTeam,
    unit: 'compute_points',
    personal: {
      usedToday: 3200,
      usedMonth: 125000,
      usedTodayPoints: 200,
      usedMonthPoints: 625,
      requestsToday: 3,
      requestsMonth: 45,
      dailyCap: 3200,
      dailyCapPoints: 200,
      remainingToday: 0,
      remainingTodayPoints: 0,
      capExceededToday: true
    },
    company: {
      monthlyQuota: 1_000_000,
      monthlyQuotaPoints: 2000,
      usedToday: 50000,
      usedMonth: 800000,
      usedTodayPoints: 120,
      usedMonthPoints: 320,
      requestsToday: 12,
      requestsMonth: 240,
      remainingMonth: 200000,
      remainingMonthPoints: 1680,
      usagePercent: 16,
      quotaExceededMonth: false
    },
    tierBreakdown: { simple: 30000, pro: 12500, ultra: 7500, other: 0 },
    tierBreakdownPoints: { simple: 60, pro: 40, ultra: 20, other: 0 },
    leaderboard: [
      {
        rank: 1,
        userId: 42,
        displayName: `小李 ${technicalDetails}`,
        requests: 5,
        used: 25000,
        usedPoints: 80,
        sharePercent: 50,
        dailyCap: 25000,
        dailyCapPoints: 80,
        isCapExceeded: true
      },
      {
        rank: 2,
        userId: 73,
        displayName: '王小红',
        requests: 3,
        used: 12000,
        usedPoints: 40,
        sharePercent: 25,
        dailyCap: null,
        dailyCapPoints: null,
        isCapExceeded: false
      }
    ]
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  rpc.mockReset()
  resetUsageQuotaStore()
  window.localStorage.clear()
  user.mockReturnValue({ role: 'employee' })
  activeView.mockReturnValue('terminal')
})

afterEach(() => {
  expectPlainLanguage()
  cleanup()
})

describe('观澜算力入口', () => {
  it.each([{ role: 'employee' }, { role: 'owner', is_boss: true }, { is_superadmin: true }])(
    '允许员工、老板和超管从侧栏进入：%j',
    async (summary) => {
      user.mockReturnValue(summary)
      rpc.mockResolvedValue(makeSummary())
      render(<ManagedSidebarNav />)
      await screen.findByTestId('sidebar-quota-entry')
      expect(screen.queryByRole('button', { name: '观澜算力' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /管理与配置/ }))
      fireEvent.click(screen.getByRole('button', { name: '观澜算力' }))
      expect(appStoreActions.setActiveView).toHaveBeenCalledWith('activity')
    }
  )

  it('运维协管没有入口，直接切到算力视图也只打开参谋页', async () => {
    user.mockReturnValue({ role: 'ops_readonly' })
    const sidebar = render(<ManagedSidebarNav />)
    fireEvent.click(screen.getByRole('button', { name: /管理与配置/ }))
    expect(screen.queryByRole('button', { name: '观澜算力' })).toBeNull()
    expect(screen.queryByTestId('sidebar-quota-entry')).toBeNull()
    expect(screen.getByRole('button', { name: '平台运维' })).toBeTruthy()
    act(() => setUsageQuotaSummaryForTest(makeSummary()))
    expect(screen.queryByTestId('sidebar-quota-entry')).toBeNull()
    sidebar.unmount()
    activeView.mockReturnValue('activity')
    render(<ManagedGuanlanShell />)
    expect(await screen.findByText('参谋页')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /观澜算力/ })).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('员工进入算力视图后加载页面', async () => {
    rpc.mockResolvedValue(makeSummary(false))
    activeView.mockReturnValue('activity')
    render(<ManagedGuanlanShell />)
    expect(await screen.findByRole('heading', { name: '我的观澜算力' })).toBeTruthy()
    expect(rpc).toHaveBeenCalledWith('fengshen.usage.summary', { period: 'today' })
  })
})

describe('观澜算力', () => {
  it('员工只看到个人观澜算力与公司状态，并在不限量时隐藏进度条', async () => {
    const response = makeSummary(false)
    rpc.mockResolvedValueOnce(response).mockResolvedValueOnce({
      ...response,
      personal: {
        ...response.personal,
        dailyCap: null,
        dailyCapPoints: null,
        remainingToday: null,
        remainingTodayPoints: null,
        capExceededToday: false
      },
      company: {
        ...response.company,
        monthlyQuota: null,
        monthlyQuotaPoints: null,
        remainingMonth: null,
        remainingMonthPoints: null,
        usagePercent: null
      }
    })
    render(<UsageQuotaPage />)
    expect(await screen.findByRole('heading', { name: '我的观澜算力' })).toBeTruthy()
    for (const name of ['我的今日消耗', '我的今日观澜算力', '我的本月累计消耗', '本公司观澜算力状态']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy()
    }
    expect(screen.getByText('剩余 0 / 200')).toBeTruthy()
    expect(screen.getByText('625 点')).toBeTruthy()
    expect(screen.getByText('45 次对话')).toBeTruthy()
    expect(screen.getByText('今日观澜算力已达上限，可联系管理员调整上限')).toBeTruthy()
    expect(screen.getByText('算力充裕')).toBeTruthy()
    const progress = screen.getByRole('progressbar', { name: '今日个人观澜算力占比' })
    expect(progress.getAttribute('aria-valuenow')).toBe('100')
    expect(progress.firstElementChild?.className).toContain('bg-red-500')
    expect(screen.queryByRole('heading', { name: /团队观澜算力排行|各模式观澜算力消耗/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /调整上限|本月/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(await screen.findByText('公司暂未设置每月观澜算力上限。')).toBeTruthy()
    expect(screen.getAllByText('不限量').length).toBeGreaterThan(0)
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  it.each([
    [60, 800, false, '算力充裕', 'bg-emerald-500'],
    [70, 600, false, '算力充裕', 'bg-[#EA580C]'],
    [90, 200, false, '算力紧张', 'bg-red-500'],
    [100, 0, false, '当月已用尽', 'bg-red-500'],
    [60, 800, true, '当月已用尽', 'bg-red-500']
  ] as const)(
    '公司占比 %s%%、余量 %s、已超额 %s 时显示 %s',
    async (usagePercent, remainingMonthPoints, quotaExceededMonth, label, color) => {
      const summary = makeSummary()
      rpc.mockResolvedValue({
        ...summary,
        company: { ...summary.company, usagePercent, remainingMonthPoints, quotaExceededMonth }
      })
      render(<UsageQuotaPage />)
      expect(await screen.findByText(label)).toBeTruthy()
      const progress = screen.getByRole('progressbar', { name: '本月观澜算力使用占比' })
      expect(progress.getAttribute('aria-valuenow')).toBe(String(usagePercent))
      expect(progress.firstElementChild?.className).toContain(color)
    }
  )

  it('管理员查看主卡、档位和成员卡片，切换本月后保留今日和本月指标', async () => {
    const month = makeSummary(true, 'month')
    rpc
      .mockResolvedValueOnce(makeSummary())
      .mockResolvedValueOnce({
        ...month,
        company: {
          ...month.company,
          monthlyQuota: null,
          monthlyQuotaPoints: null,
          remainingMonth: null,
          remainingMonthPoints: null,
          usagePercent: null
        },
        tierBreakdownPoints: { simple: 0, pro: 0, ultra: 0, other: 12 }
      })
      .mockResolvedValueOnce({ ...month, tierBreakdown: null, tierBreakdownPoints: null, leaderboard: [] })
    render(<UsageQuotaPage />)
    expect(screen.getByRole('heading', { name: '观澜算力' })).toBeTruthy()
    const heroHeading = await screen.findByRole('heading', { name: '公司本月观澜算力' })
    const hero = within(heroHeading.closest('section') ?? heroHeading)
    expect(hero.getByText('剩余 1,680 / 2,000')).toBeTruthy()
    for (const metric of ['今日团队消耗', '本月累计消耗', '12 次对话', '240 次对话']) {
      expect(hero.getByText(metric)).toBeTruthy()
    }
    expect(screen.getByRole('heading', { name: '各模式观澜算力消耗' })).toBeTruthy()
    for (const name of ['观澜 · 简单', '观澜 · 高级', '观澜 · 旗舰']) {
      expect(screen.getByText(name)).toBeTruthy()
    }
    expect(screen.queryByText('其他')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    const list = within(screen.getByRole('region', { name: '团队观澜算力排行' }))
    expect(list.getByText('1').className).toContain('bg-[#FFF4ED]')
    expect(list.getByText('成员 1')).toBeTruthy()
    expect(list.getByText('王小红')).toBeTruthy()
    expect(list.getByText('5 次对话')).toBeTruthy()
    expect(list.getByText('消耗算力 80 点')).toBeTruthy()
    expect(list.getByText('每日不限量')).toBeTruthy()
    expect(list.getByText('今日已达上限').className).toContain('bg-[#FFF4ED]')
    expect(list.getAllByRole('button', { name: '调整上限' })).toHaveLength(2)
    expectPlainLanguage()

    fireEvent.click(screen.getByRole('button', { name: '本月' }))
    expect(await screen.findByText('其他')).toBeTruthy()
    expect(rpc).toHaveBeenNthCalledWith(2, 'fengshen.usage.summary', { period: 'month' })
    expect(screen.getAllByText('不限量')).toHaveLength(2)
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByText('12 次对话')).toBeTruthy()
    expect(screen.getByText('240 次对话')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(await screen.findByText('本周期暂无消耗记录')).toBeTruthy()
    expect(screen.getByText('本周期暂无成员使用记录')).toBeTruthy()
    expect(rpc).toHaveBeenLastCalledWith('fengshen.usage.summary', { period: 'month' })
  })

  it('快捷档位和算力校验，保存失败不泄露信息，成功刷新并同步同屏侧栏', async () => {
    const response = makeSummary()
    const [member] = response.leaderboard ?? []
    if (!member) {
      throw new Error('缺少测试成员')
    }
    rpc.mockResolvedValue(response)
    render(
      <>
        <ManagedSidebarNav />
        <UsageQuotaPage />
      </>
    )
    const entry = await screen.findByTestId('sidebar-quota-entry')
    expect(entry.textContent).toContain('剩余 1,680 / 2,000')
    const [edit] = screen.getAllByRole('button', { name: '调整上限' })
    if (!edit) {
      throw new Error('缺少调整上限按钮')
    }
    fireEvent.click(edit)
    const dialog = screen.getByRole('dialog', { name: '调整每日观澜算力上限' })
    const modal = within(dialog)
    expect(dialog.className.split(' ')).toEqual(
      expect.arrayContaining(['fixed', 'inset-0', 'm-auto', 'rounded-2xl'])
    )
    expect(modal.getByText('成员：成员 1')).toBeTruthy()
    const presets = within(modal.getByRole('group', { name: '快捷上限' }))
    expect(presets.getAllByRole('button').map((button) => button.textContent)).toEqual([
      '不限量',
      '50 点',
      '100 点',
      '200 点',
      '500 点'
    ])
    const input = modal.getByRole<HTMLInputElement>('textbox', { name: '自定义每日上限（点）' })
    const save = modal.getByRole('button', { name: '保存' })
    expect(save.className).toContain('bg-[#EA580C]')
    rpc.mockClear()
    for (const value of ['0', '9007199254740992']) {
      fireEvent.change(input, { target: { value } })
      fireEvent.click(save)
      expect(modal.getByRole('alert').textContent).toBe(
        '请输入有效的每日观澜算力上限（1 以上正数），或选择不限量。'
      )
    }
    expect(rpc).not.toHaveBeenCalled()
    const preset = presets.getByRole('button', { name: '200 点' })
    fireEvent.click(preset)
    expect(preset.getAttribute('aria-pressed')).toBe('true')
    expect(preset.className).toContain('bg-[#FFF4ED]')
    expect(input.value).toBe('200')
    rpc.mockRejectedValueOnce(new Error(technicalDetails))
    fireEvent.click(save)
    expect((await modal.findByRole('alert')).textContent).toBe('每日上限暂时未能保存，请重试。')
    expect(rpc).toHaveBeenNthCalledWith(1, 'fengshen.usage.setEmployeeDailyCap', {
      targetUserId: 42,
      dailyCapPoints: 200
    })
    expectPlainLanguage()

    rpc.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({
      ...response,
      company: { ...response.company, remainingMonthPoints: 1500, usagePercent: 25 },
      leaderboard: [{ ...member, dailyCapPoints: 350, isCapExceeded: false }]
    })
    fireEvent.change(input, { target: { value: '350' } })
    fireEvent.click(save)
    expect(await screen.findByText('每日上限 350 点')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rpc).toHaveBeenNthCalledWith(2, 'fengshen.usage.setEmployeeDailyCap', {
      targetUserId: 42,
      dailyCapPoints: 350
    })
    expect(rpc).toHaveBeenNthCalledWith(3, 'fengshen.usage.summary', { period: 'today' })
    expect(within(entry).getByText('剩余 1,500 / 2,000')).toBeTruthy()
    expect(within(entry).getByText('25%')).toBeTruthy()
  })

  it('读取失败只显示中文提示，刷新可以恢复', async () => {
    rpc.mockRejectedValueOnce(new Error(technicalDetails)).mockResolvedValueOnce(makeSummary())
    render(<UsageQuotaPage />)
    expect((await screen.findByRole('alert')).textContent).toBe(
      '观澜算力暂时无法读取，请点击刷新重试。'
    )
    expectPlainLanguage()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(await screen.findByText('算力充裕')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

it('共享额度状态不接受晚到的旧周期响应', async () => {
  let completeToday: (summary: UsageSummary) => void = () => undefined
  rpc.mockReturnValueOnce(
    new Promise<UsageSummary>((resolve) => {
      completeToday = resolve
    })
  )
  const older = refreshUsageQuota('today')
  const month = makeSummary(true, 'month')
  rpc.mockResolvedValueOnce(month)
  await expect(refreshUsageQuota('month')).resolves.toEqual(month)
  completeToday(makeSummary())
  await expect(older).resolves.toBeNull()
  expect(getUsageQuotaSnapshot()).toMatchObject({
    summary: month,
    period: 'month',
    loaded: true,
    loading: false,
    error: false
  })
})
