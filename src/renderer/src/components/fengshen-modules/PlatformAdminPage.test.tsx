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
const internalDetails = `tenant_id ${otherId} slug fs_db_test HMAC ORCA_CONFIG SQL PG 密码 密钥 ¥123.45`
const forbiddenText =
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|fs_db_|hmac|orca_|tenant_id|\b(?:sql|pg|slug)\b|密码|密钥|¥123\.45/i

function makeOverview(actorTier: 'superadmin' | 'ops_readonly') {
  const tenants: {
    tenantId: string
    slug: string
    name: string
    enabled: boolean
    boundCityCount: number
    inGuanlanScheduler: boolean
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

beforeEach(() => {
  mocks.user = {}
  mocks.rpc.mockReset()
  mocks.setActiveView.mockClear()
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
  it('由后台只读身份隐藏写操作，仍可查看总览和补采', async () => {
    mocks.user = { is_superadmin: true }
    mocks.rpc
      .mockResolvedValueOnce(makeOverview('ops_readonly'))
      .mockResolvedValueOnce({ ok: true, queued: true })
    render(<PlatformAdminPage />)

    expect(await screen.findByText('运维协管·只读')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}overview`, {})
    for (const name of ['客户规模', '共享浏览器池', '每日全量备份', '参谋对话通道']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy()
    }
    for (const value of [
      '2 / 3 家启用',
      '0 / 4 槽位活跃',
      '备份正常',
      '主通道运行中',
      '已配备用线路'
    ]) {
      expect(screen.getByText(value)).toBeTruthy()
    }
    for (const name of ['停用客户', '启用客户', '同步权限视图']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('heading', { name: '调度与浏览器池配置' })).toBeNull()
    fireEvent.click(tenantRow('外部企业').getByRole('button', { name: '立即补采' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}triggerCollection`, { tenantId: otherId })
    expect(await screen.findByText('补采已排队。')).toBeTruthy()
  })

  it('本地只读标记与后台最高总管并存时仍隐藏写操作', async () => {
    mocks.user = { is_superadmin: true, ops_readonly: true }
    mocks.rpc.mockResolvedValue(makeOverview('superadmin'))
    render(<PlatformAdminPage />)
    expect(await screen.findByText('运维协管·只读')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '同步权限视图' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '调度与浏览器池配置' })).toBeNull()
  })

  it.each([{ tenant_id: ownId }, { tenant_slug: 'own-company' }, { tenantName: '本部企业' }])(
    '按任一登录企业标记防止停用自身：%j',
    async (identifier) => {
      mocks.user = { is_superadmin: true, ...identifier }
      mocks.rpc.mockResolvedValue(makeOverview('superadmin'))
      render(<PlatformAdminPage />)
      expect(await screen.findByText('最高总管')).toBeTruthy()
      const ownRow = tenantRow('本部企业')
      const disable = ownRow.getByRole('button', { name: '停用客户' }) as HTMLButtonElement
      expect(disable.disabled).toBe(true)
      expect(ownRow.getByText('当前登录企业不可停用')).toBeTruthy()
      fireEvent.click(disable)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(mocks.rpc).toHaveBeenCalledTimes(1)
    }
  )

  it('最高总管可确认停用、同步权限并更新调度配置', async () => {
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
    expect(tenantRow('待启用企业').getByRole('button', { name: '启用客户' })).toBeTruthy()
    const disable = tenantRow('外部企业').getByRole('button', { name: '停用客户' })
    fireEvent.click(disable)
    const dialog = screen.getByRole('dialog', { name: '确认停用客户' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.parentElement?.classList.contains('place-items-center')).toBe(true)
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.rpc).toHaveBeenCalledTimes(1)

    fireEvent.click(disable)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}setTenantStatus`, {
      tenantId: otherId,
      enabled: false
    })
    expect(await screen.findByText('客户已停用。')).toBeTruthy()
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, `${prefix}overview`, {})
    expect(tenantRow('外部企业').getByRole('button', { name: '启用客户' })).toBeTruthy()

    fireEvent.click(tenantRow('外部企业').getByRole('button', { name: '同步权限视图' }))
    expect(mocks.rpc).toHaveBeenCalledWith(`${prefix}syncTenantSeats`, { tenantId: otherId })
    expect(await screen.findByText('权限视图同步结束：成功 3 项，失败 0 项。')).toBeTruthy()

    expect(screen.getByRole('heading', { name: '调度与浏览器池配置' })).toBeTruthy()
    const ownTenant = screen.getByRole('checkbox', { name: '本部企业' }) as HTMLInputElement
    expect(ownTenant.checked).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: '外部企业' }))
    const maxActive = screen.getByRole('combobox', {
      name: '最大同时活跃槽位'
    }) as HTMLSelectElement
    expect(maxActive.value).toBe('4')
    fireEvent.change(maxActive, { target: { value: '6' } })
    fireEvent.click(screen.getByRole('checkbox', { name: '开启共享浏览器槽位池' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '允许异常自动重启托管浏览器' }))
    fireEvent.click(screen.getByRole('button', { name: '保存调度配置' }))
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
    expect(document.body.textContent).not.toMatch(forbiddenText)
    expect(document.body.textContent).not.toContain('other-company')

    fireEvent.click(tenantRow('客户 2').getByRole('button', { name: '停用客户' }))
    expect(screen.getByRole('dialog').textContent).not.toMatch(forbiddenText)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认停用' }))
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '未能停用客户，请稍后重试。'
    )
    expect(document.body.textContent).not.toMatch(forbiddenText)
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
    expect(screen.queryByRole('button', { name: '停用客户' })).toBeNull()
    fireEvent.click(refresh)
    expect(await screen.findByText('运维协管·只读')).toBeTruthy()
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(3))
  })
})
