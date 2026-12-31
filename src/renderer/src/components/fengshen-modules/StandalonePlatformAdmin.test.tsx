// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ManagedWebLogin from '../../web/pairing/ManagedWebLogin'
import { MANAGED_AUTH_NOTICE_STORAGE_KEY } from '../../web/runtime/client/web-runtime-session'
import StandalonePlatformAdminShell from './StandalonePlatformAdminShell'
import {
  changeStandalonePlatformAdminPassword,
  clearStoredStandalonePlatformAdmin,
  createStandalonePlatformAdminClient,
  probeStandalonePlatformAdminSession,
  readStoredStandalonePlatformAdmin,
  STANDALONE_PLATFORM_ADMIN_STORAGE_KEY as storageKey,
  subscribeStandalonePlatformAdmin,
  writeStoredStandalonePlatformAdmin,
  type StandalonePlatformAdminUser
} from './standalonePlatformAdminClient'

const mocks = vi.hoisted(() => ({
  clearEnvironment: vi.fn(),
  saveEnvironment: vi.fn(),
  clearSummary: vi.fn(),
  readSummary: vi.fn(),
  title: vi.fn(),
  connect: vi.fn(),
  call: vi.fn(),
  close: vi.fn(),
  rpc: vi.fn()
}))

vi.mock('../../web/pairing/web-runtime-environment', () => ({
  clearStoredWebRuntimeEnvironment: mocks.clearEnvironment,
  createStoredWebRuntimeEnvironment: () => ({ id: 'stored-environment' }),
  isMixedContentWebSocket: () => false,
  readStoredWebRuntimeEnvironment: () => null,
  saveStoredWebRuntimeEnvironment: mocks.saveEnvironment
}))
vi.mock('../../web/pairing/web-pairing', () => ({
  parseWebPairingInput: () => ({ scope: 'runtime', endpoint: 'wss://example.test' })
}))
vi.mock('../../../../shared/remote-runtime/pairing/paired-runtime-connection', () => ({
  pairedRuntimeConnectionFromOffer: () => ({})
}))
vi.mock('../../web/runtime/client/web-runtime-client', () => ({
  WebRuntimeClient: class {
    constructor(connection: unknown) {
      mocks.connect(connection)
    }
    call = mocks.call
    close = mocks.close
  }
}))
vi.mock('../../web/runtime/client/web-runtime-session', () => ({
  MANAGED_AUTH_NOTICE_STORAGE_KEY: 'orca.managedAuthNotice',
  consumeManagedAuthNotice: () => null
}))
vi.mock('../../web/pwa/managed-web-pwa', () => ({ syncManagedWebDocumentTitle: mocks.title }))
vi.mock('./types', () => ({
  clearStoredManagedUserSummary: mocks.clearSummary,
  readStoredManagedUserSummary: mocks.readSummary,
  writeStoredManagedUserSummary: vi.fn(),
  sanitizeUiErrorMessage: (message: string) => message
}))
vi.mock('./ManagedSidebarNav', () => ({ resolveUiPlatformAdminTier: () => 'ops_readonly' }))
vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: mocks.rpc,
  changeFengshenOwnPassword: mocks.rpc,
  logoutManagedWebSession: mocks.rpc
}))

const superadmin: StandalonePlatformAdminUser = {
  id: 7,
  username: 'guanli',
  displayName: '张总管',
  platformRole: 'superadmin',
  mustChangePassword: true
}
const readonly: StandalonePlatformAdminUser = {
  ...superadmin,
  displayName: '李协管',
  platformRole: 'ops_readonly',
  mustChangePassword: false
}
const loginPayload = (user: StandalonePlatformAdminUser) => ({
  ok: true,
  mode: 'platform_admin_standalone',
  user
})
const tenantId = '4e5a2195-024f-4d7d-bc13-183f67441234'
const at = '2026-09-24T00:00:00Z'
const quotaUsage = {
  monthlyQuota: 20_000,
  usedToday: 20,
  usedMonth: 18_000,
  requestsMonth: 5,
  remainingMonth: 2_000,
  usagePercent: 90,
  warningLevel: 'warning'
}
const quotaSummary = {
  quotaConfiguredTenantCount: 1,
  warningTenantCount: 1,
  exhaustedTenantCount: 0,
  totalUsedToday: 20,
  totalUsedMonth: 18_000,
  totalRequestsMonth: 5
}
const tenant = {
  tenant_id: tenantId,
  slug: 'example_shop',
  name: '示例商贸',
  enabled: true,
  bound_city_count: 2,
  in_guanlan_scheduler: true,
  collection_status: { overall_status: 'healthy', last_success_at: at },
  quotaUsage
}
const browserPool = { enabled: true, max_active: 4, active_count: 2 }
const backup = {
  status: 'healthy',
  created_at: at,
  databases_ok_count: 3,
  databases_failed_count: 0
}
const overview = (actorTier = 'superadmin') => ({
  ok: true,
  actor_tier: actorTier,
  tenants: [tenant, { ...tenant, tenant_id: 'other', name: '示例餐饮', enabled: false }],
  quotaSummary,
  scheduler: {
    tenant_ids: [tenantId],
    browser_pool_enabled: true,
    browser_pool_max_active: 4,
    allow_browser_refresh: true
  },
  browser_pool: browserPool,
  backup
})
const api = '/orca-auth/platform-admin'
const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status })
const fetchMock = () => vi.fn<typeof fetch>()
const forbidden = /\b(?:cookie|uuid|slug|orcad|orca|hmac|csrf)\b|配对链接|风神账号/i
const expired = '登录状态已失效，请重新登录。'
const passwordSuccess = '密码已修改，请使用新密码重新登录。'

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  window.localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function submitLogin() {
  fireEvent.change(screen.getByLabelText('企业账号'), { target: { value: superadmin.username } })
  fireEvent.change(screen.getByLabelText('登录密码'), { target: { value: 'initial-pass' } })
  fireEvent.click(screen.getByRole('button', { name: '登录并进入观澜参谋室' }))
}

function expectStored(user: StandalonePlatformAdminUser | null) {
  for (const storage of [window.sessionStorage, window.localStorage]) {
    expect(storage.getItem(storageKey)).toBe(user ? JSON.stringify(user) : null)
  }
}

function expectPost(request: ReturnType<typeof fetchMock>, path: string, body: object) {
  expect(request).toHaveBeenCalledWith(`${api}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

describe('托管网页登录分流', () => {
  it('独立登录清理客户环境和会话，写入双存储且不连接客户服务', async () => {
    const request = fetchMock().mockResolvedValueOnce(json(loginPayload(superadmin)))
    vi.stubGlobal('fetch', request)
    window.sessionStorage.setItem('orca.managedChatSessions', '{}')
    const onConnected = vi.fn()
    const onStandaloneAdminConnected = vi.fn()
    render(
      <ManagedWebLogin
        onConnected={onConnected}
        onStandaloneAdminConnected={onStandaloneAdminConnected}
      />
    )
    submitLogin()
    await waitFor(() => expect(onStandaloneAdminConnected).toHaveBeenCalledWith(superadmin))
    expect(mocks.clearEnvironment).toHaveBeenCalledOnce()
    expect(mocks.clearSummary).toHaveBeenCalledOnce()
    expect(window.sessionStorage.getItem('orca.managedChatSessions')).toBeNull()
    expectStored(superadmin)
    expect(mocks.title).toHaveBeenCalledWith('观澜平台总后台')
    expect((screen.getByLabelText('登录密码') as HTMLInputElement).value).toBe('')
    expect(onConnected).not.toHaveBeenCalled()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it('拒绝无效的管理身份，不保存会话', async () => {
    vi.stubGlobal(
      'fetch',
      fetchMock().mockResolvedValueOnce(
        json({
          ...loginPayload(superadmin),
          user: { ...superadmin, mustChangePassword: 'true' }
        })
      )
    )
    const onStandaloneAdminConnected = vi.fn()
    render(
      <ManagedWebLogin
        onConnected={vi.fn()}
        onStandaloneAdminConnected={onStandaloneAdminConnected}
      />
    )
    submitLogin()
    await screen.findByText('未能确认平台管理身份，请重新登录。')
    expect(onStandaloneAdminConnected).not.toHaveBeenCalled()
    expectStored(null)
  })

  it('客户登录仍连接原有服务，并清理管理会话', async () => {
    writeStoredStandalonePlatformAdmin(superadmin)
    vi.stubGlobal(
      'fetch',
      fetchMock().mockResolvedValueOnce(
        json({
          ok: true,
          pairingUrl: 'test-offer',
          tenantName: '示例商贸'
        })
      )
    )
    mocks.call.mockResolvedValueOnce({ ok: true, _meta: { runtimeId: 'runtime-test' } })
    const onConnected = vi.fn()
    const onStandaloneAdminConnected = vi.fn()
    render(
      <ManagedWebLogin
        onConnected={onConnected}
        onStandaloneAdminConnected={onStandaloneAdminConnected}
      />
    )
    submitLogin()
    await waitFor(() => expect(onConnected).toHaveBeenCalledOnce())
    expect(mocks.connect).toHaveBeenCalledOnce()
    expect(mocks.call).toHaveBeenCalledWith('status.get', undefined, { timeoutMs: 15_000 })
    expect(mocks.saveEnvironment).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeId: 'runtime-test' })
    )
    expect(mocks.close).toHaveBeenCalledOnce()
    expect(onStandaloneAdminConnected).not.toHaveBeenCalled()
    expectStored(null)
  })
})

describe('管理会话恢复', () => {
  it('从共享存储回填新标签页，并采用探测返回的实时身份', async () => {
    window.localStorage.setItem(storageKey, JSON.stringify(superadmin))
    expect(readStoredStandalonePlatformAdmin()).toEqual(superadmin)
    expectStored(superadmin)
    const request = fetchMock().mockResolvedValueOnce(json(loginPayload(readonly)))
    const result = await probeStandalonePlatformAdminSession(request)
    expect(request).toHaveBeenCalledWith(`${api}/me`, { method: 'GET', credentials: 'same-origin' })
    expect(result).toEqual({ status: 'active', user: readonly })
    if (result.status === 'active') {
      writeStoredStandalonePlatformAdmin(result.user)
    }
    expectStored(readonly)
  })

  it.each([401, 403])('探测遇到 %s 返回未登录，调用方可清除旧身份', async (status) => {
    writeStoredStandalonePlatformAdmin(superadmin)
    const result = await probeStandalonePlatformAdminSession(
      fetchMock().mockResolvedValueOnce(json({}, status))
    )
    expect(result).toEqual({ status: 'unauthorized' })
    if (result.status === 'unauthorized') {
      clearStoredStandalonePlatformAdmin()
    }
    expectStored(null)
  })

  it('暂时不可用不清除旧身份', async () => {
    writeStoredStandalonePlatformAdmin(superadmin)
    for (const request of [
      fetchMock().mockResolvedValueOnce(json({}, 503)),
      fetchMock().mockRejectedValueOnce(new Error('请求失败')),
      fetchMock().mockResolvedValueOnce(json({ ...loginPayload(readonly), mode: 'tenant' }))
    ]) {
      expect(await probeStandalonePlatformAdminSession(request)).toEqual({ status: 'unavailable' })
      expectStored(superadmin)
    }
  })

  it('同步同标签页写入与跨标签页切换，退出时丢弃过期的标签页副本', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeStandalonePlatformAdmin(listener)
    try {
      writeStoredStandalonePlatformAdmin(superadmin)
      expect(listener).toHaveBeenLastCalledWith(superadmin)
      const newValue = JSON.stringify(readonly)
      window.localStorage.setItem(storageKey, newValue)
      window.dispatchEvent(new StorageEvent('storage', { key: storageKey, newValue }))
      expect(listener).toHaveBeenLastCalledWith(readonly)
      expectStored(readonly)
      window.localStorage.removeItem(storageKey)
      window.dispatchEvent(new StorageEvent('storage', { key: storageKey, newValue: null }))
      expect(listener).toHaveBeenLastCalledWith(null)
      expectStored(null)
    } finally {
      unsubscribe()
    }
  })
})

describe('平台运维直连', () => {
  it('读取全部只读路由并规范化字段', async () => {
    const request = fetchMock()
      .mockResolvedValueOnce(json(overview()))
      .mockResolvedValueOnce(json({ ok: true, tenants: [tenant] }))
      .mockResolvedValueOnce(json({ ok: true, quotaSummary }))
      .mockResolvedValueOnce(json({ ok: true, browser_pool: browserPool }))
      .mockResolvedValueOnce(json({ ok: true, backup }))
    const client = createStandalonePlatformAdminClient({ fetchImpl: request })
    const normalizedPool = { enabled: true, maxActive: 4, activeCount: 2 }
    const normalizedBackup = {
      status: 'healthy',
      createdAt: at,
      databasesOkCount: 3,
      databasesFailedCount: 0
    }
    expect(await client.fetchOverview()).toMatchObject({
      actorTier: 'superadmin',
      tenants: [
        expect.objectContaining({
          tenantId,
          slug: tenant.slug,
          name: tenant.name,
          enabled: true,
          boundCityCount: 2,
          inGuanlanScheduler: true,
          collectionStatus: { overallStatus: 'healthy', lastSuccessAt: at },
          quotaUsage: expect.objectContaining(quotaUsage)
        }),
        expect.objectContaining({ tenantId: 'other', name: '示例餐饮', enabled: false })
      ],
      quotaSummary: expect.objectContaining(quotaSummary),
      scheduler: {
        tenantIds: [tenantId],
        browserPoolEnabled: true,
        browserPoolMaxActive: 4,
        allowBrowserRefresh: true
      },
      browserPool: normalizedPool,
      backup: normalizedBackup
    })
    expect(await client.fetchTenants()).toMatchObject([
      expect.objectContaining({
        tenantId,
        quotaUsage: expect.objectContaining(quotaUsage)
      })
    ])
    expect(await client.fetchQuota()).toMatchObject(quotaSummary)
    expect(await client.fetchBrowserPool()).toEqual(normalizedPool)
    expect(await client.fetchBackup()).toEqual(normalizedBackup)
    expect(request.mock.calls).toEqual(
      ['/overview', '/tenants', '/quota', '/browser-pool', '/backup'].map((path) => [
        `${api}${path}`,
        { method: 'GET', credentials: 'same-origin' }
      ])
    )
  })

  it('按云端格式发送全部写入请求并规范化返回字段', async () => {
    const request = fetchMock()
      .mockResolvedValueOnce(
        json({
          ok: true,
          tenant_id: tenantId,
          company_name: '示例商贸',
          slug: 'example_shop',
          boss_username: 'laoban',
          boss_name: '王经理',
          temp_password: 'initial-pass',
          monthly_quota: 20_000,
          browser_ready: true,
          scheduler_added: false
        })
      )
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ ok: true, queued: true }))
      .mockResolvedValueOnce(json({ ok: true, synced_count: 3, failed_count: 1 }))
    const client = createStandalonePlatformAdminClient({ fetchImpl: request })
    expect(
      await client.onboardTenant({
        companyName: '示例商贸',
        slug: 'example_shop',
        bossUsername: 'laoban',
        bossName: '王经理',
        monthlyQuota: 20_000,
        agencyId: '3'
      })
    ).toMatchObject({
      ok: true,
      tenantId,
      companyName: '示例商贸',
      slug: 'example_shop',
      bossUsername: 'laoban',
      bossName: '王经理',
      tempPassword: 'initial-pass',
      monthlyQuota: 20_000,
      browserReady: true,
      schedulerAdded: false
    })
    const config = {
      ORCA_SCHEDULER_TENANT_IDS: [tenantId],
      ORCA_BROWSER_POOL_ENABLED: true,
      ORCA_BROWSER_POOL_MAX_ACTIVE: 4,
      ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH: false
    }
    await client.updateSchedulerConfig({ config })
    await client.setTenantStatus({ tenantId, enabled: false })
    await client.setTenantQuota({ tenantId, monthlyQuota: null })
    expect(await client.triggerCollection({ tenantId: 'test/id' })).toEqual({ queued: true })
    expect(await client.syncTenantSeats({ tenantId })).toEqual({ syncedCount: 3, failedCount: 1 })
    expectPost(request, '/tenants/onboard', {
      company_name: '示例商贸',
      slug: 'example_shop',
      boss_username: 'laoban',
      boss_name: '王经理',
      monthly_quota: 20_000,
      agency_id: '3'
    })
    expectPost(request, '/scheduler-config', { config })
    expectPost(request, `/tenants/${tenantId}/status`, { enabled: false })
    expectPost(request, `/tenants/${tenantId}/quota`, { monthly_token_quota: null })
    expectPost(request, '/tenants/test%2Fid/trigger-collection', { task_key: 'all' })
    expectPost(request, `/tenants/${tenantId}/sync-seats`, {})
    expect(request).toHaveBeenCalledTimes(6)
  })

  it('开户可省略短码或传大写短码，并返回后端分配的短码', async () => {
    const base = {
      companyName: '示例商贸',
      bossUsername: '13142841002',
      bossName: '',
      monthlyQuota: null,
      agencyId: null
    }
    const opened = {
      ok: true,
      tenant_id: tenantId,
      company_name: '示例商贸',
      boss_username: '13142841002',
      temp_password: 'initial-pass',
      monthly_quota: null,
      browser_ready: true,
      scheduler_added: true
    }
    const request = fetchMock()
      .mockResolvedValueOnce(json({ ...opened, slug: 'c_ab12cd34' }))
      .mockResolvedValueOnce(json({ ...opened, tenant_slug: 'my_shop_01' }))
    const client = createStandalonePlatformAdminClient({ fetchImpl: request })
    const omitted = await client.onboardTenant({ ...base })
    expect(omitted.slug).toBe('c_ab12cd34')
    expectPost(request, '/tenants/onboard', {
      company_name: '示例商贸',
      slug: '',
      boss_username: '13142841002',
      boss_name: '',
      monthly_quota: null,
      agency_id: null
    })
    const upper = await client.onboardTenant({ ...base, slug: '  My_Shop_01  ' })
    expect(upper.slug).toBe('my_shop_01')
    expect(JSON.parse(String(request.mock.calls[1][1]?.body)).slug).toBe('my_shop_01')
  })

  it.each([
    [403, 'platform_admin_superadmin_required', '只有平台总管可以执行此操作。'],
    [403, 'csrf_origin_mismatch', '请求来源校验未通过，请刷新页面后重试。'],
    [403, 'other', '当前账号无权执行此操作。'],
    [409, 'company_name_exists', '客户名称已存在，请换一个。'],
    [409, 'slug_exists', '专属短码已被使用，请换一个。'],
    [409, 'boss_username_exists', '登录账号已被使用，请换一个。'],
    [
      400,
      'invalid_monthly_token_quota',
      '月度观澜算力须为正数，或设为不限量。'
    ],
    [409, 'cannot_disable_own_tenant', '该客户不可停用。'],
    [404, 'tenant_not_found', '未找到所请求的记录，请刷新后重试。'],
    [429, 'rate_limited', '操作过于频繁，请稍后再试。'],
    [503, 'backend_error', '操作未完成，请稍后重试。']
  ] as const)('将 %s 的业务错误映射为中文提示', async (status, code, message) => {
    const fetchImpl = fetchMock().mockResolvedValueOnce(
      json({ ok: false, code, error: 'Token UUID' }, status)
    )
    const client = createStandalonePlatformAdminClient({ fetchImpl })
    await expect(client.setTenantStatus({ tenantId, enabled: false })).rejects.toThrow(message)
    expect(message).not.toMatch(forbidden)
  })

  it.each([
    ['password_unchanged', '新密码不能与当前密码相同。'],
    ['invalid_new_password', '新密码长度须为 6～128 位，且不能包含换行或控制字符。']
  ] as const)('将改密错误 %s 映射为精确中文提示', async (code, message) => {
    const fetchImpl = fetchMock().mockResolvedValueOnce(json({ ok: false, code }, 400))
    await expect(
      changeStandalonePlatformAdminPassword(
        {
          currentPassword: 'initial-pass',
          newPassword: 'another-pass'
        },
        { fetchImpl }
      )
    ).rejects.toThrow(new Error(message))
  })

  it('改密错误仅使用本地提示，未登录时也通知调用方', async () => {
    writeStoredStandalonePlatformAdmin(superadmin)
    const input = { currentPassword: 'initial-pass', newPassword: 'another-pass' }
    const fetchImpl = fetchMock()
      .mockResolvedValueOnce(
        json({ ok: false, code: 'invalid_current_password', error: input.currentPassword }, 400)
      )
      .mockResolvedValueOnce(json({}, 401))
    const onUnauthorized = vi.fn()
    await expect(
      changeStandalonePlatformAdminPassword(input, { fetchImpl, onUnauthorized })
    ).rejects.toThrow(/^当前密码不正确，请重新输入。$/)
    expect(onUnauthorized).not.toHaveBeenCalled()
    expectStored(superadmin)
    await expect(
      changeStandalonePlatformAdminPassword(input, { fetchImpl, onUnauthorized })
    ).rejects.toThrow(expired)
    expectStored(null)
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })

  it('直连遇到 401 先清除会话再通知调用方', async () => {
    writeStoredStandalonePlatformAdmin(superadmin)
    const fetchImpl = fetchMock().mockResolvedValueOnce(json({}, 401))
    const onUnauthorized = vi.fn(() => expectStored(null))
    await expect(
      createStandalonePlatformAdminClient({ fetchImpl, onUnauthorized }).fetchOverview()
    ).rejects.toThrow(expired)
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })
})

describe('独立平台总后台', () => {
  const writeButtons = ['新增客户', '补采', '老板', '算力', '保存设置', '保存套餐配置']

  it('平台总管可执行所有写操作，并看见初始密码提示', async () => {
    vi.stubGlobal('fetch', fetchMock().mockResolvedValueOnce(json(overview())))
    const { container } = render(
      <StandalonePlatformAdminShell user={superadmin} onLoggedOut={vi.fn()} />
    )
    await screen.findByRole('table', { name: '客户列表' })
    expect(screen.getByRole('heading', { name: '观澜平台总后台' })).toBeTruthy()
    expect(screen.getByText('平台总管')).toBeTruthy()
    expect(screen.getByText('张总管')).toBeTruthy()
    expect(screen.getByText('当前使用的是初始密码，建议尽快点击右上角修改密码。')).toBeTruthy()
    for (const name of writeButtons) {
      expect(screen.getAllByRole('button', { name }).length).toBeGreaterThan(0)
    }
    fireEvent.click(screen.getByRole('button', { name: '更多操作 · 示例商贸' }))
    expect((screen.getByRole('menuitem', { name: '停用客户' }) as HTMLButtonElement).disabled).toBe(
      false
    )
    expect(screen.getByRole('menuitem', { name: '同步权限视图' })).toBeTruthy()
    expect(container.textContent).not.toMatch(forbidden)
    expect(mocks.readSummary).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('开户弹窗走直连，交付界面以中文入口替代技术地址', async () => {
    const request = fetchMock()
      .mockResolvedValueOnce(json(overview()))
      .mockResolvedValueOnce(
        json({
          ok: true,
          tenant_id: tenantId,
          company_name: '示例科技',
          boss_username: 'laoban',
          boss_name: '王经理',
          temp_password: 'initial-pass',
          monthly_quota: null,
          browser_ready: true,
          scheduler_added: true
        })
      )
      .mockResolvedValueOnce(json(overview()))
    vi.stubGlobal('fetch', request)
    render(<StandalonePlatformAdminShell user={superadmin} onLoggedOut={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: '新增客户' }))
    fireEvent.change(screen.getByRole('textbox', { name: '客户名称' }), {
      target: { value: '示例科技' }
    })
    fireEvent.click(screen.getByRole('button', { name: '高级设置（可选）' }))
    fireEvent.change(screen.getByRole('textbox', { name: '专属短码（选填）' }), {
      target: { value: 'example_tech' }
    })
    fireEvent.change(screen.getByRole('textbox', { name: '老板登录账号' }), {
      target: { value: 'laoban' }
    })
    fireEvent.change(screen.getByRole('textbox', { name: '老板姓名（选填）' }), {
      target: { value: '王经理' }
    })
    fireEvent.click(screen.getByRole('button', { name: '开通客户空间' }))
    const dialog = await screen.findByRole('dialog', { name: '客户空间已开通' })
    expect(dialog.textContent).not.toMatch(forbidden)
    expect(screen.getByRole('link', { name: '打开登录页' })).toBeTruthy()
    expectPost(request, '/tenants/onboard', {
      company_name: '示例科技',
      slug: 'example_tech',
      boss_username: 'laoban',
      boss_name: '王经理',
      monthly_quota: null,
      monthly_quota_points: null,
      plan_tier: null,
      agency_id: null
    })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('运维协管只查看列表，隐藏全部业务写操作', async () => {
    vi.stubGlobal('fetch', fetchMock().mockResolvedValueOnce(json(overview('ops_readonly'))))
    const { container } = render(
      <StandalonePlatformAdminShell user={readonly} onLoggedOut={vi.fn()} />
    )
    await screen.findByRole('table', { name: '客户列表' })
    expect(screen.getByText('运维协管')).toBeTruthy()
    expect(screen.getByText('李协管')).toBeTruthy()
    expect(screen.getAllByText('仅查看')).toHaveLength(2)
    for (const name of writeButtons) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('button', { name: /更多操作/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: '采集与运行策略' })).toBeNull()
    expect(container.textContent).not.toMatch(forbidden)
  })

  it('使用独立改密接口，清理双存储后提示重新登录', async () => {
    writeStoredStandalonePlatformAdmin(superadmin)
    const request = fetchMock()
      .mockResolvedValueOnce(json(overview()))
      .mockResolvedValueOnce(json({ ok: true }))
    vi.stubGlobal('fetch', request)
    const onLoggedOut = vi.fn()
    render(<StandalonePlatformAdminShell user={superadmin} onLoggedOut={onLoggedOut} />)
    await screen.findByRole('table', { name: '客户列表' })
    fireEvent.click(screen.getByRole('button', { name: '修改密码' }))
    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'initial-pass' } })
    fireEvent.change(screen.getByLabelText('新密码', { exact: true }), {
      target: { value: 'another-pass' }
    })
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'another-pass' } })
    fireEvent.click(screen.getByRole('button', { name: '确认修改' }))
    fireEvent.click(await screen.findByRole('button', { name: '前往重新登录' }))
    expectPost(request, '/change-password', {
      currentPassword: 'initial-pass',
      newPassword: 'another-pass'
    })
    expectStored(null)
    expect(onLoggedOut).toHaveBeenCalledWith(passwordSuccess)
    expect(window.sessionStorage.getItem(MANAGED_AUTH_NOTICE_STORAGE_KEY)).toBe(passwordSuccess)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it.each([200, 503])('退出接口返回 %s 时均清除会话并返回登录页', async (status) => {
    writeStoredStandalonePlatformAdmin(superadmin)
    const request = fetchMock()
      .mockResolvedValueOnce(json(overview()))
      .mockResolvedValueOnce(json({}, status))
    vi.stubGlobal('fetch', request)
    const onLoggedOut = vi.fn()
    render(<StandalonePlatformAdminShell user={superadmin} onLoggedOut={onLoggedOut} />)
    await screen.findByRole('table', { name: '客户列表' })
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
    await waitFor(() => expect(onLoggedOut).toHaveBeenCalledOnce())
    expectPost(request, '/logout', {})
    expectStored(null)
  })

  it('会话过期时返回登录页并提示', async () => {
    writeStoredStandalonePlatformAdmin(superadmin)
    vi.stubGlobal('fetch', fetchMock().mockResolvedValueOnce(json({}, 401)))
    const onLoggedOut = vi.fn()
    render(<StandalonePlatformAdminShell user={superadmin} onLoggedOut={onLoggedOut} />)
    await waitFor(() => expect(onLoggedOut).toHaveBeenCalledWith(expired))
    expectStored(null)
    expect(window.sessionStorage.getItem(MANAGED_AUTH_NOTICE_STORAGE_KEY)).toBe(expired)
  })
})
