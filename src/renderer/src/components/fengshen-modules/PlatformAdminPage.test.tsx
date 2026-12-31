// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { ManagedSidebarNav, resolveUiPlatformAdminTier } from './ManagedSidebarNav'
import PlatformAdminPage from './PlatformAdminPage'
import type { ManagedUserSummary } from './types'

type LoginSummary = ManagedUserSummary & {
  tenant_id?: string
  tenant_slug?: string
  role_codes?: string[]
  ops_readonly?: boolean
}

const mocks = vi.hoisted(() => ({
  user: {} as LoginSummary,
  rpc: vi.fn<(method: string, params?: unknown) => Promise<unknown>>(),
  setActiveView: vi.fn()
}))

vi.mock('@/app-shell/startup/lazy-with-retry', async () => ({
  lazyWithRetry: (await import('react')).lazy
}))
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: () => 'settings' }))
vi.mock('@/store/actions', () => ({ appStoreActions: { setActiveView: mocks.setActiveView } }))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => <p>参谋对话</p> }))
vi.mock('./DingTalkIcon', () => ({ DingTalkIcon: () => null }))
vi.mock('./GuanlanBrand', () => ({ GuanlanSealLogo: () => null }))
vi.mock('./collection-status-store', () => ({
  refreshGlobalCollectionStatus: vi.fn(),
  useCollectionStatusStore: () => null,
  resolveLiveDataSyncBadgeState: () => ({ tone: 'normal', label: '数据正常', detail: '数据正常' })
}))
vi.mock('./dingtalk-status-store', () => ({
  refreshDingTalkStatus: vi.fn(),
  useDingTalkStore: () => ({ connection: { status: 'connected' }, loaded: true, checking: false })
}))
vi.mock('./usage-quota-store', () => ({
  useUsageQuotaStore: () => ({
    summary: null,
    period: 'today',
    loading: false,
    loaded: true,
    error: false
  }),
  getUsageQuotaSnapshot: () => ({ loading: false }),
  refreshUsageQuota: vi.fn()
}))
vi.mock('./managed-chat-store', () => ({
  deleteManagedChatSession: vi.fn(),
  groupChatSessionsByRecency: () => [],
  refreshManagedChatHistory: vi.fn(),
  resetToNewManagedChat: vi.fn(),
  selectManagedChatSession: vi.fn(),
  useManagedChatStore: () => ({ sessions: [], activeSessionId: null })
}))
vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: mocks.rpc,
  logoutManagedWebSession: vi.fn()
}))
vi.mock('./types', () => ({ readStoredManagedUserSummary: () => mocks.user }))

const prefix = 'fengshen.platformAdmin.'
const ownId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'
const otherId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12'
const disabledId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a13'
const internalDetails = `tenant_id ${otherId} slug fs_db_test HMAC ORCA_CONFIG SQL PG 密码 密钥 ¥123.45 Token gpt-4 claude deepseek gemini qwen glm-4 kimi /opt/fengshen`
const forbiddenText =
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|fs_db_|hmac|orca|opencode|tenant_id|\b(?:sql|pg|slug|uuid|ai)\b|gpt-|claude|deepseek|gemini|qwen|glm-|kimi|llama|mistral|grok|\/opt\/fengshen|密钥|¥123\.45/i
const legacyForbiddenText = new RegExp(`${forbiddenText.source}|密码`, forbiddenText.flags)

function makeQuotaUsage(
  monthlyQuotaPoints: number | null,
  usedMonthPoints: number,
  warningLevel: 'normal' | 'warning' | 'exhausted',
  usedMonthTokens = usedMonthPoints * 1000
) {
  return {
    monthlyQuota: null,
    monthlyQuotaPoints,
    planTier: null as 'solo' | 'small_team' | 'large_team' | 'custom' | null,
    usedToday: 1000,
    usedMonth: usedMonthTokens,
    usedTodayTokens: 1000,
    usedMonthTokens,
    usedTodayPoints: 10,
    usedMonthPoints,
    requestsMonth: 20,
    remainingMonth: null,
    remainingMonthPoints:
      monthlyQuotaPoints === null ? null : Math.max(0, monthlyQuotaPoints - usedMonthPoints),
    usagePercent:
      monthlyQuotaPoints === null
        ? null
        : Math.min(100, (usedMonthPoints / monthlyQuotaPoints) * 100),
    warningLevel
  }
}

function makeOverview(actorTier: 'superadmin' | 'ops_readonly') {
  const tenants: {
    tenantId: string
    slug: string
    name: string
    enabled: boolean
    boundCityCount: number
    inGuanlanScheduler: boolean
    quotaUsage: ReturnType<typeof makeQuotaUsage>
    collectionStatus: {
      overallStatus: string
      alertSummary: string
      lastSuccessAt: string | null
      activeAlertKind: string | null
    }
  }[] = [
    {
      tenantId: ownId,
      slug: 'own-company',
      name: '本部企业',
      enabled: true,
      boundCityCount: 2,
      inGuanlanScheduler: true,
      quotaUsage: makeQuotaUsage(2000, 500, 'normal', 25_000),
      collectionStatus: {
        overallStatus: 'healthy',
        alertSummary: '',
        lastSuccessAt: '2026-12-27T00:00:00.000Z',
        activeAlertKind: null
      }
    },
    {
      tenantId: otherId,
      slug: 'other-company',
      name: '外部企业',
      enabled: true,
      boundCityCount: 1,
      inGuanlanScheduler: false,
      quotaUsage: makeQuotaUsage(2000, 1700, 'warning', 85_000),
      collectionStatus: {
        overallStatus: 'warning',
        alertSummary: internalDetails,
        lastSuccessAt: null,
        activeAlertKind: internalDetails
      }
    },
    {
      tenantId: disabledId,
      slug: 'disabled-company',
      name: '待启用企业',
      enabled: false,
      boundCityCount: 0,
      inGuanlanScheduler: false,
      quotaUsage: makeQuotaUsage(2000, 2000, 'exhausted', 100_000),
      collectionStatus: {
        overallStatus: 'unknown',
        alertSummary: '',
        lastSuccessAt: null,
        activeAlertKind: null
      }
    }
  ]

  return {
    generatedAt: '2026-12-28T00:00:00.000Z',
    actorTier,
    tenants,
    quotaSummary: {
      quotaConfiguredTenantCount: 3,
      warningTenantCount: 1,
      exhaustedTenantCount: 1,
      totalUsedToday: 3000,
      totalUsedMonth: 210_000,
      totalUsedTodayPoints: 30,
      totalUsedMonthPoints: 4200,
      totalUsedTodayTokens: 3000,
      totalUsedMonthTokens: 210_000,
      totalRequestsMonth: 60
    },
    planPresets: [
      { key: 'solo' as const, label: '单人版', monthlyQuotaPoints: 500, recommendedSeats: 1 },
      { key: 'small_team' as const, label: '小团队版', monthlyQuotaPoints: 2000, recommendedSeats: 5 },
      { key: 'large_team' as const, label: '大团队版', monthlyQuotaPoints: 6000, recommendedSeats: 20 }
    ],
    scheduler: {
      tenantIds: [ownId],
      browserPoolEnabled: true,
      browserPoolMaxActive: 4,
      allowBrowserRefresh: false
    },
    browserPool: { enabled: true, maxActive: 4, activeCount: 0, slots: [] },
    backup: {
      available: true,
      status: 'healthy',
      createdAt: '2026-12-28T00:00:00.000Z',
      databasesOkCount: 7,
      databasesFailedCount: 0,
      hasRuntimeConfig: true
    },
    aiGatewayHealth: {
      hasFallback: true,
      activeGateway: 'primary',
      primaryConsecutiveFailures: 0,
      primaryCooldownRemainingMs: 0,
      failoverSwitchCount: 0,
      primaryRecoveryCount: 0
    }
  }
}

function tenantRow(name: string) {
  return within(screen.getByRole('row', { name: new RegExp(name) }))
}

function openRowMoreMenu(name: string) {
  const trigger = tenantRow(name).getByRole('button', { name: `更多操作 · ${name}` })
  fireEvent.click(trigger)
  return within(screen.getByRole('menu', { name: `${name}更多操作` }))
}

beforeEach(() => {
  mocks.user = {}
  mocks.rpc.mockReset()
  mocks.setActiveView.mockClear()
  window.localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('平台运维入口', () => {
  it.each([{ role: 'employee' }, { role: 'owner', is_boss: true }])(
    '普通席位不显示入口且设置视图仍打开参谋对话：$role',
    async (user) => {
      mocks.user = user
      const sidebar = render(<ManagedSidebarNav />)
      fireEvent.click(screen.getByRole('button', { name: /管理与配置/ }))
      expect(screen.queryByRole('button', { name: '平台运维' })).toBeNull()
      sidebar.unmount()

      render(<ManagedGuanlanShell />)
      expect(await screen.findByText('参谋对话')).toBeTruthy()
      expect(screen.queryByRole('heading', { name: '平台运维' })).toBeNull()
      expect(mocks.rpc).not.toHaveBeenCalled()
    }
  )

  it.each([{ ops_readonly: true }, { role: ' Ops_ReadOnly ' }, { role_codes: ['OPS_READONLY'] }])(
    '并存标记一律降为只读',
    (user) => {
      expect(resolveUiPlatformAdminTier({ ...user, is_superadmin: true })).toBe('ops_readonly')
    }
  )

  it('只读席位可从侧栏进入懒加载面板', async () => {
    mocks.user = { role_codes: ['OPS_READONLY'] }
    mocks.rpc.mockResolvedValue(makeOverview('ops_readonly'))
    render(<ManagedGuanlanShell />)
    const entry = screen.getByRole('button', { name: '平台运维' })
    expect(entry.getAttribute('aria-current')).toBe('page')
    fireEvent.click(entry)
    expect(mocks.setActiveView).toHaveBeenCalledWith('settings')
    expect(await screen.findByText('运维协管·只读')).toBeTruthy()
  })
})

describe('平台运维面板', () => {
  it('汇总跨客户月额度，并逐行展示占比、用量状态和不限量', async () => {
    const overview = makeOverview('superadmin')
    overview.tenants.push(
      ...overview.tenants
        .filter((tenant) => tenant.tenantId === ownId)
        .map((tenant) => ({
          ...tenant,
          tenantId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a14',
          slug: 'unlimited-company',
          name: '不限额企业',
          quotaUsage: makeQuotaUsage(null, 123, 'normal', 1234)
        }))
    )
    overview.quotaSummary.totalUsedMonth += 1234
    overview.quotaSummary.totalUsedMonthTokens += 1234
    overview.quotaSummary.totalUsedMonthPoints += 123
    overview.quotaSummary.totalUsedToday += 1000
    overview.quotaSummary.totalUsedTodayTokens += 1000
    overview.quotaSummary.totalUsedTodayPoints += 10
    overview.quotaSummary.totalRequestsMonth += 20
    mocks.rpc.mockResolvedValue(overview)
    render(<PlatformAdminPage />)

    expect(await screen.findByRole('heading', { name: '平台观澜算力' })).toBeTruthy()
    const summary = within(screen.getByRole('region', { name: '运行总览' }))
    expect(summary.getByText('本月已用 4,323 点')).toBeTruthy()
    expect(summary.getByText('今日 40 点 · Token 21.1 万')).toBeTruthy()
    expect(
      summary.getByText('已设上限 3 家 · 预警 1 家 · 用尽 1 家').classList.contains('text-red-700')
    ).toBe(true)
    expect(screen.getByRole('columnheader', { name: '观澜算力' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: '原始 Token' })).toBeTruthy()
    expect(screen.getAllByRole('columnheader')).toHaveLength(7)
    for (const [name, percent, status, color] of [
      ['本部企业', '25', '25%', 'bg-[#D97757]'],
      ['外部企业', '85', '临近上限', 'bg-amber-500'],
      ['待启用企业', '100', '已用尽', 'bg-red-500']
    ] as const) {
      const row = tenantRow(name)
      const bar = row.getByRole('progressbar', { name: `${name}本月观澜算力占比` })
      expect(bar.getAttribute('aria-valuenow')).toBe(percent)
      expect(bar.getAttribute('aria-valuemin')).toBe('0')
      expect(bar.getAttribute('aria-valuemax')).toBe('100')
      expect(bar.firstElementChild?.classList.contains(color)).toBe(true)
      expect(row.getByText(status)).toBeTruthy()
    }
    expect(tenantRow('外部企业').getByText('剩余 300 / 2,000')).toBeTruthy()
    const unlimited = tenantRow('不限额企业')
    expect(unlimited.getByText('本月已用 123 点')).toBeTruthy()
    expect(unlimited.getByText('不限量')).toBeTruthy()
    expect(unlimited.queryByRole('progressbar')).toBeNull()
  })

  it('旧版总览缺少额度字段时安全降级', async () => {
    const { actorTier, tenants, scheduler, browserPool, backup, aiGatewayHealth } =
      makeOverview('ops_readonly')
    mocks.rpc.mockResolvedValue({
      actorTier,
      scheduler,
      browserPool,
      backup,
      aiGatewayHealth,
      tenants: tenants.map((tenant) => ({ ...tenant, quotaUsage: undefined }))
    })
    render(<PlatformAdminPage />)
    expect(await screen.findByRole('heading', { name: '平台观澜算力' })).toBeTruthy()
    const summary = within(screen.getByRole('region', { name: '运行总览' }))
    expect(summary.getByText('本月已用 0 点')).toBeTruthy()
    expect(summary.getByText('已设上限 0 家 · 预警 0 家 · 用尽 0 家')).toBeTruthy()
    expect(tenantRow('外部企业').getByText('不限量')).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('最高总管可编辑保存三档套餐算力配置并校验保存客户月度观澜算力', async () => {
    mocks.user = { is_superadmin: true }
    const overview = makeOverview('superadmin')
    const updated = {
      ...overview,
      tenants: overview.tenants.map((tenant) =>
        tenant.tenantId === otherId
          ? { ...tenant, quotaUsage: makeQuotaUsage(6000, 1700, 'normal', 85_000) }
          : tenant
      ),
      quotaSummary: { ...overview.quotaSummary, warningTenantCount: 0 }
    }
    mocks.rpc
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({ ok: true, planPresets: overview.planPresets })
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce(updated)
    const { container } = render(<PlatformAdminPage />)
    expect(await screen.findByText('最高总管')).toBeTruthy()

    const planSection = within(screen.getByRole('region', { name: '三档套餐算力配置' }))
    const savePlanBtn = planSection.getByRole('button', { name: '保存套餐配置' }) as HTMLButtonElement
    expect(savePlanBtn.disabled).toBe(true)
    const pointsInputs = planSection.getAllByLabelText('观澜算力额度（点/月）') as HTMLInputElement[]
    fireEvent.change(pointsInputs[1]!, { target: { value: '2500' } })
    expect(savePlanBtn.disabled).toBe(false)
    fireEvent.click(savePlanBtn)
    expect(await screen.findByText('三档套餐算力配置已保存。')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}updatePlanPresets`, {
      presets: [
        { key: 'solo', monthlyQuotaPoints: 500, recommendedSeats: 1 },
        { key: 'small_team', monthlyQuotaPoints: 2500, recommendedSeats: 5 },
        { key: 'large_team', monthlyQuotaPoints: 6000, recommendedSeats: 20 }
      ]
    })

    const trigger = tenantRow('外部企业').getByRole('button', { name: '算力' })
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: '调整月度观澜算力' })
    const form = within(dialog)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.parentElement?.parentElement).toBe(document.body)
    expect(dialog.parentElement?.classList.contains('place-items-center')).toBe(true)
    expect(container.firstElementChild?.hasAttribute('inert')).toBe(true)
    expect(form.getByText(/客户：外部企业/)).toBeTruthy()
    expect(document.activeElement).toBe(form.getByRole('checkbox', { name: '不限量' }))
    const input = form.getByRole('textbox', { name: '月度观澜算力（点）' }) as HTMLInputElement
    const save = form.getByRole('button', { name: '保存观澜算力' })
    expect(input.value).toBe('2000')
    for (const value of ['0', 'abc', '100000001', '1e5']) {
      fireEvent.change(input, { target: { value } })
      fireEvent.click(save)
      expect(form.getByRole('alert').textContent).toBe(
        '请输入 1 至 100000000 之间的正数，或勾选不限量。'
      )
      expect(mocks.rpc).toHaveBeenCalledTimes(3)
    }
    fireEvent.click(form.getByRole('button', { name: /大团队版/ }))
    expect(input.value).toBe('6000')
    fireEvent.click(save)
    expect(await screen.findByText('月度观澜算力已更新。')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenNthCalledWith(4, `${prefix}setTenantQuota`, {
      tenantId: otherId,
      monthlyQuotaPoints: 6000,
      planTier: 'large_team'
    })
    expect(mocks.rpc).toHaveBeenNthCalledWith(5, `${prefix}overview`, {})
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(tenantRow('外部企业').getByText('剩余 4,300 / 6,000')).toBeTruthy()
  })

  it('最高总管可保存不限量，刷新后回显并可按退出键关闭', async () => {
    mocks.user = { is_superadmin: true }
    const overview = makeOverview('superadmin')
    const updated = {
      ...overview,
      tenants: overview.tenants.map((tenant) =>
        tenant.tenantId === otherId
          ? { ...tenant, quotaUsage: makeQuotaUsage(null, 1700, 'normal', 85_000) }
          : tenant
      ),
      quotaSummary: {
        ...overview.quotaSummary,
        quotaConfiguredTenantCount: 2,
        warningTenantCount: 0
      }
    }
    mocks.rpc
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce(updated)
    render(<PlatformAdminPage />)
    expect(await screen.findByText('最高总管')).toBeTruthy()
    const trigger = tenantRow('外部企业').getByRole('button', { name: '算力' })
    fireEvent.click(trigger)
    const form = within(screen.getByRole('dialog', { name: '调整月度观澜算力' }))
    fireEvent.click(form.getByRole('checkbox', { name: '不限量' }))
    expect(form.getByRole('textbox', { name: '月度观澜算力（点）' })).toHaveProperty('disabled', true)
    fireEvent.click(form.getByRole('button', { name: '保存观澜算力' }))
    expect(await screen.findByText('月度观澜算力已更新。')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}setTenantQuota`, {
      tenantId: otherId,
      monthlyQuotaPoints: null,
      planTier: null
    })
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, `${prefix}overview`, {})
    expect(tenantRow('外部企业').getByText('不限量')).toBeTruthy()

    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: '调整月度观澜算力' })
    const checkbox = within(dialog).getByRole('checkbox', { name: '不限量' })
    expect(checkbox).toHaveProperty('checked', true)
    expect(within(dialog).getByRole('textbox', { name: '月度观澜算力（点）' })).toHaveProperty('disabled', true)
    fireEvent.keyDown(checkbox, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(mocks.rpc).toHaveBeenCalledTimes(3)
  })

  it('由后台只读身份隐藏写操作，仍可查看总览和补采', async () => {
    mocks.user = { is_superadmin: true }
    mocks.rpc
      .mockResolvedValueOnce(makeOverview('ops_readonly'))
      .mockResolvedValueOnce({ ok: true, queued: true })
    render(<PlatformAdminPage />)

    expect(await screen.findByText('运维协管·只读')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}overview`, {})
    for (const name of [
      '客户规模',
      '云端采集浏览器',
      '每日全量备份',
      '参谋对话通道',
      '平台观澜算力'
    ]) {
      expect(screen.getByRole('heading', { name })).toBeTruthy()
    }
    for (const value of [
      '2 / 3 家启用',
      '休眠省内存',
      '当前 0 / 最多 4 个运行',
      '备份正常',
      '主通道运行中',
      '已配备用线路'
    ]) {
      expect(screen.getByText(value)).toBeTruthy()
    }
    expect(screen.getByText('本月已用 4,200 点')).toBeTruthy()
    expect(screen.getByText('已设上限 3 家 · 预警 1 家 · 用尽 1 家')).toBeTruthy()
    expect(tenantRow('外部企业').getByText('临近上限')).toBeTruthy()
    expect(tenantRow('待启用企业').getByText('已用尽')).toBeTruthy()
    for (const name of ['老板', '算力', '新增客户']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('button', { name: /更多操作/ })).toBeNull()
    expect(screen.queryByRole('dialog', { name: '调整月度观澜算力' })).toBeNull()
    expect(screen.queryByRole('dialog', { name: '新增客户' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '采集与运行策略' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '三档套餐算力配置' })).toBeNull()
    fireEvent.click(tenantRow('外部企业').getByRole('button', { name: '补采' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}triggerCollection`, { tenantId: otherId })
    expect(await screen.findByText('补采已排队。')).toBeTruthy()
  })

  it('本地只读标记与后台最高总管并存时仍隐藏写操作', async () => {
    mocks.user = { is_superadmin: true, ops_readonly: true }
    mocks.rpc.mockResolvedValue(makeOverview('superadmin'))
    render(<PlatformAdminPage />)
    expect(await screen.findByText('运维协管·只读')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '算力' })).toBeNull()
    expect(screen.queryByRole('button', { name: '新增客户' })).toBeNull()
    expect(screen.queryByRole('button', { name: '老板' })).toBeNull()
    expect(screen.queryByRole('button', { name: /更多操作/ })).toBeNull()
    expect(screen.queryByRole('dialog', { name: '调整月度观澜算力' })).toBeNull()
    expect(screen.queryByRole('dialog', { name: '新增客户' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '采集与运行策略' })).toBeNull()
  })

  it.each([{ tenant_id: ownId }, { tenant_slug: 'own-company' }, { tenantName: '本部企业' }])(
    '按任一登录企业标记防止停用自身：%j',
    async (identifier) => {
      mocks.user = { is_superadmin: true, ...identifier }
      mocks.rpc.mockResolvedValue(makeOverview('superadmin'))
      render(<PlatformAdminPage />)
      expect(await screen.findByText('最高总管')).toBeTruthy()
      const menu = openRowMoreMenu('本部企业')
      const disable = menu.getByRole('menuitem', { name: '停用客户' }) as HTMLButtonElement
      expect(disable.disabled).toBe(true)
      expect(menu.getByText('当前登录企业不可停用')).toBeTruthy()
      fireEvent.click(disable)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(mocks.rpc).toHaveBeenCalledTimes(1)
    }
  )

  it('最高总管可确认停用、同步权限、筛选客户并更新运行策略', async () => {
    mocks.user = { is_superadmin: true, tenant_id: ownId }
    let overview = makeOverview('superadmin')
    mocks.rpc.mockImplementation(async (method) => {
      switch (method) {
        case `${prefix}overview`:
          return overview
        case `${prefix}setTenantStatus`:
          overview = {
            ...overview,
            tenants: overview.tenants.map((tenant) =>
              tenant.tenantId === otherId ? { ...tenant, enabled: false } : tenant
            )
          }
          return { ok: true, tenantId: otherId, enabled: false }
        case `${prefix}syncTenantSeats`:
          return {
            ok: true,
            syncedCount: 3,
            failedCount: 0,
            ddlRebuiltCount: 0,
            scopeRowsUpdatedCount: 3
          }
        case `${prefix}updateSchedulerConfig`:
          return { ok: true, scheduler: overview.scheduler }
        default:
          throw new Error('unexpected method')
      }
    })
    render(<PlatformAdminPage />)
    expect(await screen.findByText('最高总管')).toBeTruthy()

    const strategyHeading = screen.getByRole('heading', { name: '采集与运行策略' })
    const listHeading = screen.getByRole('heading', { name: '客户列表' })
    expect(
      strategyHeading.compareDocumentPosition(listHeading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    const disabledMenu = openRowMoreMenu('待启用企业')
    expect(disabledMenu.getByRole('menuitem', { name: '启用客户' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })

    const otherMenu = openRowMoreMenu('外部企业')
    fireEvent.click(otherMenu.getByRole('menuitem', { name: '停用客户' }))
    const dialog = screen.getByRole('dialog', { name: '确认停用客户' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.parentElement?.classList.contains('place-items-center')).toBe(true)
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.rpc).toHaveBeenCalledTimes(1)

    fireEvent.click(openRowMoreMenu('外部企业').getByRole('menuitem', { name: '停用客户' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}setTenantStatus`, {
      tenantId: otherId,
      enabled: false
    })
    expect(await screen.findByText('客户已停用。')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, `${prefix}overview`, {})
    expect(openRowMoreMenu('外部企业').getByRole('menuitem', { name: '启用客户' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })

    fireEvent.click(openRowMoreMenu('外部企业').getByRole('menuitem', { name: '同步权限视图' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}syncTenantSeats`, { tenantId: otherId })
    expect(await screen.findByText('权限视图同步结束：成功 3 项，失败 0 项。')).toBeTruthy()

    const search = screen.getByRole('searchbox', { name: '搜索客户' })
    fireEvent.change(search, { target: { value: '外部' } })
    expect(screen.queryByRole('row', { name: /本部企业/ })).toBeNull()
    expect(screen.getByRole('row', { name: /外部企业/ })).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })

    const saveButton = screen.getByRole('button', { name: '保存设置' }) as HTMLButtonElement
    expect(saveButton.disabled).toBe(true)
    const ownTenant = screen.getByRole('checkbox', { name: '本部企业' }) as HTMLInputElement
    expect(ownTenant.checked).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: '外部企业' }))
    expect(saveButton.disabled).toBe(false)

    const slotGroup = within(screen.getByRole('radiogroup', { name: '最多同时运行' }))
    expect(slotGroup.getByRole('radio', { name: '4' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(slotGroup.getByRole('radio', { name: '6' }))
    expect(slotGroup.getByRole('radio', { name: '6' }).getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('switch', { name: '闲时休眠省内存' }))
    expect((slotGroup.getByRole('radio', { name: '6' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole('switch', { name: '异常自动重启' }))
    fireEvent.click(saveButton)
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}updateSchedulerConfig`, {
      config: {
        ORCA_SCHEDULER_TENANT_IDS: [ownId, otherId],
        ORCA_BROWSER_POOL_ENABLED: false,
        ORCA_BROWSER_POOL_MAX_ACTIVE: 6,
        ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH: true
      }
    })
    expect(await screen.findByText('调度配置已保存。')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenLastCalledWith(`${prefix}overview`, {})
  })

  it('表格、配置、弹窗和错误提示均不透出内部字段或原始错误', async () => {
    mocks.user = { is_superadmin: true, tenant_id: ownId }
    const overview = makeOverview('superadmin')
    overview.tenants = overview.tenants.map((tenant) =>
      tenant.tenantId === otherId
        ? {
            ...tenant,
            name: `外部企业 ${internalDetails}`,
            collectionStatus: { ...tenant.collectionStatus, overallStatus: internalDetails }
          }
        : tenant
    )
    mocks.rpc.mockResolvedValueOnce(overview).mockRejectedValueOnce(new Error(internalDetails))
    render(<PlatformAdminPage />)
    expect(await screen.findByText('最高总管')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(legacyForbiddenText)
    expect(document.body.textContent).not.toContain('other-company')

    fireEvent.click(openRowMoreMenu('客户 2').getByRole('menuitem', { name: '停用客户' }))
    expect(screen.getByRole('dialog').textContent).not.toMatch(legacyForbiddenText)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' }))
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '未能停用客户，请稍后重试。'
    )
    expect(document.body.textContent).not.toMatch(legacyForbiddenText)
  })

  it('调额弹窗、页面和保存失败提示不泄露内部字段', async () => {
    mocks.user = { is_superadmin: true }
    const overview = makeOverview('superadmin')
    overview.tenants = overview.tenants.map((tenant) =>
      tenant.tenantId === otherId ? { ...tenant, name: `外部企业 ${internalDetails}` } : tenant
    )
    mocks.rpc.mockResolvedValueOnce(overview).mockRejectedValueOnce(new Error(internalDetails))
    render(<PlatformAdminPage />)
    expect(await screen.findByText('最高总管')).toBeTruthy()
    fireEvent.click(tenantRow('客户 2').getByRole('button', { name: '算力' }))
    const dialog = screen.getByRole('dialog', { name: '调整月度观澜算力' })
    expect(within(dialog).getByText(/客户：客户 2/)).toBeTruthy()
    for (const text of [dialog.textContent, document.body.textContent]) {
      expect(text).not.toMatch(legacyForbiddenText)
      expect(text).not.toContain('other-company')
    }
    fireEvent.click(within(dialog).getByRole('button', { name: '保存观澜算力' }))
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '未能保存月度观澜算力，请稍后重试。'
    )
    expect(document.body.textContent).not.toMatch(legacyForbiddenText)
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
  })

  it('手动刷新失败后可重试且不会保留过时的写操作', async () => {
    mocks.user = { is_superadmin: true }
    mocks.rpc
      .mockResolvedValueOnce(makeOverview('superadmin'))
      .mockRejectedValueOnce(new Error(internalDetails))
      .mockResolvedValueOnce(makeOverview('ops_readonly'))
    render(<PlatformAdminPage />)
    expect(await screen.findByText('最高总管')).toBeTruthy()
    const refresh = screen.getByRole('button', { name: '刷新状态' })
    fireEvent.click(refresh)
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '未能读取运维状态，请稍后刷新。'
    )
    expect(screen.queryByRole('button', { name: /更多操作/ })).toBeNull()
    fireEvent.click(refresh)
    expect(await screen.findByText('运维协管·只读')).toBeTruthy()
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(3))
  })
})

const onboardResult = {
  ok: true,
  tenantId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a14',
  slug: 'harbor_team',
  companyName: '海港商贸',
  bossUsername: 'Harbor.boss-1',
  tempPassword: 'm7#Token!v89',
  monthlyQuota: null,
  monthlyQuotaPoints: 2000,
  planTier: 'small_team' as const,
  browserReady: true,
  schedulerAdded: true
}

async function openOnboardDialog() {
  mocks.user = { is_superadmin: true }
  const page = render(<PlatformAdminPage />)
  expect(screen.queryByRole('button', { name: '新增客户' })).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  const trigger = await screen.findByRole('button', { name: '新增客户' })
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: '新增客户' })
  return { ...page, trigger, dialog, form: within(dialog) }
}

function fillOnboardForm(form: ReturnType<typeof within>) {
  for (const [name, value] of [
    ['客户名称', onboardResult.companyName],
    ['老板登录账号', onboardResult.bossUsername]
  ]) {
    fireEvent.change(form.getByRole('textbox', { name }), { target: { value } })
  }
  fireEvent.click(form.getByRole('button', { name: '高级设置（可选）' }))
  fireEvent.change(form.getByRole('textbox', { name: '专属短码（选填）' }), {
    target: { value: onboardResult.slug }
  })
}

describe('新增客户', () => {
  it('加载后在刷新左侧显示入口，弹窗居中并管理焦点及底层交互', async () => {
    mocks.rpc.mockResolvedValueOnce(makeOverview('superadmin'))
    const { container, trigger, dialog, form } = await openOnboardDialog()
    expect(trigger.nextElementSibling).toBe(within(container).getByText('刷新状态'))
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.parentElement?.parentElement).toBe(document.body)
    expect(dialog.parentElement?.classList.contains('place-items-center')).toBe(true)
    expect(container.firstElementChild?.hasAttribute('inert')).toBe(true)
    const first = form.getByRole('textbox', { name: '客户名称' })
    const last = form.getByRole('button', { name: '开通客户空间' })
    expect(document.activeElement).toBe(first)
    expect(form.getByRole('checkbox', { name: '不限量' })).toHaveProperty('checked', true)
    expect(form.getByRole('textbox', { name: '初始月度观澜算力（点）' })).toHaveProperty('disabled', true)
    expect(document.body.textContent).not.toMatch(forbiddenText)
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(container.firstElementChild?.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it.each([
    { field: '客户名称', value: '', message: '请填写 2 至 60 个字符的客户名称' },
    { field: '客户名称', value: '海港“商贸”', message: '请填写 2 至 60 个字符的客户名称' },
    { field: '客户名称', value: '海港 密钥', message: '请填写 2 至 60 个字符的客户名称' },
    { field: '专属短码（选填）', value: 'Bad-Code', message: '专属短码不合要求或已被系统保留' },
    { field: '专属短码（选填）', value: 'root', message: '专属短码不合要求或已被系统保留' },
    { field: '专属短码（选填）', value: 'harbor_u1', message: '专属短码不合要求或已被系统保留' },
    { field: '老板登录账号', value: '12老板', message: '老板登录账号格式不正确' },
    { field: '老板登录账号', value: 'boss..name', message: '老板登录账号格式不正确' },
    { field: '初始月度观澜算力（点）', value: '0', message: '初始月度观澜算力须为' },
    { field: '代理商编号（选填）', value: '12a', message: '代理商编号只能填写 1 至 32 位数字' }
  ])('拦截无效的$field（$value），不发出开户请求', async ({ field, value, message }) => {
    mocks.rpc.mockResolvedValueOnce(makeOverview('superadmin'))
    const { form } = await openOnboardDialog()
    fillOnboardForm(form)
    if (field === '初始月度观澜算力（点）') {
      fireEvent.click(form.getByRole('checkbox', { name: '不限量' }))
    }
    fireEvent.change(form.getByRole('textbox', { name: field }), { target: { value } })
    fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    expect(form.getByRole('alert').textContent).toContain(message)
    expect(form.getByRole('alert').textContent).not.toMatch(forbiddenText)
    expect(mocks.rpc.mock.calls).toEqual([[`${prefix}overview`, {}]])
  })

  it.each([
    { label: '合法姓名', input: `  ${'𠮷'.repeat(29)}宁  `, expected: `${'𠮷'.repeat(29)}宁` },
    { label: '未填姓名', input: '', expected: '' }
  ])('$label可提交，交付卡片和复制文案仅展示非空姓名', async ({ input, expected }) => {
    const overview = makeOverview('superadmin')
    mocks.rpc
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({ ...onboardResult, bossName: expected || '  ', monthlyQuota: null })
      .mockResolvedValueOnce(overview)
    const { form } = await openOnboardDialog()
    fillOnboardForm(form)
    const name = form.getByRole('textbox', { name: '老板姓名（选填）' })
    expect(name).toHaveProperty('required', false)
    if (input) {
      fireEvent.change(name, { target: { value: input } })
    }
    fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}onboardTenant`, {
      companyName: onboardResult.companyName,
      slug: onboardResult.slug,
      bossUsername: onboardResult.bossUsername,
      bossName: expected,
      monthlyQuota: null,
      monthlyQuotaPoints: null,
      planTier: null,
      agencyId: null
    })

    const delivery = within(await screen.findByRole('dialog', { name: '客户空间已开通' }))
    const nameLabel = delivery.queryByText('老板姓名', { selector: 'dt' })
    if (expected) {
      expect(nameLabel?.nextElementSibling).toBe(delivery.getByText(expected, { selector: 'dd' }))
    } else {
      expect(nameLabel).toBeNull()
    }
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    fireEvent.click(delivery.getByRole('button', { name: '一键复制交付信息' }))
    expect(await delivery.findByText('已复制交付信息')).toBeTruthy()
    const nameLines = writeText.mock.lastCall?.[0]
      .split('\n')
      .filter((line) => line.startsWith('老板姓名：'))
    expect(nameLines).toEqual(expected ? [`老板姓名：${expected}`] : [])
  })

  it('拦截超长姓名、引号、特殊字符和敏感词，不发出开户请求', async () => {
    mocks.rpc.mockResolvedValueOnce(makeOverview('superadmin'))
    const { form } = await openOnboardDialog()
    fillOnboardForm(form)
    const name = form.getByRole('textbox', { name: '老板姓名（选填）' })
    const submit = form.getByRole('button', { name: '开通客户空间' })
    mocks.rpc.mockClear()
    for (const value of [
      '𠮷'.repeat(31),
      '张“宁”',
      '张\\宁',
      '张`宁',
      '张$宁',
      '张;宁',
      '张\t宁',
      '张 密钥'
    ]) {
      fireEvent.change(name, { target: { value } })
      fireEvent.click(submit)
      expect(form.getByRole('alert').textContent).toBe(
        '请填写 1 至 30 个常规字符的老板姓名，不要使用引号、特殊控制字符或敏感词。'
      )
      expect(mocks.rpc).not.toHaveBeenCalled()
    }
  })

  it('提交中锁定表单，成功刷新客户列表，复制后关闭并清除一次性密码', async () => {
    const overview = makeOverview('superadmin')
    const updated = makeOverview('superadmin')
    updated.tenants.push({
      tenantId: onboardResult.tenantId,
      slug: onboardResult.slug,
      name: onboardResult.companyName,
      enabled: true,
      boundCityCount: 0,
      inGuanlanScheduler: true,
      quotaUsage: makeQuotaUsage(onboardResult.monthlyQuota, 0, 'normal'),
      collectionStatus: {
        overallStatus: 'unknown',
        alertSummary: '',
        lastSuccessAt: null,
        activeAlertKind: null
      }
    })
    let resolveOnboard!: (result: typeof onboardResult) => void
    const pending = new Promise<typeof onboardResult>((resolve) => {
      resolveOnboard = resolve
    })
    mocks.rpc
      .mockResolvedValueOnce(overview)
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(updated)
    const { container, trigger, dialog, form } = await openOnboardDialog()
    fillOnboardForm(form)
    fireEvent.click(form.getByRole('checkbox', { name: '不限量' }))
    fireEvent.change(form.getByRole('textbox', { name: '初始月度观澜算力（点）' }), {
      target: { value: '2000' }
    })
    fireEvent.change(form.getByRole('textbox', { name: '代理商编号（选填）' }), {
      target: { value: '000123' }
    })
    fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}onboardTenant`, {
      companyName: onboardResult.companyName,
      slug: onboardResult.slug,
      bossUsername: onboardResult.bossUsername,
      bossName: '',
      monthlyQuota: null,
      monthlyQuotaPoints: 2000,
      planTier: 'custom',
      agencyId: '000123'
    })
    const submitting = form.getByRole('button', { name: '正在开通独立空间，请稍候…' })
    for (const control of Array.from(dialog.querySelectorAll('input, button'))) {
      expect(control).toHaveProperty('disabled', true)
    }
    fireEvent.click(submitting)
    fireEvent.submit(dialog)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: '新增客户' })).toBe(dialog)
    expect(mocks.rpc).toHaveBeenCalledTimes(2)

    resolveOnboard(onboardResult)
    const card = await screen.findByRole('dialog', { name: '客户空间已开通' })
    const delivery = within(card)
    const loginUrl = window.location.origin ? `${window.location.origin}/orca/` : '/orca/'
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, `${prefix}overview`, {})
    expect(
      await within(container).findByText(onboardResult.companyName, { selector: 'th' })
    ).toBeTruthy()
    expect(document.activeElement).toBe(delivery.getByRole('heading', { name: '客户空间已开通' }))
    for (const text of [
      onboardResult.companyName,
      loginUrl,
      onboardResult.bossUsername,
      onboardResult.tempPassword
    ]) {
      expect(delivery.getByText(text)).toBeTruthy()
    }
    expect(delivery.getByText(/初始密码仅显示这一次，关闭后无法再次查看/)).toBeTruthy()
    expect(card.textContent).toContain('月度观澜算力：2,000 点（小团队版）')
    expect(card.textContent).toContain('定时采集已接入')
    expect(card.textContent).toContain('托管浏览器已就绪')
    expect(container.textContent).not.toMatch(forbiddenText)
    expect(
      card.textContent?.replace(loginUrl, '').replace(onboardResult.tempPassword, '')
    ).not.toMatch(forbiddenText)

    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error(internalDetails))
      .mockResolvedValueOnce(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const copy = delivery.getByRole('button', { name: '一键复制交付信息' })
    fireEvent.click(copy)
    expect(await delivery.findByText('请手动选中上方内容复制')).toBeTruthy()
    fireEvent.click(copy)
    expect(await delivery.findByText('已复制交付信息')).toBeTruthy()
    const copied = writeText.mock.lastCall?.[0] ?? ''
    for (const line of [
      `客户名称：${onboardResult.companyName}`,
      `登录网址：${loginUrl}`,
      `老板账号：${onboardResult.bossUsername}`,
      `一次性初始密码：${onboardResult.tempPassword}`,
      '首次登录后建议及时修改密码，并按提示完成远程扫码登录解锁自动采集。'
    ]) {
      expect(copied.split('\n')).toContain(line)
    }
    expect(copied.replace(loginUrl, '').replace(onboardResult.tempPassword, '')).not.toMatch(
      forbiddenText
    )

    fireEvent.click(delivery.getByRole('button', { name: '我已保存并关闭' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.textContent).not.toContain(onboardResult.tempPassword)
    expect(document.activeElement).toBe(trigger)
    fireEvent.click(trigger)
    const blank = within(screen.getByRole('dialog', { name: '新增客户' }))
    for (const input of blank.getAllByRole('textbox')) {
      expect(input).toHaveProperty('value', '')
    }
    expect(blank.getByRole('checkbox', { name: '不限量' })).toHaveProperty('checked', true)
    expect(document.body.textContent).not.toContain(onboardResult.tempPassword)
  })

  it('只展示安全的中文开户错误，保留输入并允许修改重试', async () => {
    mocks.rpc
      .mockResolvedValueOnce(makeOverview('superadmin'))
      .mockRejectedValueOnce(new Error('该客户名称已存在，请换一个。'))
      .mockRejectedValueOnce(new Error(`开通失败：${internalDetails}`))
    const { form } = await openOnboardDialog()
    fillOnboardForm(form)
    const submit = () => fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    submit()
    expect(await form.findByRole('alert')).toHaveProperty(
      'textContent',
      '该客户名称已存在，请换一个。'
    )
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}onboardTenant`, {
      companyName: onboardResult.companyName,
      slug: onboardResult.slug,
      bossUsername: onboardResult.bossUsername,
      bossName: '',
      monthlyQuota: null,
      monthlyQuotaPoints: null,
      planTier: null,
      agencyId: null
    })
    const input = form.getByRole('textbox', { name: '客户名称' })
    expect(input).toHaveProperty('value', onboardResult.companyName)
    fireEvent.change(input, { target: { value: '海港分部' } })
    submit()
    expect(await form.findByRole('alert')).toHaveProperty(
      'textContent',
      '未能开通客户空间，请检查输入后重试。'
    )
    expect(document.body.textContent).not.toMatch(forbiddenText)
    expect(mocks.rpc).toHaveBeenCalledTimes(3)
  })

  it('总览刷新失败时仍可保存交付信息，按退出键关闭后清除密码', async () => {
    mocks.rpc
      .mockResolvedValueOnce(makeOverview('superadmin'))
      .mockResolvedValueOnce(onboardResult)
      .mockRejectedValueOnce(new Error(internalDetails))
    const { form, trigger } = await openOnboardDialog()
    fillOnboardForm(form)
    fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    const card = await screen.findByRole('dialog', { name: '客户空间已开通' })
    expect(await screen.findByText('未能读取运维状态，请稍后刷新。')).toBeTruthy()
    expect(within(card).getByText(onboardResult.tempPassword)).toBeTruthy()
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.textContent).not.toContain(onboardResult.tempPassword)
    expect(document.activeElement).toBe(trigger)
  })

  it('手机号账号免填短码直接开通，回执展示自动生成的专属短码与老板账号', async () => {
    const overview = makeOverview('superadmin')
    const opened = { ...onboardResult, slug: 'c_ab12cd34', bossUsername: '13142841002' }
    mocks.rpc
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce(opened)
      .mockResolvedValueOnce(overview)
    const { form } = await openOnboardDialog()
    fireEvent.change(form.getByRole('textbox', { name: '客户名称' }), {
      target: { value: onboardResult.companyName }
    })
    const username = form.getByRole('textbox', { name: '老板登录账号' })
    expect(username).toHaveProperty('placeholder', '支持手机号或字母开头的登录账号')
    fireEvent.change(username, { target: { value: '13142841002' } })
    const advanced = form.getByRole('button', { name: '高级设置（可选）' })
    expect(advanced.getAttribute('aria-expanded')).toBe('false')
    expect(form.queryByRole('textbox', { name: '专属短码（选填）' })).toBeNull()
    fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}onboardTenant`, {
      companyName: onboardResult.companyName,
      slug: '',
      bossUsername: '13142841002',
      bossName: '',
      monthlyQuota: null,
      monthlyQuotaPoints: null,
      planTier: null,
      agencyId: null
    })
    const delivery = within(await screen.findByRole('dialog', { name: '客户空间已开通' }))
    expect(delivery.getByText('专属短码', { selector: 'dt' }).nextElementSibling).toBe(
      delivery.getByText('c_ab12cd34', { selector: 'dd' })
    )
    expect(delivery.getByText('13142841002')).toBeTruthy()
  })

  it('高级设置里大写短码自动转小写提交', async () => {
    const overview = makeOverview('superadmin')
    mocks.rpc
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({ ...onboardResult, slug: 'my_shop_01' })
      .mockResolvedValueOnce(overview)
    const { form } = await openOnboardDialog()
    fireEvent.change(form.getByRole('textbox', { name: '客户名称' }), {
      target: { value: onboardResult.companyName }
    })
    fireEvent.change(form.getByRole('textbox', { name: '老板登录账号' }), {
      target: { value: onboardResult.bossUsername }
    })
    const advanced = form.getByRole('button', { name: '高级设置（可选）' })
    fireEvent.click(advanced)
    expect(advanced.getAttribute('aria-expanded')).toBe('true')
    const slugInput = form.getByRole('textbox', { name: '专属短码（选填）' })
    fireEvent.change(slugInput, { target: { value: 'My_Shop_01' } })
    expect(slugInput).toHaveProperty('value', 'my_shop_01')
    fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}onboardTenant`, {
      companyName: onboardResult.companyName,
      slug: 'my_shop_01',
      bossUsername: onboardResult.bossUsername,
      bossName: '',
      monthlyQuota: null,
      monthlyQuotaPoints: null,
      planTier: null,
      agencyId: null
    })
    expect(await screen.findByRole('dialog', { name: '客户空间已开通' })).toBeTruthy()
  })

  it('三档套餐一键填入观澜算力，不限量可随时切回', async () => {
    const overview = makeOverview('superadmin')
    mocks.rpc
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({ ...onboardResult, monthlyQuotaPoints: 2000, planTier: 'small_team' })
      .mockResolvedValueOnce(overview)
    const { form } = await openOnboardDialog()
    fillOnboardForm(form)
    const quota = form.getByRole('textbox', { name: '初始月度观澜算力（点）' })
    const unlimited = form.getByRole('checkbox', { name: '不限量' })
    expect(unlimited).toHaveProperty('checked', true)
    for (const [label, value, hint] of [
      ['单人版 · 500', '500', '已设 500 点/月'],
      ['小团队版 · 2,000', '2000', '已设 2,000 点/月'],
      ['大团队版 · 6,000', '6000', '已设 6,000 点/月']
    ] as const) {
      fireEvent.click(form.getByRole('button', { name: label }))
      expect(unlimited).toHaveProperty('checked', false)
      expect(quota).toHaveProperty('value', value)
      expect(quota).toHaveProperty('disabled', false)
      expect(form.getByText(hint)).toBeTruthy()
    }
    fireEvent.click(unlimited)
    expect(unlimited).toHaveProperty('checked', true)
    expect(quota).toHaveProperty('disabled', true)
    expect(form.queryByText('已设 6,000 点/月')).toBeNull()
    fireEvent.click(form.getByRole('button', { name: '小团队版 · 2,000' }))
    fireEvent.click(form.getByRole('button', { name: '开通客户空间' }))
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, `${prefix}onboardTenant`, {
      companyName: onboardResult.companyName,
      slug: onboardResult.slug,
      bossUsername: onboardResult.bossUsername,
      bossName: '',
      monthlyQuota: null,
      monthlyQuotaPoints: 2000,
      planTier: 'small_team',
      agencyId: null
    })
    expect(await screen.findByRole('dialog', { name: '客户空间已开通' })).toBeTruthy()
  })
})

const bossListInitial = [
  {
    userId: 7,
    username: '13800000001',
    displayName: '张老板',
    isActive: true,
    createdAt: null,
    lastLoginAt: null,
    mustChangePassword: false
  },
  {
    userId: 8,
    username: 'Old.Boss',
    displayName: '',
    isActive: false,
    createdAt: null,
    lastLoginAt: null,
    mustChangePassword: true
  }
]
const newBossResult = {
  ok: true,
  tenantId: otherId,
  userId: 9,
  username: '13142841002',
  displayName: '',
  tempPassword: 'Zx9kQ2vLm47p',
  passwordGenerated: true,
  isActive: true,
  accessSyncPending: false
}

function mockBossesRpc(
  options: {
    bosses?: typeof bossListInitial
    updatedBosses?: typeof bossListInitial
    createResult?: typeof newBossResult
    createError?: Error
    listError?: Error
  } = {}
) {
  let listCalls = 0
  mocks.rpc.mockImplementation(async (method) => {
    switch (method) {
      case `${prefix}overview`:
        return makeOverview('superadmin')
      case `${prefix}listTenantBosses`:
        listCalls += 1
        if (options.listError && listCalls === 1) {
          throw options.listError
        }
        return {
          ok: true,
          tenantId: otherId,
          bosses:
            listCalls > 1 && options.updatedBosses
              ? options.updatedBosses
              : (options.bosses ?? bossListInitial)
        }
      case `${prefix}createTenantBoss`:
        if (options.createError) {
          throw options.createError
        }
        return options.createResult ?? newBossResult
      default:
        throw new Error('unexpected method')
    }
  })
}

async function openBossesDialog(rowName = '外部企业') {
  mocks.user = { is_superadmin: true }
  const page = render(<PlatformAdminPage />)
  expect(await screen.findByText('最高总管')).toBeTruthy()
  const trigger = tenantRow(rowName).getByRole('button', { name: '老板' })
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: `管理老板 · ${rowName}` })
  return { ...page, trigger, dialog, form: within(dialog) }
}

describe('管理老板', () => {
  it('总管打开弹窗自动加载已有老板，居中弹窗并管理焦点', async () => {
    mockBossesRpc()
    const { container, trigger, dialog, form } = await openBossesDialog()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.parentElement?.parentElement).toBe(document.body)
    expect(dialog.parentElement?.classList.contains('place-items-center')).toBe(true)
    expect(container.firstElementChild?.hasAttribute('inert')).toBe(true)
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}listTenantBosses`, { tenantId: otherId })
    expect(await form.findByText('张老板')).toBeTruthy()
    expect(form.getByText('13800000001')).toBeTruthy()
    expect(form.getByText('Old.Boss')).toBeTruthy()
    expect(form.getByText('未填写姓名')).toBeTruthy()
    expect(form.getByText('启用中')).toBeTruthy()
    expect(form.getByText('已停用')).toBeTruthy()
    expect(document.activeElement).toBe(form.getByRole('textbox', { name: '老板登录账号' }))
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(container.firstElementChild?.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('手机号留空密码新增老板，展示一次性登录信息并自动刷新列表', async () => {
    const updatedBosses = [
      ...bossListInitial,
      {
        userId: 9,
        username: newBossResult.username,
        displayName: '',
        isActive: true,
        createdAt: null,
        lastLoginAt: null,
        mustChangePassword: true
      }
    ]
    mockBossesRpc({ updatedBosses })
    const { trigger, dialog, form } = await openBossesDialog()
    expect(await form.findByText('张老板')).toBeTruthy()
    const username = form.getByRole('textbox', { name: '老板登录账号' })
    expect(username).toHaveProperty('placeholder', '支持 11 位手机号或字母数字开头的登录账号')
    fireEvent.change(username, { target: { value: '13142841002' } })
    const password = form.getByRole('textbox', { name: '初始密码（选填）' })
    expect(password).toHaveProperty('placeholder', '留空自动生成安全初始密码')
    fireEvent.click(form.getByRole('button', { name: '新增老板' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}createTenantBoss`, {
      tenantId: otherId,
      username: '13142841002',
      displayName: '',
      password: ''
    })
    expect(await form.findByText('老板账号已开通')).toBeTruthy()
    expect(form.getByText(newBossResult.tempPassword)).toBeTruthy()
    expect(form.getByText('初始密码由系统自动生成')).toBeTruthy()
    expect(form.getByText(/初始密码仅显示这一次，关闭后无法再次查看/)).toBeTruthy()
    const listRegion = within(dialog).getByRole('region', { name: '已有老板' })
    await waitFor(() => expect(within(listRegion).getByText('13142841002')).toBeTruthy())
    expect(
      mocks.rpc.mock.calls.filter(([method]) => method === `${prefix}listTenantBosses`)
    ).toHaveLength(2)
    const loginUrl = window.location.origin ? `${window.location.origin}/orca/` : '/orca/'
    const card = form.getByRole('region', { name: '开通结果' })
    expect(card.textContent).toContain('外部企业')
    expect(card.textContent).toContain(loginUrl)
    expect(
      card.textContent?.replace(loginUrl, '').replace(newBossResult.tempPassword, '')
    ).not.toMatch(forbiddenText)

    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    fireEvent.click(form.getByRole('button', { name: '一键复制' }))
    expect(await form.findByText('已复制登录信息')).toBeTruthy()
    const copied = writeText.mock.lastCall?.[0] ?? ''
    for (const line of [
      '客户名称：外部企业',
      `登录网址：${loginUrl}`,
      `老板登录账号：${newBossResult.username}`,
      `一次性初始密码：${newBossResult.tempPassword}`
    ]) {
      expect(copied.split('\n')).toContain(line)
    }
    expect(copied.replace(loginUrl, '').replace(newBossResult.tempPassword, '')).not.toMatch(
      forbiddenText
    )

    fireEvent.click(form.getByRole('button', { name: '继续新增老板' }))
    for (const input of form.getAllByRole('textbox')) {
      expect(input).toHaveProperty('value', '')
    }
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.textContent).not.toContain(newBossResult.tempPassword)
    expect(document.activeElement).toBe(trigger)
  })

  it('显式密码与老板姓名原样透传提交', async () => {
    mockBossesRpc({
      createResult: {
        ...newBossResult,
        username: 'New.Boss-2',
        displayName: '王老板',
        tempPassword: 'Abcdef123456',
        passwordGenerated: false
      }
    })
    const { form } = await openBossesDialog()
    expect(await form.findByText('张老板')).toBeTruthy()
    fireEvent.change(form.getByRole('textbox', { name: '老板登录账号' }), {
      target: { value: 'New.Boss-2' }
    })
    fireEvent.change(form.getByRole('textbox', { name: '老板姓名（选填）' }), {
      target: { value: ' 王老板 ' }
    })
    fireEvent.change(form.getByRole('textbox', { name: '初始密码（选填）' }), {
      target: { value: 'Abcdef123456' }
    })
    fireEvent.click(form.getByRole('button', { name: '新增老板' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}createTenantBoss`, {
      tenantId: otherId,
      username: 'New.Boss-2',
      displayName: '王老板',
      password: 'Abcdef123456'
    })
    expect(await form.findByText('老板账号已开通')).toBeTruthy()
    expect(form.getByText('王老板', { selector: 'dd' })).toBeTruthy()
    expect(form.getByText('初始密码为本次手动填写')).toBeTruthy()
    expect(form.getByText('Abcdef123456')).toBeTruthy()
  })

  it('非法账号、非法姓名或过短密码前端拦截，不发出新增请求', async () => {
    mockBossesRpc()
    const { form } = await openBossesDialog()
    expect(await form.findByText('张老板')).toBeTruthy()
    const username = form.getByRole('textbox', { name: '老板登录账号' })
    const displayName = form.getByRole('textbox', { name: '老板姓名（选填）' })
    const password = form.getByRole('textbox', { name: '初始密码（选填）' })
    const submit = form.getByRole('button', { name: '新增老板' })
    fireEvent.change(username, { target: { value: 'boss..name' } })
    fireEvent.click(submit)
    expect(form.getByRole('alert').textContent).toContain('老板登录账号格式不正确')
    fireEvent.change(username, { target: { value: '13142841002' } })
    fireEvent.change(displayName, { target: { value: '张“宁”' } })
    fireEvent.click(submit)
    expect(form.getByRole('alert').textContent).toContain('请填写 1 至 30 个常规字符的老板姓名')
    fireEvent.change(displayName, { target: { value: '' } })
    fireEvent.change(password, { target: { value: '12345' } })
    fireEvent.click(submit)
    expect(form.getByRole('alert').textContent).toContain('初始密码长度须为 6～128 位')
    expect(form.getByRole('alert').textContent).not.toMatch(forbiddenText)
    expect(mocks.rpc.mock.calls.some(([method]) => method === `${prefix}createTenantBoss`)).toBe(
      false
    )
  })

  it('重复账号错误在弹窗内提示，保留输入且不关闭弹窗', async () => {
    mockBossesRpc({ createError: new Error('该老板登录账号已存在，请更换后重试。') })
    const { dialog, form } = await openBossesDialog()
    expect(await form.findByText('张老板')).toBeTruthy()
    fireEvent.change(form.getByRole('textbox', { name: '老板登录账号' }), {
      target: { value: '13142841002' }
    })
    fireEvent.click(form.getByRole('button', { name: '新增老板' }))
    expect(await form.findByRole('alert')).toHaveProperty(
      'textContent',
      '该老板登录账号已存在，请更换后重试。'
    )
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(form.getByRole('textbox', { name: '老板登录账号' })).toHaveProperty(
      'value',
      '13142841002'
    )
    expect(form.queryByText('老板账号已开通')).toBeNull()
  })

  it('列表加载失败展示大白话提示并可重新加载', async () => {
    mockBossesRpc({ listError: new Error(internalDetails) })
    const { dialog, form } = await openBossesDialog()
    expect(await form.findByRole('alert')).toHaveProperty(
      'textContent',
      '未能读取已有老板，请稍后重试。'
    )
    expect(document.body.textContent).not.toMatch(forbiddenText)
    fireEvent.click(form.getByRole('button', { name: '重新加载' }))
    expect(await form.findByText('张老板')).toBeTruthy()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('空列表展示占位提示', async () => {
    mockBossesRpc({ bosses: [] })
    const { form } = await openBossesDialog()
    expect(await form.findByText('暂未查询到老板账号')).toBeTruthy()
  })
})
