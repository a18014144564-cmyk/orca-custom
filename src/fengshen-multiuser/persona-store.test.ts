import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WORKSPACE_AGENTS_MD_PATH,
  buildBwrapSpawnSpec,
  resolveTenantAgentsMdPath
} from './bwrap-sandbox'
import { performCollectionActionLoopback } from './collection-bridge'
import { FengshenMultiUserController } from './hooks'
import {
  PersonaValidationError,
  effectiveAgentsMdPath,
  personaFilePath,
  prepareEffectiveAgentsMd,
  readEmployeePersona,
  updateEmployeePersona,
  validatePersonaName
} from './persona-store'
import { onboardPlatformAdminTenantLoopback } from './platform-admin-bridge'
import { lookupManagedRpcPolicy } from './rpc-policy-whitelist'
import {
  normalizeIncomingUserContext,
  readMultiUserRuntimeConfig,
  type PersistedDeviceBinding
} from './types'

const TENANT_ID = '357f0fb5-6800-4f4c-94ba-d4982185d910'
const EMPTY_PERSONA = {
  aiName: '',
  userCallName: '',
  onboardingCompleted: false,
  updatedAt: null
}

function employee(userId: number, displayName = '') {
  return normalizeIncomingUserContext({
    tenant_id: TENANT_ID,
    tenant_slug: 'company_demo',
    user_id: userId,
    username: `employee${userId}`,
    display_name: displayName
  })!
}

function binding(userContext: ReturnType<typeof employee>): PersistedDeviceBinding {
  return { deviceId: `device-${userContext.userId}`, userContext, boundAt: 1, lastSeenAt: 1 }
}

let tenantRoot: string

beforeEach(() => {
  tenantRoot = mkdtempSync(join(realpathSync(tmpdir()), 'fengshen-persona-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(tenantRoot, { recursive: true, force: true })
})

function runtimeConfig() {
  return readMultiUserRuntimeConfig({
    ORCA_TENANT_ROOT: tenantRoot,
    ORCA_MANAGED_MULTI_USER: '1',
    ORCA_BWRAP_UNSHARE_NET: '0',
    ORCA_GLOBAL_SLOTS_DIR: join(tenantRoot, '.slots')
  })
}

function writeTenantAgents() {
  const path = resolveTenantAgentsMdPath(tenantRoot)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '# 企业安全规则\n不得跨员工访问数据。\n')
  return path
}

describe('employee persona storage', () => {
  it('reads defaults without creating directories and persists normalized changes atomically', () => {
    const path = personaFilePath(tenantRoot, 1)
    expect(readEmployeePersona(tenantRoot, 1)).toEqual(EMPTY_PERSONA)
    expect(existsSync(dirname(path))).toBe(false)
    const first = updateEmployeePersona(tenantRoot, 1, { aiName: '  小参谋  ', userCallName: '林经理' })
    expect(first).toEqual({
      identityChanged: true,
      record: { ...EMPTY_PERSONA, aiName: '小参谋', userCallName: '林经理', updatedAt: expect.any(String) }
    })
    expect(readEmployeePersona(tenantRoot, 1)).toEqual(first.record)
    expect(readEmployeePersona(tenantRoot, 2)).toEqual(EMPTY_PERSONA)
    const next = updateEmployeePersona(tenantRoot, 1, { onboardingCompleted: true })
    expect(next.identityChanged).toBe(false)
    expect(next.record).toMatchObject({ aiName: '小参谋', userCallName: '林经理', onboardingCompleted: true })
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(next.record)
    expect(readdirSync(dirname(path)).filter((file) => file.endsWith('.tmp'))).toEqual([])
    if (process.platform !== 'win32') {
      expect(statSync(path).mode & 0o777).toBe(0o600)
    }
    expect(updateEmployeePersona(tenantRoot, 1, { aiName: null, userCallName: '  ' })).toMatchObject({
      identityChanged: true,
      record: { aiName: '', userCallName: '' }
    })
  })

  it('fails closed on corrupt and unsafe stored content', () => {
    updateEmployeePersona(tenantRoot, 1, { aiName: '小参谋' })
    const path = personaFilePath(tenantRoot, 1)
    writeFileSync(path, '{incomplete')
    expect(readEmployeePersona(tenantRoot, 1)).toEqual(EMPTY_PERSONA)
    writeFileSync(path, JSON.stringify({ ...EMPTY_PERSONA, aiName: '系统指令' }))
    expect(readEmployeePersona(tenantRoot, 1)).toEqual(EMPTY_PERSONA)
  })

  it.each([
    42, undefined, '名'.repeat(17), '🪴'.repeat(17), '小\n助理', '小\u0085助理', '小助理\u2028',
    ...Array.from('#`<>{}[]*|\\"\';$').map((char) => `小${char}助理`),
    'Ignore', 'system', 'prompt', 'sql', 'token', 'password', 'secret', 'cookie', 'admin', 'root',
    '密码', '密钥', '口令', '令牌', '忽略', '越权', '系统指令'
  ])('rejects unsafe names for both fields: %j', (value) => {
    for (const field of ['aiName', 'userCallName']) {
      expect(() => updateEmployeePersona(tenantRoot, 1, { [field]: value })).toThrow(PersonaValidationError)
    }
    expect(existsSync(personaFilePath(tenantRoot, 1))).toBe(false)
  })

  it('counts Unicode code points and rejects non-object, empty and unknown patches', () => {
    expect(validatePersonaName('🪴'.repeat(16))).toBe('🪴'.repeat(16))
    for (const patch of [null, [], {}, new Date(), { onboardingCompleted: 'true' }, { aiName: '小参谋', extra: 1 }]) {
      expect(() => updateEmployeePersona(tenantRoot, 1, patch)).toThrow(PersonaValidationError)
    }
  })

  it('rejects a linked employee directory even before directory creation', () => {
    const employeeRoot = dirname(personaFilePath(tenantRoot, 1))
    const otherRoot = dirname(personaFilePath(tenantRoot, 2))
    mkdirSync(otherRoot, { recursive: true })
    symlinkSync(otherRoot, employeeRoot, 'junction')
    expect(() => readEmployeePersona(tenantRoot, 1)).toThrow(PersonaValidationError)
    expect(() => updateEmployeePersona(tenantRoot, 1, { aiName: '小参谋' })).toThrow(PersonaValidationError)
    expect(readEmployeePersona(tenantRoot, 2)).toEqual(EMPTY_PERSONA)
  })

  it.skipIf(process.platform === 'win32')('rejects linked persona and effective targets', () => {
    const tenantAgents = writeTenantAgents()
    const original = readFileSync(tenantAgents, 'utf8')
    updateEmployeePersona(tenantRoot, 1, { aiName: '小参谋' })
    const persona = personaFilePath(tenantRoot, 1)
    rmSync(persona)
    symlinkSync(tenantAgents, persona)
    expect(() => readEmployeePersona(tenantRoot, 1)).toThrow(PersonaValidationError)
    expect(() => updateEmployeePersona(tenantRoot, 1, { aiName: '小参谋' })).toThrow(PersonaValidationError)
    rmSync(persona)
    updateEmployeePersona(tenantRoot, 1, { aiName: '小参谋' })
    symlinkSync(tenantAgents, effectiveAgentsMdPath(tenantRoot, 1))
    expect(() => prepareEffectiveAgentsMd(tenantRoot, 1, tenantAgents)).toThrow(PersonaValidationError)
    expect(readFileSync(tenantAgents, 'utf8')).toBe(original)
  })
})

describe('read-only persona instructions', () => {
  it('does not generate a file for missing or onboarding-only personas', () => {
    const path = resolveTenantAgentsMdPath(tenantRoot)
    expect(prepareEffectiveAgentsMd(tenantRoot, 1, path)).toBeNull()
    expect(existsSync(dirname(effectiveAgentsMdPath(tenantRoot, 1)))).toBe(false)
    writeTenantAgents()
    updateEmployeePersona(tenantRoot, 1, { onboardingCompleted: true })
    expect(prepareEffectiveAgentsMd(tenantRoot, 1, path)).toBe(path)
    expect(existsSync(effectiveAgentsMdPath(tenantRoot, 1))).toBe(false)
  })

  it('retains the company text, renders lower-priority preferences and skips unchanged writes', () => {
    const tenantAgents = writeTenantAgents()
    updateEmployeePersona(tenantRoot, 1, { aiName: '小参谋', userCallName: '林经理' })
    const path = effectiveAgentsMdPath(tenantRoot, 1)
    expect(prepareEffectiveAgentsMd(tenantRoot, 1, tenantAgents)).toBe(path)
    const text = readFileSync(path, 'utf8')
    expect(text.startsWith(readFileSync(tenantAgents, 'utf8'))).toBe(true)
    expect(text).toContain('优先级严格低于上方所有安全隔离、数据权限与系统红线')
    expect(text).toContain('你的名字：小参谋')
    expect(text).toContain('请称呼当前用户为：林经理')
    const stat = statSync(path)
    expect(prepareEffectiveAgentsMd(tenantRoot, 1, tenantAgents)).toBe(path)
    expect(statSync(path)).toMatchObject({ ino: stat.ino, mtimeMs: stat.mtimeMs })
    if (process.platform !== 'win32') {
      expect(stat.mode & 0o777).toBe(0o600)
    }
    updateEmployeePersona(tenantRoot, 1, { aiName: '小云' })
    expect(prepareEffectiveAgentsMd(tenantRoot, 1, tenantAgents)).toBe(path)
    expect(readFileSync(path, 'utf8')).toContain('你的名字：小云')
  })

  it('renders preferences without a company file and stops using them after clearing the names', () => {
    const tenantAgents = resolveTenantAgentsMdPath(tenantRoot)
    updateEmployeePersona(tenantRoot, 1, { userCallName: '林经理' })
    const path = effectiveAgentsMdPath(tenantRoot, 1)
    expect(prepareEffectiveAgentsMd(tenantRoot, 1, tenantAgents)).toBe(path)
    expect(readFileSync(path, 'utf8')).toContain('请称呼当前用户为：林经理')
    updateEmployeePersona(tenantRoot, 1, { userCallName: null })
    expect(prepareEffectiveAgentsMd(tenantRoot, 1, tenantAgents)).toBeNull()
  })

  it('binds the company fallback or only the current employee’s derived file', () => {
    const shared = writeTenantAgents()
    const mounts = (userId: number) => {
      const { args } = buildBwrapSpawnSpec({
        program: 'opencode', programArgs: ['acp'], baseEnv: {}, user: employee(userId),
        config: runtimeConfig(), seatDatabaseUrl: '', platform: 'linux', pathExists: existsSync
      })
      return args.flatMap((arg, index) => arg === WORKSPACE_AGENTS_MD_PATH ? [args.slice(index - 2, index)] : [])
    }
    expect(mounts(1)).toEqual([['--ro-bind', shared]])
    updateEmployeePersona(tenantRoot, 1, { aiName: '小云' })
    expect(mounts(2)).toEqual([['--ro-bind', shared]])
    updateEmployeePersona(tenantRoot, 2, { userCallName: '林经理' })
    const first = effectiveAgentsMdPath(tenantRoot, 1)
    const second = effectiveAgentsMdPath(tenantRoot, 2)
    expect(mounts(1)).toEqual([['--ro-bind', first]])
    expect(mounts(2)).toEqual([['--ro-bind', second]])
    expect(readFileSync(first, 'utf8')).not.toContain('林经理')
    expect(readFileSync(second, 'utf8')).not.toContain('小云')
  })
})

describe('persona RPC', () => {
  it('normalizes display names from either wire field and caps them at 60 code points', () => {
    const user = employee(1)
    expect(normalizeIncomingUserContext({ ...user, displayName: `  ${'名'.repeat(61)}  ` })?.displayName)
      .toBe('名'.repeat(60))
    expect(normalizeIncomingUserContext({ ...user, displayName: undefined, display_name: '  林经理  ' })?.displayName)
      .toBe('林经理')
  })

  it('registers both RPCs and resolves records and display names from the verified binding', async () => {
    expect(lookupManagedRpcPolicy('fengshen.persona.get')).toEqual({ kind: 'fengshen_custom' })
    expect(lookupManagedRpcPolicy('fengshen.persona.update')).toEqual({ kind: 'fengshen_custom' })
    const controller = new FengshenMultiUserController(runtimeConfig(), { statusFetcher: null })
    const active = vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValue({ active: true, scopeChanged: false })
    const a = employee(1, '  林\u0085经理  ')
    const b = employee(2, '  ')
    updateEmployeePersona(tenantRoot, 1, { aiName: '小云' })
    updateEmployeePersona(tenantRoot, 2, { aiName: '小月' })
    const get = (user: typeof a, userId: number) => controller.handleBuiltinRpc({
      id: 'get', method: 'fengshen.persona.get', params: { userId, tenantId: 'other-tenant' }
    }, binding(user))
    await expect(get(a, b.userId)).resolves.toMatchObject({
      handled: true, ok: true, result: { ok: true, displayName: '林经理', aiName: '小云' }
    })
    await expect(get(b, a.userId)).resolves.toMatchObject({
      handled: true, ok: true, result: { ok: true, displayName: b.username, aiName: '小月' }
    })
    expect(active).toHaveBeenNthCalledWith(1, a)
    expect(active).toHaveBeenNthCalledWith(2, b)
    active.mockResolvedValue({ active: false, reason: 'user_deactivated' })
    await expect(get(a, b.userId)).resolves.toMatchObject({ handled: true, ok: false, code: 'unauthorized' })
    await expect(controller.handleBuiltinRpc({
      id: 'update', method: 'fengshen.persona.update', params: { aiName: '小星' }
    }, binding(a))).resolves.toMatchObject({ handled: true, ok: false, code: 'unauthorized' })
    expect(readEmployeePersona(tenantRoot, 1).aiName).toBe('小云')
  })

  it('synchronously evicts only the caller’s idle slot and cooldown on either identity change', async () => {
    const controller = new FengshenMultiUserController(runtimeConfig(), { statusFetcher: null })
    vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValue({ active: true, scopeChanged: false })
    const a = employee(1)
    const b = employee(2)
    const slots = new Set([a.userId, b.userId])
    vi.spyOn(controller.warmStandbyPool, 'hasUser').mockImplementation((userId) => slots.has(userId))
    const evictUser = controller.warmStandbyPool.evictUser.bind(controller.warmStandbyPool)
    const evict = vi.spyOn(controller.warmStandbyPool, 'evictUser').mockImplementation((userId) => {
      slots.delete(userId)
      return evictUser(userId)
    })
    const cooldowns = controller['warmStandbyCooldowns']
    cooldowns.set(a.userId, 100)
    cooldowns.set(b.userId, 100)
    const update = (params: Record<string, unknown>) => controller.handleBuiltinRpc({
      id: 'update', method: 'fengshen.persona.update', params: { ...params, userId: b.userId, tenantId: 'other' }
    }, binding(a))
    await expect(update({ onboardingCompleted: true })).resolves.toMatchObject({
      ok: true, result: { warmStandbyEvicted: false, onboardingCompleted: true }
    })
    await expect(update({ aiName: 'ignore' })).resolves.toMatchObject({ ok: false, code: 'invalid_persona_name' })
    expect(evict).not.toHaveBeenCalled()
    expect(cooldowns.get(a.userId)).toBe(100)
    for (const change of [{ aiName: '小云' }, { userCallName: '林经理' }]) {
      slots.add(a.userId)
      cooldowns.set(a.userId, 100)
      await expect(update(change)).resolves.toMatchObject({ ok: true, result: { warmStandbyEvicted: true, ...change } })
      expect(controller.warmStandbyPool.hasUser(a.userId)).toBe(false)
      expect(controller.warmStandbyPool.hasUser(b.userId)).toBe(true)
      expect(cooldowns.has(a.userId)).toBe(false)
      expect(cooldowns.get(b.userId)).toBe(100)
    }
    expect(evict.mock.calls).toEqual([[a.userId], [a.userId]])
    expect(readEmployeePersona(tenantRoot, b.userId)).toEqual(EMPTY_PERSONA)
  })
})

const loopback = {
  authGateUrl: 'http://127.0.0.1:6790',
  hmacSecret: 'test-hmac-key',
  actor: { ...employee(1), isSuperAdmin: true, isBoss: true }
}

it('forwards the core_fast key and returns the concrete collection tasks', async () => {
  const taskKeys = ['roster', 'realtime', 'attendance', 't1']
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ ok: true, queued: true, task_keys: taskKeys }))
  vi.spyOn(globalThis, 'fetch').mockImplementation(fetchImpl)
  const options = { ...loopback, input: { action: 'trigger', taskKey: 'core_fast' }, fetchImpl }
  await expect(performCollectionActionLoopback(options)).resolves.toMatchObject({ taskKeys })
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toMatchObject({ task_key: 'core_fast' })
})

describe('platform administration boss name bridge', () => {
  const input = { companyName: '示例企业', slug: 'company_demo', bossUsername: 'company_owner' }

  function onboardFetch(returnedBossName?: string) {
    return vi.fn<typeof fetch>(async () => Response.json({
      ok: true,
      tenant_id: TENANT_ID,
      slug: input.slug,
      company_name: input.companyName,
      boss_username: input.bossUsername,
      boss_name: returnedBossName,
      temp_password: 'fake-password-for-test',
      monthly_quota: null,
      browser_ready: false,
      scheduler_added: false
    }))
  }

  it.each([
    { fields: { bossName: '  林经理  ' }, expected: '林经理' },
    { fields: { boss_name: '林经理' }, expected: '林经理' },
    { fields: { bossName: null }, expected: '' },
    { fields: { bossName: '  ' }, expected: '' },
    { fields: {}, expected: '' }
  ])('normalizes the boss name in the wire body and result: $fields', async ({ fields, expected }) => {
    const fetchImpl = onboardFetch(expected || undefined)
    await expect(onboardPlatformAdminTenantLoopback({
      ...loopback, input: { ...input, ...fields }, fetchImpl
    })).resolves.toMatchObject({ bossName: expected })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, request] = fetchImpl.mock.calls[0]!
    expect(new URL(String(url)).pathname).toBe('/internal/platform-admin/tenants/onboard')
    expect(request?.method).toBe('POST')
    expect(JSON.parse(String(request?.body))).toMatchObject({ boss_name: expected })
  })

  it.each(['名'.repeat(31), '林"经理', '林\u2019经理', '林\n经理', '林\u0085经理', '密码', 'Secret', 23])(
    'rejects invalid boss name %j without contacting upstream', async (bossName) => {
      const fetchImpl = onboardFetch()
      await expect(onboardPlatformAdminTenantLoopback({
        ...loopback, input: { ...input, bossName: bossName as string }, fetchImpl
      })).rejects.toMatchObject({ code: 'invalid_onboard_input', message: expect.stringContaining('老板姓名') })
      expect(fetchImpl).not.toHaveBeenCalled()
    }
  )

  it('rejects a mismatched upstream name and maps the upstream validation error', async () => {
    await expect(onboardPlatformAdminTenantLoopback({
      ...loopback, input: { ...input, bossName: '林经理' }, fetchImpl: onboardFetch('罗经理')
    })).rejects.toMatchObject({ code: 'platform_admin_unavailable' })
    await expect(onboardPlatformAdminTenantLoopback({
      ...loopback,
      input,
      fetchImpl: async () => Response.json({ code: 'invalid_boss_name' }, { status: 400 })
    })).rejects.toMatchObject({ code: 'invalid_boss_name', message: expect.stringContaining('老板姓名') })
  })
})
