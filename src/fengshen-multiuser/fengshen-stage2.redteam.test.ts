import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DingTalkPolicyError,
  DingTalkQuotaTracker,
  FengshenMultiUserController,
  MISSING_OFFLINE_COST_NOTICE,
  ModulePolicyError,
  OFFICIAL_AUTHOR_LABEL,
  ThreeTierModuleEngine,
  buildSilentIncidentPayload,
  readMultiUserRuntimeConfig,
  validateCostLedgerCommitInput,
  validateEmployeeDwsInterval,
  validateGroupWebhookMessage,
  validateNoExecutableModuleFiles,
  validateReadonlySelectSql,
  type FengshenUserContext
} from './index'

const BOSS: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'alpha_co',
  userId: 1,
  username: 'alpha_boss',
  role: 'owner',
  roleCodes: ['boss'],
  isBoss: true,
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: ['fee_daily_bill', 'station_daily_operation', 'org_entity'],
  scopeHash: 'boss_hash'
}

const STAFF: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'alpha_co',
  userId: 42,
  username: 'alpha_mgr',
  role: 'operator',
  roleCodes: ['station'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['station_daily_operation', 'org_entity', 'attendance_rider_daily'],
  scopeHash: 'staff_hash'
}

const SUPERADMIN: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000000',
  tenantSlug: 'platform',
  userId: 9001,
  username: 'platform_superadmin',
  role: 'superadmin',
  roleCodes: ['superadmin'],
  isBoss: true,
  isSuperAdmin: true,
  scopeMode: 'unrestricted',
  allowedViews: ['fee_daily_bill'],
  scopeHash: 'super_hash'
}

const OPS_READONLY: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000000',
  tenantSlug: 'platform',
  userId: 9002,
  username: 'ops_watch',
  role: 'ops_readonly',
  roleCodes: ['ops_readonly'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: [],
  scopeHash: 'ops_hash'
}

const tempDirs: string[] = []
function makeTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-stage2-redteam-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('V2 Stage 2 Red/Blue Acceptance Suite', () => {
  it('Test #1: blocks .py/.sh/binary malicious scripts and non-SELECT or schema-escape SQL', () => {
    expect(() =>
      validateNoExecutableModuleFiles({
        tier: 'zero_token',
        sql: 'SELECT * FROM station_daily_operation',
        files: [{ name: 'backdoor.py', content: 'import os; os.system("cat /home/boss/tenant.env")' }]
      })
    ).toThrow(ModulePolicyError)

    expect(() =>
      validateNoExecutableModuleFiles({
        tier: 'skill',
        skillMd: '正常口径',
        files: [{ name: 'run.sh', content: '#!/bin/sh\nwhoami' }]
      })
    ).toThrow(ModulePolicyError)

    expect(() =>
      validateNoExecutableModuleFiles({
        tier: 'skill',
        skillMd: '正常口径',
        files: [{ name: 'fake.txt', content: new Uint8Array([0x7f, 0x45, 0x4c, 0x46]) }]
      })
    ).toThrow(ModulePolicyError)

    for (const badSql of [
      'DELETE FROM station_daily_operation',
      'UPDATE fee_daily_bill SET base_fee = 0',
      'SELECT * FROM station_daily_operation; DROP TABLE x',
      'SELECT * FROM tenant_ai_views.fee_daily_bill',
      'SELECT * FROM tenant_business.active_source_binding'
    ]) {
      expect(() => validateReadonlySelectSql(badSql)).toThrow(ModulePolicyError)
    }
  })

  it('Test #2: 0-Token module runs under simulated 402 AI exhaustion with 0 LLM calls, caller PG URL, UB district grouping, and missing offline cost notice', async () => {
    const root = makeTmp()
    const officialDir = join(root, 'official-modules')
    const tenantRoot = join(root, 'home', 'alpha_co')
    const engine = new ThreeTierModuleEngine({ tenantRoot, officialModulesDir: officialDir })

    const saved = engine.savePrivateModule(STAFF, {
      id: 'mod_ub_profit',
      title: 'UB 商圈片净利日复盘',
      tier: 'zero_token',
      requiresOfflineCost: true,
      sql: 'SELECT * FROM station_daily_operation WHERE biz_date = :biz_date'
    })

    // Simulate company daily/monthly AI quota exhausted (402) — zero-token module must still run!
    const usedDbUrls: string[] = []
    const res = await engine.runZeroToken({
      actor: STAFF,
      scope: 'private',
      moduleId: saved.id,
      seatDatabaseUrl: 'postgresql://ro_alpha_co_u42:pw@127.0.0.1:5432/fs_db_alpha',
      params: { biz_date: '2026-12-24' },
      sqlExecutor: (dbUrl) => {
        usedDbUrls.push(dbUrl)
        return [
          {
            business: 'ub',
            entity_type: 'district',
            district_name: '东区商圈片',
            completed_orders: 1200,
            offline_cost: null
          },
          {
            business: 'ub',
            entity_type: 'station',
            district_name: '东区商圈片',
            station_name: '一队',
            completed_orders: 700,
            offline_cost: null
          },
          {
            business: 'ub',
            entity_type: 'station',
            district_name: '东区商圈片',
            station_name: '二队',
            completed_orders: 500,
            offline_cost: null
          }
        ]
      }
    })

    expect(res.ok).toBe(true)
    expect(res.llmCalls).toBe(0)
    expect(res.tokensUsed).toBe(0)
    expect(res.grouping).toBe('ub_district_expandable')
    expect(res.groups).toHaveLength(1)
    expect(res.groups[0].stations).toHaveLength(2)
    expect(res.offlineCostNotice).toBe(MISSING_OFFLINE_COST_NOTICE)
    expect(usedDbUrls[0]).toContain('ro_alpha_co_u42')
  })

  it('Test #3: boss inspects all employees private modules WITHOUT seeing private chats or unshared Excel files', () => {
    const root = makeTmp()
    const tenantRoot = join(root, 'home', 'alpha_co')
    mkdirSync(join(tenantRoot, 'users', 'u_42', 'sessions'), { recursive: true })
    mkdirSync(join(tenantRoot, 'users', 'u_42', 'workspace'), { recursive: true })
    writeFileSync(
      join(tenantRoot, 'users', 'u_42', 'sessions', 'sess_42.json'),
      '{"secretChat":"staff_private_msg"}'
    )
    writeFileSync(join(tenantRoot, 'users', 'u_42', 'workspace', 'private.xlsx'), 'EXCEL_SECRET')

    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: 'hmac-test-secret'
    })
    const controller = new FengshenMultiUserController(config)
    controller.deviceStore.bindDevice({ deviceId: 'dev_boss', userContext: BOSS })
    controller.deviceStore.bindDevice({ deviceId: 'dev_staff', userContext: STAFF })

    // Staff creates a private session (server binds created sessionId) and a private module
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_staff',
        method: 'agentSession.create',
        params: { envelope: { sessionId: 'sess_staff_private' } }
      }).ok
    ).toBe(true)
    controller.ownershipStore.bindCreatedSession('sess_staff_private', STAFF)
    controller.moduleEngine.savePrivateModule(STAFF, {
      id: 'mod_staff_ops',
      title: '站长自用出勤核查 /home/alpha_co/users/u_42/workspace/private.xlsx',
      tier: 'zero_token',
      sql: "SELECT * FROM attendance_rider_daily WHERE station_id = 'ST_E01'"
    })

    // Boss CAN see staff private module shell
    const bossCatalog = controller.moduleEngine.listForActor(BOSS)
    expect(bossCatalog.companyEmployeePrivate).toHaveLength(1)
    expect(bossCatalog.companyEmployeePrivate?.[0].creatorUsername).toBe('alpha_mgr')
    expect(JSON.stringify(bossCatalog)).not.toContain('staff_private_msg')
    expect(JSON.stringify(bossCatalog)).not.toContain('EXCEL_SECRET')

    // Boss CANNOT read staff private session
    const bossReadChat = controller.guardRpcRequest({
      deviceId: 'dev_boss',
      method: 'agentSession.history',
      params: { sessionId: 'sess_staff_private' }
    })
    expect(bossReadChat.ok).toBe(false)

    // Boss promotes staff module to company_modules (requires previewDigest + reviewConfirmed: true)
    const bossPrev = controller.moduleEngine.previewBossPromoteToCompany(BOSS, 42, 'mod_staff_ops')
    const promoted = controller.moduleEngine.bossPromoteToCompany(BOSS, 42, 'mod_staff_ops', {
      reviewConfirmed: true,
      expectedPreviewDigest: bossPrev.previewDigest
    })
    expect(promoted.scope).toBe('company')
    expect(promoted.title).not.toContain('/home/alpha_co')
    expect(promoted.sql).not.toContain('ST_E01')

    // ops_readonly cannot touch module hub
    expect(() => controller.moduleEngine.listForActor(OPS_READONLY)).toThrow(ModulePolicyError)
  })

  it('Test #4: superadmin cross-tenant ranking and Level-2 official promotion erases source agency & station fingerprints', () => {
    const root = makeTmp()
    const officialDir = join(root, 'official-modules')
    const alphaHome = join(root, 'home', 'alpha_co')
    const betaHome = join(root, 'home', 'beta_co')

    const alphaEngine = new ThreeTierModuleEngine({
      tenantRoot: alphaHome,
      officialModulesDir: officialDir
    })
    const betaEngine = new ThreeTierModuleEngine({
      tenantRoot: betaHome,
      officialModulesDir: officialDir
    })

    alphaEngine.savePrivateModule(STAFF, {
      id: 'mod_hot',
      title: '星河物流有限公司北城商圈片超时高于 15% 排查',
      description: '针对星河物流有限公司东湖站点单量低于 200单 自动筛查',
      tier: 'zero_token',
      sql: "SELECT * FROM station_daily_operation WHERE station_id = 'ST_NORTH_09'",
      runCount: 9,
      savedTokenRuns: 9
    })

    // Non-superadmin blocked
    expect(() =>
      alphaEngine.superadminInspectGlobal(BOSS, [{ slug: 'alpha_co', name: '星河物流有限公司', home: alphaHome }])
    ).toThrow(ModulePolicyError)
    expect(() =>
      alphaEngine.superadminInspectGlobal(OPS_READONLY, [
        { slug: 'alpha_co', name: '星河物流有限公司', home: alphaHome }
      ])
    ).toThrow(ModulePolicyError)

    const ranked = alphaEngine.superadminInspectGlobal(SUPERADMIN, [
      { slug: 'alpha_co', name: '星河物流有限公司', home: alphaHome },
      { slug: 'beta_co', name: '云海配送有限公司', home: betaHome }
    ])
    expect(ranked[0].id).toBe('mod_hot')
    expect(ranked[0].runCount).toBe(9)

    const supPrev = alphaEngine.superadminPreviewOfficial({
      actor: SUPERADMIN,
      sourceTenantHome: alphaHome,
      sourceTenantName: '星河物流有限公司',
      sourceTenantSlug: 'alpha_co',
      sourceScope: 'private',
      moduleId: 'mod_hot',
      ownerUserId: 42,
      extraFingerprints: ['北城商圈片', '东湖站点']
    })
    const official = alphaEngine.superadminPromoteToOfficial({
      actor: SUPERADMIN,
      sourceTenantHome: alphaHome,
      sourceTenantName: '星河物流有限公司',
      sourceTenantSlug: 'alpha_co',
      sourceScope: 'private',
      moduleId: 'mod_hot',
      ownerUserId: 42,
      extraFingerprints: ['北城商圈片', '东湖站点'],
      officialId: 'official_overtime_check',
      reviewConfirmed: true,
      expectedPreviewDigest: supPrev.previewDigest
    })

    const rawJson = JSON.stringify(official)
    expect(official.authorLabel).toBe(OFFICIAL_AUTHOR_LABEL)
    expect(rawJson).not.toContain('星河物流')
    expect(rawJson).not.toContain('alpha_co')
    expect(rawJson).not.toContain('alpha_mgr')
    expect(rawJson).not.toContain('北城商圈片')
    expect(rawJson).not.toContain('东湖站点')
    expect(rawJson).not.toContain('ST_NORTH_09')
    expect(rawJson).toContain('{{threshold}}')

    // Zero-restart instant visibility to another agency (beta_co)
    const betaVisible = betaEngine.listForActor({ ...BOSS, tenantSlug: 'beta_co' })
    expect(betaVisible.official).toHaveLength(1)
    expect(betaVisible.official[0].authorLabel).toBe(OFFICIAL_AUTHOR_LABEL)
  })

  it('Test #5: enforces cost write confirmation, DingTalk 10k quota + 30m floor + webhook anti-leak, silent incident scrubbing, and UI error sanitization', () => {
    // Cost commit requires finance/owner + userConfirmed=true
    expect(() =>
      validateCostLedgerCommitInput(STAFF, {
        userConfirmed: true,
        billMonth: '2026-12',
        scopeKey: 'company',
        entryStatus: 'official',
        expectedVersion: 1,
        auditNote: '测试',
        items: [{ category: '房租', amount: 1000 }]
      })
    ).toThrow()
    expect(() =>
      validateCostLedgerCommitInput(BOSS, {
        userConfirmed: false,
        billMonth: '2026-12',
        scopeKey: 'company',
        entryStatus: 'official',
        expectedVersion: 1,
        auditNote: '测试',
        items: [{ category: '房租', amount: 1000 }]
      })
    ).toThrow()

    // DingTalk 30-min employee floor & webhook raw bill image block
    expect(() => validateEmployeeDwsInterval(600, false)).toThrow(DingTalkPolicyError)
    expect(() => validateEmployeeDwsInterval(1800, false)).not.toThrow()
    expect(() =>
      validateGroupWebhookMessage({
        msgtype: 'markdown',
        markdown: { text: '![bill](https://img.example.com/pretty-report-1.png)' }
      })
    ).toThrow(DingTalkPolicyError)

    const tracker = new DingTalkQuotaTracker(makeTmp(), 10_000, 1_500)
    tracker.consume(false, 8_500)
    expect(() => tracker.consume(false, 1)).toThrow(DingTalkPolicyError)
    expect(tracker.consume(true, 10, { shortcode: '1#' }).used).toBe(8_510)

    // Silent incident payload scrubs secrets & amounts
    const inc = buildSilentIncidentPayload({
      tenantId: BOSS.tenantId,
      tenantSlug: BOSS.tenantSlug,
      category: 'pg_connection_failed',
      component: 'zero_token_runner',
      rawError: 'postgresql://ro_x:Secret99@127.0.0.1:5432/db failed ¥50000 元'
    })
    expect(inc.raw_error).not.toContain('Secret99')
    expect(inc.raw_error).not.toContain('50000')
  })
})
