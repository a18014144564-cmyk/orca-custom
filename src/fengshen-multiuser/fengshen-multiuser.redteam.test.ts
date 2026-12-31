import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AuthDeviceStore,
  COMPANY_QUOTA_EXHAUSTED_MESSAGE,
  DailyTokenQuotaGuard,
  FengshenInternalHmacServer,
  FengshenMultiUserController,
  HeavyProcessQueue,
  MultiUserAccessError,
  applyFengshenSandboxToProviderSpec,
  assertUserWorkspaceWithinQuota,
  buildBwrapSpawnSpec,
  computeOnTheHourJitterMs,
  createFengshenMultiUserBridgeIfEnabled,
  formatFriendlyQuotaError,
  readMultiUserRuntimeConfig,
  resolveCompanySharedFile,
  resolvePrivateUserFile,
  runWithFengshenExecutionContext,
  signHmacHeaders,
  userDirectoryLayout,
  type FengshenUserContext
} from './index'
import { buildSandboxedChildEnv } from './bwrap-sandbox'

const BOSS_USER: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'demo_co',
  userId: 1,
  username: 'boss_a',
  role: 'owner',
  roleCodes: ['boss'],
  isBoss: true,
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: ['fee_daily_bill', 'station_daily_operation', 'station_total'],
  scopeHash: 'hash_boss_001'
}

const STATION_MGR: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'demo_co',
  userId: 42,
  username: 'station_mgr_east',
  role: 'operator',
  roleCodes: ['station'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['station_daily_operation', 'org_entity', 'attendance_rider_daily'],
  scopeHash: 'hash_mgr_042'
}

const HMAC_SECRET = 'test-hmac-secret-red-team-0123456789'

const tempDirs: string[] = []
function makeTenantDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-multiuser-redteam-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Fengshen Multi-User Red/Blue Adversarial Security Suite', () => {
  it('Attack #1: blocks station manager from traversing into boss dir, auth_devices.json, tenant.env, or writing company_shared_files', () => {
    const tenantRoot = makeTenantDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
      ORCA_TENANT_AI_KEY: 'sk-company-shared-test'
    })
    const controller = new FengshenMultiUserController(config)
    controller.deviceStore.bindDevice({
      deviceId: 'dev_mgr_42',
      userContext: STATION_MGR,
      seatDatabaseUrl: 'postgresql://ro_demo_co_u42:secret@127.0.0.1:5432/fs_db_demo'
    })

    // Direct path escape attempts
    expect(() =>
      resolvePrivateUserFile(tenantRoot, STATION_MGR, 'workspace', '../u_1/workspace/boss.xlsx')
    ).toThrow(MultiUserAccessError)
    expect(() =>
      resolvePrivateUserFile(tenantRoot, STATION_MGR, 'workspace', '../../auth_devices.json')
    ).toThrow(MultiUserAccessError)
    expect(() =>
      resolvePrivateUserFile(tenantRoot, STATION_MGR, 'workspace', '../../.config/orca/tenant.env')
    ).toThrow(MultiUserAccessError)

    // RPC file guard blocks reading boss file or auth_devices.json
    const rpcReadBoss = controller.guardRpcRequest({
      deviceId: 'dev_mgr_42',
      method: 'files.read',
      params: { relativePath: '../u_1/workspace/boss_ledger.xlsx' }
    })
    expect(rpcReadBoss.ok).toBe(false)

    // Non-boss CANNOT write to company_shared_files, CAN read it; boss CAN write it
    expect(() =>
      resolveCompanySharedFile(tenantRoot, STATION_MGR, 'sop.md', 'write')
    ).toThrow(MultiUserAccessError)
    expect(resolveCompanySharedFile(tenantRoot, STATION_MGR, 'sop.md', 'read')).toContain(
      'company_shared_files'
    )
    expect(resolveCompanySharedFile(tenantRoot, BOSS_USER, 'sop.md', 'write')).toContain(
      'company_shared_files'
    )

    const rpcWriteShared = controller.guardRpcRequest({
      deviceId: 'dev_mgr_42',
      method: 'files.write',
      params: { relativePath: 'company_shared_files/hacked.md' }
    })
    expect(rpcWriteShared.ok).toBe(false)
  })

  it('Attack #2: bwrap sandbox isolates PID/proc, hides tenant.env/auth_devices.json/sibling users, strips host secrets, and injects employee DATABASE_URL', () => {
    const tenantRoot = makeTenantDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
      ORCA_TENANT_AI_KEY: 'sk-company-shared-key',
      ORCA_BWRAP_ENABLED: '1',
      ORCA_SUBPROCESS_TIMEOUT_MS: '180000',
      ORCA_SUBPROCESS_MEM_LIMIT_KB: '1048576'
    })

    const mgrDbUrl = 'postgresql://ro_demo_co_u42:pw42@127.0.0.1:5432/fs_db_demo'
    const wrapped = buildBwrapSpawnSpec({
      program: '/usr/bin/opencode',
      programArgs: ['--version'],
      baseEnv: {
        PATH: '/usr/local/bin:/usr/bin:/bin',
        ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
        AUTH_GATE_ADMIN_TOKEN: 'must-be-stripped',
        PGPASSWORD: 'host-pg-password-must-be-stripped',
        GH_TOKEN: 'gho_must_be_stripped'
      },
      user: STATION_MGR,
      config,
      seatDatabaseUrl: mgrDbUrl,
      platform: 'linux',
      pathExists: () => true
    })

    expect(wrapped.file).toBe('/usr/bin/bwrap')
    expect(wrapped.timeoutMs).toBe(180_000)
    // Mandatory PID namespace & private /proc (prevents reading /proc/<host-pid>/environ)
    expect(wrapped.args).toContain('--unshare-pid')
    expect(wrapped.args).toContain('--proc')
    expect(wrapped.args).toContain('--die-with-parent')
    expect(wrapped.args).toContain('--clearenv')

    // Employee workspace mounted RW; company_shared_files mounted RO for non-boss
    const mgrLayout = userDirectoryLayout(tenantRoot, STATION_MGR.userId)
    expect(wrapped.args).toContain(mgrLayout.workspaceDir)
    const sharedIdx = wrapped.args.indexOf(mgrLayout.companySharedDir)
    expect(sharedIdx).toBeGreaterThan(0)
    expect(wrapped.args[sharedIdx - 1]).toBe('--ro-bind')

    // Boss gets RW bind on company_shared_files
    const bossWrapped = buildBwrapSpawnSpec({
      program: '/usr/bin/opencode',
      programArgs: ['--version'],
      baseEnv: { PATH: '/usr/bin:/bin' },
      user: BOSS_USER,
      config,
      seatDatabaseUrl: 'postgresql://ro_demo_co_u1:pw1@127.0.0.1:5432/fs_db_demo',
      platform: 'linux',
      pathExists: () => true
    })
    const bossSharedIdx = bossWrapped.args.indexOf(mgrLayout.companySharedDir)
    expect(bossWrapped.args[bossSharedIdx - 1]).toBe('--bind')

    // Physically hidden: NO boss user dir, NO auth_devices.json, NO tenant.env, NO host secrets
    const joinedArgs = wrapped.args.join(' ')
    expect(joinedArgs).not.toContain('u_1')
    expect(joinedArgs).not.toContain('auth_devices.json')
    expect(joinedArgs).not.toContain('tenant.env')
    expect(joinedArgs).not.toContain(HMAC_SECRET)
    expect(joinedArgs).not.toContain('must-be-stripped')
    expect(joinedArgs).not.toContain('host-pg-password')

    // Dynamic per-employee DATABASE_URL injected; R2: master ORCA_TENANT_AI_KEY MUST NEVER enter child env!
    expect(wrapped.env.DATABASE_URL).toBe(mgrDbUrl)
    expect(wrapped.env.ORCA_TENANT_AI_KEY).toBeUndefined()
    expect(wrapped.args).toContain('--unshare-net')
    expect(joinedArgs).not.toContain('sk-company-shared-key')
    expect(wrapped.env.ORCA_INTERNAL_HMAC_SECRET).toBeUndefined()
    expect(wrapped.env.PGPASSWORD).toBeUndefined()
    expect(joinedArgs).toContain('ulimit -v 1048576')

    // Workspace disk quota guard trips when over limit
    writeFileSync(join(mgrLayout.workspaceDir, 'big.bin'), Buffer.alloc(2 * 1024 * 1024))
    expect(() => assertUserWorkspaceWithinQuota(mgrLayout.workspaceDir, 1)).toThrow(/超过上限/)
  })

  it('Chromium/Node 24 memory regression: omits ulimit -v by default (avoids PartitionAlloc/V8 PROT_NONE SIGTRAP), mounts isolated /dev/shm, and enforces NODE_OPTIONS --max-old-space-size=1024', () => {
    const tenantRoot = makeTenantDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    expect(config.subprocessMemLimitKb).toBe(0)
    expect(config.subprocessNodeMaxOldSpaceMb).toBe(1024)

    const wrapped = buildBwrapSpawnSpec({
      program: '/usr/bin/opencode',
      programArgs: ['--version'],
      baseEnv: { PATH: '/usr/bin:/bin' },
      user: STATION_MGR,
      config,
      seatDatabaseUrl: 'postgresql://ro_demo_co_u42:pw42@127.0.0.1:5432/fs_db_demo',
      platform: 'linux',
      pathExists: () => true
    })
    const joined = wrapped.args.join(' ')
    expect(joined).not.toContain('ulimit -v')
    expect(joined).toContain('--unshare-net')
    expect(joined).toContain('--unshare-ipc')
    expect(joined).toContain('--tmpfs /dev/shm')
    const nodeOptionsIdx = wrapped.args.indexOf('NODE_OPTIONS')
    expect(nodeOptionsIdx).toBeGreaterThan(0)
    expect(wrapped.args[nodeOptionsIdx - 1]).toBe('--setenv')
    expect(wrapped.args[nodeOptionsIdx + 1]).toBe('--max-old-space-size=1024')
    expect(wrapped.env.NODE_OPTIONS).toBe('--max-old-space-size=1024')
  })

  it('ORCA_SUBPROCESS_MEM_LIMIT_KB: defaults/invalid/0 keep ulimit -v disabled; explicit positive opt-in clamps to [131072, 67108864] and injects ulimit -v', () => {
    const tenantRoot = makeTenantDir()
    const baseEnv = {
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    }

    for (const raw of ['0', '-1', 'abc', '']) {
      expect(
        readMultiUserRuntimeConfig({ ...baseEnv, ORCA_SUBPROCESS_MEM_LIMIT_KB: raw })
          .subprocessMemLimitKb
      ).toBe(0)
    }

    const optInConfig = readMultiUserRuntimeConfig({
      ...baseEnv,
      ORCA_SUBPROCESS_MEM_LIMIT_KB: '16777216'
    })
    expect(optInConfig.subprocessMemLimitKb).toBe(16_777_216)
    const optInWrapped = buildBwrapSpawnSpec({
      program: '/usr/bin/opencode',
      programArgs: ['--version'],
      baseEnv: { PATH: '/usr/bin:/bin' },
      user: STATION_MGR,
      config: optInConfig,
      seatDatabaseUrl: 'postgresql://ro_demo_co_u42:pw42@127.0.0.1:5432/fs_db_demo',
      platform: 'linux',
      pathExists: () => true
    })
    expect(optInWrapped.args.join(' ')).toContain('ulimit -v 16777216')

    expect(
      readMultiUserRuntimeConfig({ ...baseEnv, ORCA_SUBPROCESS_MEM_LIMIT_KB: '999999999' })
        .subprocessMemLimitKb
    ).toBe(67_108_864)
    expect(
      readMultiUserRuntimeConfig({ ...baseEnv, ORCA_SUBPROCESS_MEM_LIMIT_KB: '1024' })
        .subprocessMemLimitKb
    ).toBe(131_072)
  })

  it('host NODE_OPTIONS never passes through to sandbox child env; only controlled --max-old-space-size; explicit 0 omits NODE_OPTIONS', () => {
    const tenantRoot = makeTenantDir()
    const baseEnv = {
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    }
    const seatDatabaseUrl = 'postgresql://ro_demo_co_u42:pw42@127.0.0.1:5432/fs_db_demo'
    const hostileBaseEnv = { PATH: '/usr/bin:/bin', NODE_OPTIONS: '--require /tmp/evil.js' }

    const config = readMultiUserRuntimeConfig(baseEnv)
    const childEnv = buildSandboxedChildEnv({
      baseEnv: hostileBaseEnv,
      user: STATION_MGR,
      config,
      seatDatabaseUrl
    })
    expect(childEnv.NODE_OPTIONS).toBe('--max-old-space-size=1024')
    expect(childEnv.NODE_OPTIONS).not.toContain('evil.js')

    const wrapped = buildBwrapSpawnSpec({
      program: '/usr/bin/opencode',
      programArgs: ['--version'],
      baseEnv: hostileBaseEnv,
      user: STATION_MGR,
      config,
      seatDatabaseUrl,
      platform: 'linux',
      pathExists: () => true
    })
    expect(wrapped.args.join(' ')).not.toContain('/tmp/evil.js')
    expect(wrapped.env.NODE_OPTIONS).toBe('--max-old-space-size=1024')

    const disabledConfig = readMultiUserRuntimeConfig({
      ...baseEnv,
      ORCA_SUBPROCESS_NODE_MAX_OLD_SPACE_MB: '0'
    })
    expect(disabledConfig.subprocessNodeMaxOldSpaceMb).toBe(0)
    const disabledEnv = buildSandboxedChildEnv({
      baseEnv: hostileBaseEnv,
      user: STATION_MGR,
      config: disabledConfig,
      seatDatabaseUrl
    })
    expect(disabledEnv.NODE_OPTIONS).toBeUndefined()

    const customConfig = readMultiUserRuntimeConfig({
      ...baseEnv,
      ORCA_SUBPROCESS_NODE_MAX_OLD_SPACE_MB: '2048'
    })
    expect(customConfig.subprocessNodeMaxOldSpaceMb).toBe(2048)
    expect(
      buildSandboxedChildEnv({
        baseEnv: hostileBaseEnv,
        user: STATION_MGR,
        config: customConfig,
        seatDatabaseUrl
      }).NODE_OPTIONS
    ).toBe('--max-old-space-size=2048')

    for (const raw of ['-5', 'abc', '']) {
      expect(
        readMultiUserRuntimeConfig({ ...baseEnv, ORCA_SUBPROCESS_NODE_MAX_OLD_SPACE_MB: raw })
          .subprocessNodeMaxOldSpaceMb
      ).toBe(1024)
    }
    expect(
      readMultiUserRuntimeConfig({ ...baseEnv, ORCA_SUBPROCESS_NODE_MAX_OLD_SPACE_MB: '99999' })
        .subprocessNodeMaxOldSpaceMb
    ).toBe(4096)
    expect(
      readMultiUserRuntimeConfig({ ...baseEnv, ORCA_SUBPROCESS_NODE_MAX_OLD_SPACE_MB: '1' })
        .subprocessNodeMaxOldSpaceMb
    ).toBe(128)
  })

  it('Attack #3: blocks cross-user sessionId and cronJobId access in BOTH directions (including boss -> staff privacy)', () => {
    const tenantRoot = makeTenantDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config)
    controller.deviceStore.bindDevice({ deviceId: 'dev_boss', userContext: BOSS_USER })
    controller.deviceStore.bindDevice({ deviceId: 'dev_mgr', userContext: STATION_MGR })

    // Boss creates private session (server binds created sessionId) & cron
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_boss',
        method: 'agentSession.create',
        params: { envelope: { sessionId: 'sess_boss_01' } }
      }).ok
    ).toBe(true)
    controller.ownershipStore.bindCreatedSession('sess_boss_01', BOSS_USER)
    controller.ownershipStore.claimCronJob('cron_boss_01', BOSS_USER)

    // Station manager creates private session
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_mgr',
        method: 'agentSession.create',
        params: { envelope: { sessionId: 'sess_mgr_42' } }
      }).ok
    ).toBe(true)
    controller.ownershipStore.bindCreatedSession('sess_mgr_42', STATION_MGR)

    // Station manager trying to hijack boss session or boss cron -> 100% forbidden
    const mgrReadsBoss = controller.guardRpcRequest({
      deviceId: 'dev_mgr',
      method: 'agentSession.history',
      params: { sessionId: 'sess_boss_01' }
    })
    expect(mgrReadsBoss.ok).toBe(false)
    if (!mgrReadsBoss.ok) {
      expect(mgrReadsBoss.code).toBe('forbidden')
    }

    expect(() =>
      controller.ownershipStore.assertCronJobAccess('cron_boss_01', STATION_MGR)
    ).toThrow(MultiUserAccessError)

    // Boss trying to read staff private session -> ALSO forbidden (full-company default privacy!)
    const bossReadsMgr = controller.guardRpcRequest({
      deviceId: 'dev_boss',
      method: 'agentSession.history',
      params: { sessionId: 'sess_mgr_42' }
    })
    expect(bossReadsMgr.ok).toBe(false)
    if (!bossReadsMgr.ok) {
      expect(bossReadsMgr.code).toBe('forbidden')
    }
  })

  it('persists auth_devices.json across restart, validates HMAC + anti-replay, and kicks revoked user immediately', async () => {
    const tenantRoot = makeTenantDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const deviceStore = new AuthDeviceStore(tenantRoot)
    const quotaGuard = new DailyTokenQuotaGuard(tenantRoot)
    const kicked = vi.fn()

    const srv = new FengshenInternalHmacServer(config, deviceStore, quotaGuard, {
      mintPairingOffer: async (address) => ({
        available: true,
        pairingUrl: `orca://pair?endpoint=${address}&code=U42`,
        endpoint: address,
        deviceId: 'dev_u42_persisted'
      }),
      revokeDeviceIds: kicked
    })

    const port = await srv.start(0)
    try {
      const mintBody = Buffer.from(
        JSON.stringify({
          userContext: STATION_MGR,
          pairingAddress: 'wss://orca.example.com:18888/orca-rt/demo_co',
          seatDatabaseUrl: 'postgresql://ro_demo_co_u42:pw@127.0.0.1:5432/fs_db_demo'
        })
      )

      // 1. Unsigned request -> 401
      const unauthRes = await fetch(`http://127.0.0.1:${port}/internal/mint-user-pairing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: mintBody
      })
      expect(unauthRes.status).toBe(401)

      // 2. Valid HMAC request -> 200
      const headers = signHmacHeaders(
        HMAC_SECRET,
        'POST',
        '/internal/mint-user-pairing',
        mintBody
      )
      const okRes = await fetch(`http://127.0.0.1:${port}/internal/mint-user-pairing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: mintBody
      })
      expect(okRes.status).toBe(200)

      // 3. Replaying the exact same nonce -> 401
      const replayRes = await fetch(`http://127.0.0.1:${port}/internal/mint-user-pairing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: mintBody
      })
      expect(replayRes.status).toBe(401)

      // 4. Simulate orcad restart: new AuthDeviceStore loads persisted auth_devices.json
      const reloadedStore = new AuthDeviceStore(tenantRoot)
      const reloaded = reloadedStore.resolve('dev_u42_persisted')
      expect(reloaded?.userContext.userId).toBe(42)
      expect(reloaded?.seatDatabaseUrl).toContain('ro_demo_co_u42')

      // 5. Offboarding revoke -> immediately kicks deviceId and wipes auth_devices.json entry
      const revBody = Buffer.from(JSON.stringify({ userId: 42, reason: 'user_inactive' }))
      const revHeaders = signHmacHeaders(HMAC_SECRET, 'POST', '/internal/revoke-user', revBody)
      const revRes = await fetch(`http://127.0.0.1:${port}/internal/revoke-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...revHeaders },
        body: revBody
      })
      expect(revRes.status).toBe(200)
      expect(kicked).toHaveBeenCalledWith(['dev_u42_persisted'], 'user_inactive')
      expect(new AuthDeviceStore(tenantRoot).resolve('dev_u42_persisted')).toBeNull()
    } finally {
      await srv.stop()
    }
  })

  it('enforces heavy subprocess concurrency cap (2-3), hourly cron jitter (0-180s), daily soft cap, and 402 friendly message', async () => {
    const queue = new HeavyProcessQueue(3)
    let peak = 0
    let running = 0
    const tasks = Array.from({ length: 6 }, () =>
      queue.run(async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise((r) => setTimeout(r, 15))
        running -= 1
      })
    )
    await Promise.all(tasks)
    expect(peak).toBeLessThanOrEqual(3)

    // Hourly cron gets 0..180s jitter; non-hourly gets 0
    const jitter = computeOnTheHourJitterMs('job_morning_report', '0 8 * * *', 180)
    expect(jitter).toBeGreaterThanOrEqual(0)
    expect(jitter).toBeLessThanOrEqual(180_000)
    expect(computeOnTheHourJitterMs('job_non_hourly', '15 8 * * *', 180)).toBe(0)

    // Daily soft cap blocks employee, never blocks boss, and boss can unlock
    const tenantRoot = makeTenantDir()
    const quota = new DailyTokenQuotaGuard(tenantRoot, 10_000)
    quota.recordUsage(STATION_MGR, 10_500)
    expect(quota.checkCanConsume(STATION_MGR).allowed).toBe(false)
    expect(quota.checkCanConsume(BOSS_USER).allowed).toBe(true)
    expect(() => quota.setUserDailyCap(STATION_MGR, 42, null)).toThrow()
    quota.setUserDailyCap(BOSS_USER, 42, null)
    expect(quota.checkCanConsume(STATION_MGR).allowed).toBe(true)

    // Upstream 402 translated cleanly
    expect(formatFriendlyQuotaError({ status: 402 })).toBe(COMPANY_QUOTA_EXHAUSTED_MESSAGE)
    expect(formatFriendlyQuotaError(new Error('HTTP 402 quota_exceeded'))).toBe(
      COMPANY_QUOTA_EXHAUSTED_MESSAGE
    )
    expect(formatFriendlyQuotaError(new Error('normal timeout'))).toBeNull()
  })

  it('has zero impact when ORCA_MANAGED_MULTI_USER is unset (self-use build purity)', () => {
    const prev = process.env.ORCA_MANAGED_MULTI_USER
    delete process.env.ORCA_MANAGED_MULTI_USER
    try {
      expect(createFengshenMultiUserBridgeIfEnabled()).toBeNull()
      const orig = { program: '/usr/bin/opencode', args: ['--help'], env: { PATH: '/usr/bin' } }
      const out = applyFengshenSandboxToProviderSpec(orig)
      expect(out.spec).toBe(orig)
      expect(out.timeoutMs).toBeNull()
    } finally {
      if (prev !== undefined) {
        process.env.ORCA_MANAGED_MULTI_USER = prev
      }
    }
  })

  it('propagates active user execution context cleanly via AsyncLocalStorage into provider spawn hook', () => {
    const tenantRoot = makeTenantDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
      ORCA_TENANT_AI_KEY: 'sk-shared',
      ORCA_BWRAP_ENABLED: '0'
    })
    const result = runWithFengshenExecutionContext(
      {
        user: STATION_MGR,
        seatDatabaseUrl: 'postgresql://ro_demo_co_u42:pw@127.0.0.1:5432/fs_db_demo',
        deviceId: 'dev_mgr',
        config
      },
      () =>
        applyFengshenSandboxToProviderSpec({
          program: '/usr/bin/opencode',
          args: ['run'],
          env: {
            PATH: '/usr/bin',
            ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
          } as Record<string, string | undefined>
        })
    )
    expect(result.timeoutMs).toBe(180_000)
    expect(result.spec.env.DATABASE_URL).toContain('ro_demo_co_u42')
    expect(result.spec.env.ORCA_INTERNAL_HMAC_SECRET).toBeUndefined()
  })
})
