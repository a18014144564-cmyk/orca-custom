import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript-api'
import type { Node } from 'typescript-api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FengshenMultiUserController } from './hooks'
import { lookupManagedRpcPolicy } from './rpc-policy-whitelist'
import {
  changeOwnPasswordLoopback,
  createTeamMemberLoopback,
  fetchTeamMembersOverviewLoopback,
  resetTeamMemberPasswordLoopback,
  setTeamMemberStatusLoopback,
  updateTeamMemberLoopback
} from './team-members-bridge'
import { normalizeIncomingUserContext, readMultiUserRuntimeConfig, type PersistedDeviceBinding } from './types'

const authGateUrl = 'http://127.0.0.1:16791'
const owner = normalizeIncomingUserContext({ tenantId: 'fixture', tenantSlug: 'fixture-team', userId: 1, username: 'fixture_owner', role: 'owner' })!
const manager = normalizeIncomingUserContext({ ...owner, userId: 2, role: 'operator', roleCodes: ['caopan'], isBoss: false, canManageAccounts: undefined, can_manage_accounts: true })!
const deniedUsers = [
  ...['op', 'hr', 'finance', 'station'].map((code) => ({ ...manager, roleCodes: [code], canManageAccounts: false })),
  { ...manager, role: 'ops_readonly', canManageAccounts: true },
  { ...owner, roleCodes: ['OPS_READONLY'], canManageAccounts: true }
]
const input = { displayName: '示例员工', username: 'fixture_member', roleCodes: ['station'], stationScopeMode: 'stations', stations: [] }
const overview = { ok: true, members: [], roles: [], activeSourceAccounts: [], stationTree: [] }
const methods = ['overview', 'create', 'update', 'setStatus', 'resetPassword'] as const
const forwarders = [
  fetchTeamMembersOverviewLoopback,
  createTeamMemberLoopback,
  updateTeamMemberLoopback,
  setTeamMemberStatusLoopback,
  resetTeamMemberPasswordLoopback
] as const
const tempPaths: string[] = []

function controller(teamMembersFetch: typeof fetch) {
  const tenantRoot = mkdtempSync(join(tmpdir(), 'team-members-'))
  tempPaths.push(tenantRoot)
  const options = {
    ...readMultiUserRuntimeConfig({}), enabled: true, tenantRoot, authGateUrl,
    internalHmacSecret: randomUUID()
  }
  const instance = new FengshenMultiUserController(options, { teamMembersFetch, statusFetcher: null })
  const ensureActive = vi.spyOn(instance.revalidator, 'ensureActive').mockImplementation(async () =>
    ({ active: true }) as Awaited<ReturnType<typeof instance.revalidator.ensureActive>>
  )
  return { instance, ensureActive }
}

function binding(userContext: typeof owner): PersistedDeviceBinding {
  return { deviceId: 'fixture-device', userContext, boundAt: 1, lastSeenAt: 1 }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const path of tempPaths.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('team members bridge', () => {
  it('denies employees and read-only operators before either upstream call', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const { instance, ensureActive } = controller(fetchImpl)
    for (const actor of deniedUsers) {
      const options = { actor, authGateUrl, hmacSecret: randomUUID(), fetchImpl, input, targetUserId: 3, isActive: false }
      vi.spyOn(instance, 'resolveBinding').mockReturnValue(binding(actor))
      for (const forward of forwarders) {
        await expect(forward(options)).rejects.toMatchObject({ code: 'forbidden', status: 403 })
      }
      for (const name of methods) {
        const method = `fengshen.teamMembers.${name}`
        const request = { id: name, method, params: { ...input, targetUserId: 3, isActive: false } }
        await expect(instance.guardRpcRequestAsync({ ...request, deviceId: 'fixture-device' })).resolves.toMatchObject({ ok: false, code: 'forbidden' })
        await expect(instance.handleBuiltinRpc(request, binding(actor))).resolves.toMatchObject({ handled: true, ok: false, code: 'forbidden' })
      }
    }
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(ensureActive).not.toHaveBeenCalled()
    expect(normalizeIncomingUserContext({ ...owner, roleCodes: ['ops_readonly'], canManageAccounts: true })?.canManageAccounts).toBe(false)
  })

  it.each([owner, manager])('detects allowed seats and routes the five whitelisted methods', async (actor) => {
    const tempPassword = randomUUID()
    const projectedMember = {
      userId: 3, username: input.username, displayName: input.displayName, roleCodes: ['station'],
      roleLabels: ['站长'], isBoss: false, isActive: true, stationScopeMode: 'stations',
      stations: [{ stationId: '12', sourceAccount: '11', stationName: '示例站点' }],
      lastLoginAt: null, mustChangePassword: true
    }
    const role = { code: 'boss', label: '老板', assignableByActor: true }
    const stationTree = [{ deliveryLine: '示例配送线', cities: [{ city: '示例城市', stations: projectedMember.stations }] }]
    const projectedOverview = { ...overview, members: [projectedMember], roles: [role], stationTree }
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (url) =>
      String(url).includes('/overview?')
        ? json({ ...projectedOverview,
          members: [{ ...projectedMember, passwordHash: tempPassword, stations: [{ ...projectedMember.stations[0], extra: tempPassword }] }],
          roles: [{ code: 'boss', name: '老板', assignableByActor: true, extra: tempPassword }], tempPassword })
        : json({ ok: true, userId: 3, accessSyncPending: true, tempPassword, extra: tempPassword })
    )
    const { instance, ensureActive } = controller(fetchImpl)
    vi.spyOn(instance, 'resolveBinding').mockReturnValue(binding(actor))
    const mutation = { ok: true, userId: 3, accessSyncPending: true }
    const results = [projectedOverview, { ...mutation, tempPassword }, mutation, mutation, { ...mutation, tempPassword }]
    const paths = ['overview', 'create', '3/update', '3/status', '3/reset-password']
    for (const [index, name] of methods.entries()) {
      const method = `fengshen.teamMembers.${name}`
      const params = { ...input, targetUserId: 3, isActive: false, tenant_id: 'other', tenant_slug: 'other', user_id: 99 }
      expect(lookupManagedRpcPolicy(method)).toEqual({ kind: 'fengshen_custom' })
      expect(instance.guardRpcRequest({ deviceId: 'fixture-device', method, params }).ok).toBe(true)
      await expect(instance.handleBuiltinRpc({ id: name, method, params }, binding(actor))).resolves.toEqual({ handled: true, ok: true, result: results[index] })
      const [url, init] = fetchImpl.mock.calls[index]
      const parsed = new URL(String(url))
      expect(parsed.pathname).toBe(`/internal/team-members/${paths[index]}`)
      expect(init?.redirect).toBe('error')
      const headers = new Headers(init?.headers)
      headers.delete('content-type')
      expect(Array.from(headers.keys()).length).toBeGreaterThan(0)
      if (index === 0) {
        expect(init?.method).toBe('GET')
        expect(init?.body).toBeUndefined()
        expect(Object.fromEntries(parsed.searchParams)).toEqual({ tenant_id: actor.tenantId, tenant_slug: actor.tenantSlug, user_id: String(actor.userId) })
      } else {
        expect(init?.method).toBe('POST')
        const fields = index === 1 ? input : index === 2 ? {
          displayName: input.displayName, roleCodes: input.roleCodes, stationScopeMode: input.stationScopeMode, stations: []
        } : index === 3 ? { isActive: false } : {}
        expect(JSON.parse(String(init?.body))).toEqual({ ...fields, tenant_id: actor.tenantId, tenant_slug: actor.tenantSlug, user_id: actor.userId })
      }
    }
    expect(ensureActive).toHaveBeenCalledTimes(5)
    expect(fetchImpl).toHaveBeenCalledTimes(5)
  })

  it('requires a successful live employment check, and masks unexpected exceptions', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const { instance, ensureActive } = controller(fetchImpl)
    const request = { id: 'overview', method: 'fengshen.teamMembers.overview' }
    ensureActive.mockImplementationOnce(async () => ({ active: false, reason: 'user_deactivated' }) as Awaited<ReturnType<typeof instance.revalidator.ensureActive>>)
    await expect(instance.handleBuiltinRpc(request, binding(owner))).resolves.toMatchObject({ ok: false, code: 'unauthorized' })
    ensureActive.mockRejectedValueOnce(new Error(randomUUID()))
    await expect(instance.handleBuiltinRpc(request, binding(owner))).resolves.toEqual({ handled: true, ok: false, code: 'team_members_unavailable', message: '团队账号服务暂不可用，请稍后重试。' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each(['', '站'.repeat(120)])('forwards a valid station name (%s)', async (stationName) => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValue(json({ ok: true, userId: 3, tempPassword: randomUUID() }))
    const stations = [{ sourceAccount: '11', stationId: '2', stationName }]
    await createTeamMemberLoopback({
      actor: owner, authGateUrl, hmacSecret: randomUUID(), fetchImpl, input: { ...input, stations }
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)).stations).toEqual(stations)
  })

  it('validates mutations locally without contacting the loopback service', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const options = { actor: owner, authGateUrl, hmacSecret: randomUUID(), fetchImpl }
    for (const [patch, code] of [
      [{ displayName: '示例;员工' }, 'invalid_display_name'],
      [{ username: '12fixture' }, 'invalid_username'],
      [{ roleCodes: [] }, 'invalid_role_codes'],
      [{ stationScopeMode: 'other' }, 'invalid_station_scope_mode'],
      [{ stations: [{ sourceAccount: '11', stationId: '-1' }] }, 'invalid_stations'],
      [{ stations: [{ sourceAccount: '11', stationId: '2', stationName: '示例\n站点' }] }, 'invalid_station_name'],
      [{ stations: [{ sourceAccount: '11', stationId: '2', stationName: '站'.repeat(121) }] }, 'invalid_station_name'],
      [{ stations: [{ sourceAccount: '11', stationId: '2', stationName: 123 }] }, 'invalid_station_name']
    ] as const) {
      await expect(createTeamMemberLoopback({ ...options, input: { ...input, ...patch } })).rejects.toMatchObject({ code, status: 400 })
    }
    await expect(setTeamMemberStatusLoopback({ ...options, targetUserId: 3, isActive: 'false' })).rejects.toMatchObject({ code: 'invalid_is_active', status: 400 })
    await expect(updateTeamMemberLoopback({ ...options, targetUserId: 3, input: { roleCodes: [] } })).rejects.toMatchObject({ code: 'invalid_role_codes', status: 400 })
    await expect(resetTeamMemberPasswordLoopback({ ...options, targetUserId: '3' })).rejects.toMatchObject({ code: 'invalid_target_user_id', status: 400 })
    await expect(fetchTeamMembersOverviewLoopback({ ...options, authGateUrl: `${authGateUrl}/other` })).rejects.toMatchObject({ status: 503 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    [400, 'invalid_display_name', 'invalid_display_name', '员工姓名格式不正确，请输入 1～30 个合规字符。'],
    [400, 'unknown_role', 'unknown_role', '请至少选择一个有效的岗位角色。'],
    [403, 'team_request_denied', 'team_request_denied', '当前账号无权操作该员工。'],
    [409, 'duplicate_username', 'duplicate_username', '该登录账号已被使用，请换一个账号名。'],
    [409, 'member_state_changed', 'member_state_changed', '成员信息刚刚被其他人更新，请刷新列表后重试。'],
    [400, null, 'invalid_params', '填写的信息有误，请检查后重试。'],
    [403, null, 'forbidden', '当前账号无权操作该员工。'],
    [409, null, 'conflict', '员工信息已有变动，请刷新列表后重试。'],
    [500, null, 'team_members_unavailable', '团队账号服务暂不可用，请稍后重试。'],
    [503, null, 'team_members_unavailable', '团队账号服务暂不可用，请稍后重试。']
  ] as const)('maps error %s / %s without exposing upstream data', async (status, upstreamCode, code, message) => {
    const tempPassword = randomUUID()
    const hmacSecret = randomUUID()
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
      .map((spy) => spy.mockImplementation(() => {}))
    const error = await resetTeamMemberPasswordLoopback({ actor: owner, authGateUrl, hmacSecret, targetUserId: 3,
      fetchImpl: async () => json({ ok: false, code: upstreamCode ?? tempPassword, tempPassword, message: hmacSecret }, status)
    }).catch((failure: unknown) => failure)
    expect(error).toMatchObject({ code, status, message })
    expect(error instanceof Error ? error.stack : '').not.toContain(tempPassword)
    expect(error instanceof Error ? error.stack : '').not.toContain(hmacSecret)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it('projects only the authenticated summary without a live call', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const { instance, ensureActive } = controller(fetchImpl)
    const userContext = {
      ...normalizeIncomingUserContext({ ...owner, mustChangePassword: undefined, must_change_password: true })!,
      displayName: '示例员工',
      isSuperAdmin: true,
      scopePredicates: { private: true },
      token: randomUUID(),
      hmacSecret: randomUUID()
    }
    expect(lookupManagedRpcPolicy('fengshen.auth.me')).toEqual({ kind: 'fengshen_custom' })
    await expect(instance.handleBuiltinRpc({ id: 'me', method: 'fengshen.auth.me' }, {
      ...binding(userContext), seatDatabaseUrl: randomUUID()
    })).resolves.toEqual({
      handled: true, ok: true, result: {
        user_id: owner.userId, username: owner.username, displayName: '示例员工',
        role: owner.role, role_codes: owner.roleCodes, is_boss: true,
        can_manage_accounts: true, is_superadmin: true, ops_readonly: false,
        mustChangePassword: true, scope_mode: owner.scopeMode
      }
    })
    expect(ensureActive).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([owner, deniedUsers[3]])('allows an active employee to change only their own password', async (actor) => {
    const currentPassword = ` ${randomUUID()} `
    const newPassword = randomUUID()
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({
      ok: true, accessSyncPending: true, currentPassword, newPassword, token: randomUUID()
    }))
    const { instance, ensureActive } = controller(fetchImpl)
    const method = 'fengshen.account.changePassword'
    expect(lookupManagedRpcPolicy(method)).toEqual({ kind: 'fengshen_custom' })
    await expect(instance.handleBuiltinRpc({ id: 'change', method, params: {
      currentPassword, newPassword, targetUserId: actor.userId, user_id: 999, tenant_slug: 'other'
    } }, binding(actor))).resolves.toEqual({
      handled: true, ok: true, result: { ok: true, reloginRequired: true, accessSyncPending: true }
    })
    expect(ensureActive).toHaveBeenCalledOnce()
    expect(fetchImpl).toHaveBeenCalledOnce()
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe(`${authGateUrl}/internal/account/change-password`)
    expect(init?.method).toBe('POST')
    const headers = new Headers(init?.headers)
    headers.delete('content-type')
    expect(Array.from(headers.keys()).length).toBeGreaterThan(0)
    expect(JSON.parse(String(init?.body))).toEqual({
      currentPassword, newPassword, tenant_id: actor.tenantId, tenant_slug: actor.tenantSlug, user_id: actor.userId
    })
  })

  it('rejects forged targets and invalid passwords before contacting either upstream service', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const { instance, ensureActive } = controller(fetchImpl)
    const actor = deniedUsers[3]
    const passwords = { currentPassword: randomUUID(), newPassword: randomUUID() }
    const options = { actor, authGateUrl, hmacSecret: randomUUID(), fetchImpl, ...passwords }
    vi.spyOn(instance, 'resolveBinding').mockReturnValue(binding(actor))
    for (const [patch, code, status] of [
      [{ targetUserId: 999 }, 'forbidden', 403],
      [{ targetUserId: actor.userId, target_user_id: 999 }, 'forbidden', 403],
      [{ currentPassword: '' }, 'invalid_current_password', 400],
      [{ newPassword: passwords.newPassword.slice(0, 5) }, 'invalid_new_password', 400],
      [{ newPassword: passwords.newPassword.repeat(4) }, 'invalid_new_password', 400],
      [{ newPassword: `${passwords.newPassword}\n` }, 'invalid_new_password', 400],
      [{ newPassword: `${passwords.newPassword}\u0085` }, 'invalid_new_password', 400],
      [{ newPassword: `${passwords.newPassword}\u2029` }, 'invalid_new_password', 400],
      [{ newPassword: passwords.currentPassword }, 'password_unchanged', 400]
    ] as const) {
      const request = { id: 'change', method: 'fengshen.account.changePassword', params: { ...passwords, ...patch } }
      const failure = { ok: false, code, ...(status === 403 ? { message: '仅允许修改本人密码。' } : {}) }
      await expect(instance.guardRpcRequestAsync({ ...request, deviceId: 'fixture-device' })).resolves.toMatchObject(failure)
      await expect(instance.handleBuiltinRpc(request, binding(actor))).resolves.toMatchObject({ handled: true, ...failure })
      if (status === 400) {
        await expect(changeOwnPasswordLoopback({ ...options, ...patch })).rejects.toMatchObject({ code, status })
      }
    }
    expect(ensureActive).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('requires active employment and masks a transport exception', async () => {
    const passwords = { currentPassword: randomUUID(), newPassword: randomUUID() }
    const hmacSecret = randomUUID()
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error(`${passwords.currentPassword} ${passwords.newPassword} ${hmacSecret}`))
    const { instance, ensureActive } = controller(fetchImpl)
    ensureActive.mockResolvedValueOnce({ active: false, reason: 'user_deactivated' } as Awaited<ReturnType<typeof ensureActive>>)
    const request = { id: 'change', method: 'fengshen.account.changePassword', params: passwords }
    await expect(instance.handleBuiltinRpc(request, binding(owner))).resolves.toMatchObject({ ok: false, code: 'unauthorized' })
    expect(fetchImpl).not.toHaveBeenCalled()
    ensureActive.mockRejectedValueOnce(new Error(passwords.currentPassword))
    await expect(instance.handleBuiltinRpc(request, binding(owner))).resolves.toEqual({
      handled: true, ok: false, code: 'account_unavailable', message: '修改密码失败，请稍后重试。'
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    const error = await changeOwnPasswordLoopback({ actor: owner, authGateUrl, hmacSecret, fetchImpl, ...passwords })
      .catch((failure: unknown) => failure)
    expect(error).toMatchObject({ status: 503, code: 'account_unavailable', message: '修改密码失败，请稍后重试。' })
    for (const secret of [passwords.currentPassword, passwords.newPassword, hmacSecret]) {
      expect(error instanceof Error ? error.stack : '').not.toContain(secret)
    }
  })

  it.each([
    [400, 'invalid_current_password', 'invalid_current_password', '当前密码不正确，请重新输入。'],
    [400, 'invalid_new_password', 'invalid_new_password', '新密码长度须为 6～128 位，且不能包含换行或控制字符。'],
    [400, 'password_unchanged', 'password_unchanged', '新密码不能与当前密码相同。'],
    [403, 'actor_inactive_or_unauthorized', 'actor_inactive_or_unauthorized', '当前账号已停用或无权操作，请联系管理员。'],
    [409, 'password_state_changed', 'password_state_changed', '密码状态刚刚发生变更，请重新登录后再试。'],
    [400, null, 'invalid_params', '填写的密码有误，请检查后重试。'],
    [403, null, 'forbidden', '当前账号已停用或无权操作，请联系管理员。'],
    [409, null, 'conflict', '密码状态刚刚发生变更，请重新登录后再试。'],
    [500, null, 'account_unavailable', '修改密码失败，请稍后重试。'],
    [503, null, 'account_unavailable', '修改密码失败，请稍后重试。']
  ] as const)('maps password failure %s / %s without leaking request secrets', async (status, upstreamCode, code, message) => {
    const currentPassword = randomUUID()
    const newPassword = randomUUID()
    const hmacSecret = randomUUID()
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
      .map((spy) => spy.mockImplementation(() => {}))
    const error = await changeOwnPasswordLoopback({
      actor: owner, authGateUrl, hmacSecret, currentPassword, newPassword,
      fetchImpl: async () => json({ ok: false, code: upstreamCode ?? currentPassword, message: `${newPassword} ${hmacSecret}` }, status)
    }).catch((failure: unknown) => failure)
    expect(error).toMatchObject({ code, status, message })
    for (const secret of [currentPassword, newPassword, hmacSecret]) {
      expect(error instanceof Error ? error.stack : '').not.toContain(secret)
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it('uses only ASCII in regular expression literals', () => {
    const content = readFileSync(new URL('./team-members-bridge.ts', import.meta.url), 'utf8')
    const source = ts.createSourceFile('team-members-bridge.ts', content, ts.ScriptTarget.Latest, true)
    let checked = 0
    const visit = (node: Node): void => {
      if (ts.isRegularExpressionLiteral(node)) {
        expect([...node.getText(source)].every((char) => char.charCodeAt(0) <= 127)).toBe(true)
        checked += 1
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    expect(checked).toBeGreaterThan(0)
  })
})
