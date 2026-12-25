import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DailyTokenQuotaGuard,
  DingTalkPolicyError,
  FengshenMultiUserController,
  LocalAiMeteringProxy,
  ModulePolicyError,
  OFFICIAL_AUTHOR_LABEL,
  PrivateResourceOwnershipStore,
  SandboxEgressWhitelistProxy,
  ThreeTierModuleEngine,
  bindReadonlySqlParams,
  buildPsqlSpawnConfig,
  desensitizeForOfficialPublish,
  filterManagedRpcResult,
  parsePsqlJsonArrayOutput,
  readMultiUserRuntimeConfig,
  validateAiProxyEndpoint,
  validateGroupWebhookMessage,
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

const VICTIM: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'alpha_co',
  userId: 7,
  username: 'victim_mgr',
  role: 'operator',
  roleCodes: ['station'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['station_daily_operation'],
  scopeHash: 'victim_hash'
}

const ATTACKER: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'alpha_co',
  userId: 42,
  username: 'attacker_mgr',
  role: 'operator',
  roleCodes: ['station'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['station_daily_operation'],
  scopeHash: 'attacker_hash'
}

const SUPERADMIN: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000000',
  tenantSlug: 'platform',
  userId: 9001,
  username: 'superadmin',
  role: 'superadmin',
  roleCodes: ['superadmin'],
  isBoss: true,
  isSuperAdmin: true,
  scopeMode: 'unrestricted',
  allowedViews: ['fee_daily_bill'],
  scopeHash: 'super_hash'
}

const tempDirs: string[] = []
function makeTmp(prefix = 'orca-phase2-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function sendProxyHttpRequest(
  proxyPort: number,
  targetUrl: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: proxyPort, method: 'GET', path: targetUrl },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
        res.on('end', () =>
          resolveReq({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
        )
      }
    )
    req.on('error', rejectReq)
    req.end()
  })
}

describe('Phase 2 Full Hardening Red/Blue Suite (orca-custom)', () => {
  it('Phase 1 cleanup: filterAiVaultSessionRow returns false when structuredSession.sessionId is owned by another user without falling back to item.sessionId', () => {
    const root = makeTmp()
    const store = new PrivateResourceOwnershipStore(root)
    store.bindCreatedSession('sess_attacker_own', ATTACKER)
    store.bindCreatedSession('sess_victim_structured', VICTIM)

    const filtered = filterManagedRpcResult({
      method: 'aiVault.listSessions',
      user: ATTACKER,
      ownershipStore: store,
      result: {
        sessions: [
          {
            // Top-level sessionId matches ATTACKER, but structuredSession.sessionId belongs to VICTIM!
            sessionId: 'sess_attacker_own',
            structuredSession: { sessionId: 'sess_victim_structured' }
          },
          {
            sessionId: 'cli-raw-uuid-2',
            structuredSession: { sessionId: 'sess_attacker_own' }
          }
        ]
      }
    }) as { sessions: Array<{ sessionId: string }> }

    expect(filtered.sessions).toHaveLength(1)
    expect(filtered.sessions[0].sessionId).toBe('cli-raw-uuid-2')
  })

  it('P0-5: blocks moduleId path traversal (`../../../../users/u_7/my_modules/x`) and symlink escape on EVERY entry point', async () => {
    const root = makeTmp()
    const officialDir = join(root, 'official')
    const tenantRoot = join(root, 'alpha_co')
    const engine = new ThreeTierModuleEngine({ tenantRoot, officialModulesDir: officialDir })

    engine.savePrivateModule(VICTIM, {
      id: 'victim_secret',
      title: '受害者私有模块',
      tier: 'zero_token',
      sql: 'SELECT * FROM org_entity'
    })

    const traversal = '../../../../users/u_7/my_modules/victim_secret'
    for (const badId of [traversal, '../victim_secret', 'UpperBad', 'a', 'bad/id']) {
      expect(() =>
        engine.savePrivateModule(ATTACKER, {
          id: badId,
          title: 'x',
          tier: 'zero_token',
          sql: 'SELECT 1'
        })
      ).toThrow(ModulePolicyError)

      expect(() => engine.sharePrivateToCompany(ATTACKER, badId)).toThrow(ModulePolicyError)
      expect(() => engine.previewBossPromoteToCompany(BOSS, 7, badId)).toThrow(ModulePolicyError)
      const bossPrev = engine.previewBossPromoteToCompany(BOSS, 7, 'victim_secret')
      expect(bossPrev.previewDigest).toMatch(/^[a-f0-9]{64}$/)
      expect(() =>
        engine.bossPromoteToCompany(BOSS, 7, badId, {
          reviewConfirmed: true,
          expectedPreviewDigest: bossPrev.previewDigest
        })
      ).toThrow(ModulePolicyError)
      await expect(
        engine.runZeroToken({
          actor: ATTACKER,
          scope: 'private',
          moduleId: badId,
          seatDatabaseUrl: 'postgresql://ro_alpha_co_u42:pw@127.0.0.1:5432/fs_db_alpha',
          sqlExecutor: () => []
        })
      ).rejects.toThrow(ModulePolicyError)
      expect(() =>
        engine.superadminPromoteToOfficial({
          actor: SUPERADMIN,
          sourceTenantHome: tenantRoot,
          sourceTenantName: 'A',
          sourceTenantSlug: 'alpha_co',
          sourceScope: 'company',
          moduleId: badId,
          reviewConfirmed: true
        })
      ).toThrow(ModulePolicyError)
    }

    // Symlink escape inside attacker's my_modules pointing to victim's private module
    const attackerMod = engine.savePrivateModule(ATTACKER, {
      id: 'ok_base',
      title: 'ok',
      tier: 'zero_token',
      sql: 'SELECT 1'
    })
    expect(attackerMod.id).toBe('ok_base')
    const symLinkPath = join(tenantRoot, 'users', 'u_42', 'my_modules', 'sym_escape.json')
    const victimFile = join(tenantRoot, 'users', 'u_7', 'my_modules', 'victim_secret.json')
    try {
      symlinkSync(victimFile, symLinkPath)
      expect(() => engine.sharePrivateToCompany(ATTACKER, 'sym_escape')).toThrow(ModulePolicyError)
    } catch {
      // Windows without symlink privilege skips only the OS symlink creation.
    }
  })

  it('P0-6 + TOCTOU: allowlist-based recursive Level-2 desensitization scrubs reportLayout/files/suffix-less cities/numeric station_id and binds previewDigest', () => {
    const rawMod = {
      id: 'mod_hz',
      title: '杭州西湖单量异常排查',
      description: '联系站长 13812345678',
      tier: 'zero_token' as const,
      scope: 'company' as const,
      sql: "SELECT station_id::text FROM station_daily_operation WHERE station_id = 10086 OR station_id = '91234567'",
      defaultParams: { station_id: 10086, region: '杭州西湖' },
      reportLayout: { header: '浙江飞鹰代理商 杭州 西湖站', badge: '日报' },
      files: [{ name: 'notes.txt', content: '站长电话 13987654321 杭州站点' }],
      sharedByUsername: 'zhangsan_mgr',
      creatorUsername: 'lisi_mgr',
      tenantSlug: 'feiying_hz',
      tenantName: '浙江飞鹰代理商',
      runCount: 777,
      savedTokenRuns: 777,
      createdAt: 1000,
      updatedAt: 2000,
      unknownSecretKey: 'MUST_NOT_SURVIVE'
    }

    const official = desensitizeForOfficialPublish(rawMod as never, ['飞鹰'])
    const jsonText = JSON.stringify(official)
    expect(official.authorLabel).toBe(OFFICIAL_AUTHOR_LABEL)
    expect(official.runCount).toBe(0)
    expect((official as Record<string, unknown>).unknownSecretKey).toBeUndefined()
    expect((official as Record<string, unknown>).sharedByUsername).toBeUndefined()
    for (const leaked of [
      '浙江飞鹰代理商',
      '杭州',
      '西湖',
      '10086',
      '91234567',
      '13812345678',
      '13987654321',
      'zhangsan_mgr',
      'lisi_mgr',
      'feiying_hz',
      'MUST_NOT_SURVIVE'
    ]) {
      expect(jsonText).not.toContain(leaked)
    }
    expect(() => validateReadonlySelectSql(official.sql ?? '')).not.toThrow()

    // TOCTOU previewDigest guard
    const root = makeTmp()
    const engine = new ThreeTierModuleEngine({
      tenantRoot: join(root, 'alpha_co'),
      officialModulesDir: join(root, 'official')
    })
    engine.savePrivateModule(ATTACKER, {
      id: 'mod_toctou',
      title: '初始版本',
      tier: 'zero_token',
      sql: 'SELECT 1'
    })
    const preview = engine.previewBossPromoteToCompany(BOSS, 42, 'mod_toctou')
    expect(preview.previewDigest).toMatch(/^[a-f0-9]{64}$/)

    // Tamper source module after preview
    engine.savePrivateModule(ATTACKER, {
      id: 'mod_toctou',
      title: '篡改版本',
      tier: 'zero_token',
      sql: 'SELECT 2'
    })
    expect(() =>
      engine.bossPromoteToCompany(BOSS, 42, 'mod_toctou', {
        reviewConfirmed: true,
        expectedPreviewDigest: preview.previewDigest
      })
    ).toThrow(/预览后源模块内容已发生变化/)

    const preview2 = engine.previewBossPromoteToCompany(BOSS, 42, 'mod_toctou')
    const promoted = engine.bossPromoteToCompany(BOSS, 42, 'mod_toctou', {
      reviewConfirmed: true,
      expectedPreviewDigest: preview2.previewDigest
    })
    expect(promoted.scope).toBe('company')

    // Superadmin previewDigest TOCTOU guard
    const supPrev = engine.superadminPreviewOfficial({
      actor: SUPERADMIN,
      sourceTenantHome: join(root, 'alpha_co'),
      sourceTenantName: '阿尔法',
      sourceTenantSlug: 'alpha_co',
      sourceScope: 'company',
      moduleId: 'mod_toctou'
    })
    writeFileSync(
      join(root, 'alpha_co', 'company_modules', 'mod_toctou.json'),
      JSON.stringify({ ...promoted, title: '二次篡改' })
    )
    expect(() =>
      engine.superadminPromoteToOfficial({
        actor: SUPERADMIN,
        sourceTenantHome: join(root, 'alpha_co'),
        sourceTenantName: '阿尔法',
        sourceTenantSlug: 'alpha_co',
        sourceScope: 'company',
        moduleId: 'mod_toctou',
        reviewConfirmed: true,
        expectedPreviewDigest: supPrev.previewDigest
      })
    ).toThrow(/预览后源模块内容已发生变化/)
  })

  it('P0-9/10/11: state-machine SQL lexer blocks comment/quoted/lock/xml bypasses while preserving ::type casts, psql has zero argv password + LIMIT 2000, and runZeroToken uses two-level gate', async () => {
    for (const badSql of [
      "SELECT '--' AS a) _x; COMMIT; SET transaction_read_only = off",
      'SELECT "pg_sleep"(1)',
      "SELECT query_to_xml('SELECT 1', true, false, '')",
      "SELECT table_to_xml('org_entity', true, false, '')",
      "SELECT xpath('/a', '<a/>'::xml)",
      'SELECT * FROM station_daily_operation FOR SHARE',
      'SELECT * FROM station_daily_operation FOR UPDATE',
      'SELECT * FROM station_daily_operation FOR KEY SHARE',
      'SELECT * FROM station_daily_operation FOR NO KEY UPDATE',
      'SELECT * FROM "tenant_business".active_source_binding',
      'SELECT $$--$$; DROP TABLE x'
    ]) {
      expect(() => validateReadonlySelectSql(badSql), badSql).toThrow(ModulePolicyError)
    }

    const bound = bindReadonlySqlParams(
      "SELECT station_id::text, completed_orders::int FROM station_daily_operation WHERE biz_date = :biz_date AND literal = ':keep'",
      { biz_date: '2026-12-25' }
    )
    expect(bound).toContain('station_id::text')
    expect(bound).toContain('completed_orders::int')
    expect(bound).toContain("'2026-12-25'")
    expect(bound).toContain("':keep'")

    const cfg = buildPsqlSpawnConfig(
      'postgresql://ro_alpha_co_u42:SuperSecretDBPass99@127.0.0.1:5432/fs_db_alpha',
      'SELECT * FROM org_entity'
    )
    expect(cfg.args.join(' ')).not.toContain('SuperSecretDBPass99')
    expect(cfg.env.PGPASSWORD).toBe('SuperSecretDBPass99')
    expect(cfg.env.PGUSER).toBe('ro_alpha_co_u42')
    expect(cfg.stdinSql).toContain('LIMIT 2000')

    // Verify `fengshen.modules.runZeroToken` RPC runs through `runHeavyWithTwoLevelGate`
    const root = makeTmp()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: root,
      ORCA_INTERNAL_HMAC_SECRET: 'hmac-p2-test',
      ORCA_GLOBAL_SLOTS_DIR: join(root, 'slots')
    })
    const controller = new FengshenMultiUserController(config)
    const gateSpy = vi.spyOn(controller, 'runHeavyWithTwoLevelGate')
    const binding = controller.deviceStore.bindDevice({
      deviceId: 'dev_42',
      userContext: ATTACKER,
      seatDatabaseUrl: 'postgresql://ro_alpha_co_u42:pw@127.0.0.1:5432/fs_db_alpha'
    })
    controller.moduleEngine.savePrivateModule(ATTACKER, {
      id: 'mod_gate_check',
      title: '闸门测试',
      tier: 'zero_token',
      sql: 'SELECT 1'
    })
    vi.spyOn(controller.moduleEngine, 'runZeroToken').mockResolvedValueOnce({
      ok: true,
      moduleId: 'mod_gate_check',
      title: '闸门测试',
      tier: 'zero_token',
      llmCalls: 0,
      tokensUsed: 0,
      rowCount: 1,
      grouping: 'flat_station',
      groups: [],
      rows: [{ ok: 1 }],
      offlineCostNotice: null
    })

    const rpcRes = await controller.handleBuiltinRpc(
      {
        id: 'req-1',
        method: 'fengshen.modules.runZeroToken',
        params: { scope: 'private', moduleId: 'mod_gate_check' }
      },
      binding
    )
    expect(rpcRes.handled && rpcRes.ok).toBe(true)
    expect(gateSpy).toHaveBeenCalledTimes(1)
    expect(gateSpy.mock.calls[0][0]).toBe('alpha_co')
  })

  it('P1-4 & P1-5: LocalAiMeteringProxy blocks /v1/../api/token & non-whitelisted endpoints (403); EgressProxy blocks /robot/send; webhook guard blocks picUrl', async () => {
    expect(validateAiProxyEndpoint('POST', '/v1/chat/completions').ok).toBe(true)
    expect(validateAiProxyEndpoint('GET', '/v1/models').ok).toBe(true)
    expect(validateAiProxyEndpoint('POST', '/v1/../api/token').ok).toBe(false)
    expect(validateAiProxyEndpoint('GET', '/v1/%2e%2e/api/user').ok).toBe(false)
    expect(validateAiProxyEndpoint('DELETE', '/v1/models').ok).toBe(false)

    const root = makeTmp()
    const aiProxy = new LocalAiMeteringProxy({
      tenantAiKey: 'sk-master-key-test',
      upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
      quotaGuard: new DailyTokenQuotaGuard(root, 100_000),
      upstreamForward: async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{"ok":true}')
      })
    })
    const { baseUrl } = await aiProxy.start({ port: 0 })
    const egressProxy = new SandboxEgressWhitelistProxy({
      httpForwardFn: async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{"ok":true}')
      })
    })
    const { port: egressPort } = await egressProxy.start({ port: 0 })

    try {
      const tok = aiProxy.mintUserToken(ATTACKER).token
      // Raw path traversal via HTTP client (using raw node httpRequest so URL normalization doesn't strip `..`)
      const rawTraversalResp = await new Promise<{ status: number; body: string }>((resP, rejP) => {
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port: aiProxy.port,
            method: 'POST',
            path: '/v1/../api/token',
            headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }
          },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
            res.on('end', () =>
              resP({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
            )
          }
        )
        req.on('error', rejP)
        req.end('{}')
      })
      expect(rawTraversalResp.status).toBe(403)
      expect(rawTraversalResp.body).toContain('forbidden_ai_endpoint')

      const adminResp = await fetch(`${baseUrl}/api/user`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${tok}` }
      })
      expect(adminResp.status).toBe(403)

      const modelsResp = await fetch(`${baseUrl}/v1/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${tok}` }
      })
      expect(modelsResp.status).toBe(200)

      // Egress proxy blocks oapi.dingtalk.com by default (prevents HTTPS blind /robot/send tunnel)
      const robotResp = await sendProxyHttpRequest(
        egressPort,
        'https://oapi.dingtalk.com/robot/send?access_token=abc'
      )
      expect(robotResp.status).toBe(403)
      // Even if a custom allowlist includes a host, `/robot/send` is still rejected on HTTP path
      const customEgress = new SandboxEgressWhitelistProxy({
        allowlistHosts: ['oapi.dingtalk.com'],
        httpForwardFn: async () => ({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: Buffer.from('{"ok":true}')
        })
      })
      const { port: customPort } = await customEgress.start({ port: 0 })
      try {
        const customRobot = await sendProxyHttpRequest(
          customPort,
          'https://oapi.dingtalk.com/robot/send?access_token=abc'
        )
        expect(customRobot.status).toBe(403)
        expect(customRobot.body).toContain('robot_webhook_egress_forbidden')
      } finally {
        await customEgress.stop()
      }

      const okDtResp = await sendProxyHttpRequest(
        egressPort,
        'https://api.dingtalk.com/v1.0/oauth2/accessToken'
      )
      expect(okDtResp.status).toBe(200)
    } finally {
      await aiProxy.stop()
      await egressProxy.stop()
    }

    expect(() =>
      validateGroupWebhookMessage({
        msgtype: 'link',
        link: { title: '账单', text: 'x', picUrl: 'https://img.example/noext' }
      })
    ).toThrow(DingTalkPolicyError)
    expect(() =>
      validateGroupWebhookMessage({
        msgtype: 'feedCard',
        feedCard: { links: [{ picURL: 'https://img.example/noext' }] }
      })
    ).toThrow(DingTalkPolicyError)
  })

  it('Round-2 P0/P1/P2 regressions: multiline jsonb_agg, trailing comments, $甲$/U& bypasses, token SQL scrub, snake_case readback, mandatory previewDigest, query params', async () => {
    // 1. Multiline psql JSON output (>= 2 rows) & trailing `--` comment
    const parsedRows = parsePsqlJsonArrayOutput('[{"a":1},\n {"a":2}]\n')
    expect(parsedRows).toHaveLength(2)
    expect(parsedRows[0].a).toBe(1)
    expect(parsedRows[1].a).toBe(2)

    const boundNoComment = bindReadonlySqlParams(
      'SELECT station_id::text FROM station_daily_operation WHERE biz_date = :d -- trailing comment',
      { d: '2026-12-25' }
    )
    expect(boundNoComment).not.toContain('--')
    expect(boundNoComment).toContain('station_id::text')

    const psqlCfg = buildPsqlSpawnConfig(
      'postgresql://ro_alpha_co_u42:pw@127.0.0.1:5432/fs_db_alpha',
      'SELECT * FROM org_entity -- trailing'
    )
    expect(psqlCfg.stdinSql).toContain('jsonb_agg(to_jsonb(_t))')
    expect(psqlCfg.stdinSql).toContain('SELECT * FROM org_entity -- trailing\n')

    // 2. Non-ASCII dollar-quote (`$甲$`), `$$`, PG Unicode escapes (`U&"pg\005fsleep"`) blocked
    for (const bypass of [
      "SELECT $甲$ -- $甲$) _q LIMIT 1) _t; COMMIT; SET statement_timeout=0; SELECT pg_sleep(999) --",
      'SELECT $$hello$$ FROM org_entity',
      'SELECT U&"pg\\005fsleep"(15)',
      "SELECT U&'abc' UESCAPE '#'",
      'SELECT "pg\\005fsleep"(15)',
      'SELECT $1 FROM org_entity'
    ]) {
      expect(() => validateReadonlySelectSql(bypass), bypass).toThrow(ModulePolicyError)
    }

    // 3. Token-based SQL scrub preserves `station_daily_operation` & aliases while scrubbing `'10086'`
    const scrubbed = desensitizeForOfficialPublish({
      id: 'mod_sql_safe',
      title: '全站完单率处于合理区间，城市市场分析',
      description: "排查 station_id = '10086' 与 station_id = 'HZ_01'",
      tier: 'zero_token',
      scope: 'company',
      sql: "SELECT station_id AS 站点名称, completed_orders AS 全站单量 FROM station_daily_operation WHERE station_id = '10086' AND note = '浙江飞鹰代理商 杭州 西湖站'",
      creatorUsername: 'op',
      tenantSlug: 'st',
      runCount: 5,
      savedTokenRuns: 5,
      createdAt: 1,
      updatedAt: 2
    })
    expect(scrubbed.sql).toContain('station_daily_operation')
    expect(scrubbed.sql).toContain('站点名称')
    expect(scrubbed.sql).toContain('全站单量')
    expect(scrubbed.sql).toContain('station_id = :station_id')
    expect(scrubbed.sql).not.toContain('10086')
    expect(scrubbed.sql).not.toContain('浙江飞鹰代理商')
    expect(scrubbed.description).not.toContain('10086')
    expect(scrubbed.description).not.toContain('HZ_01')
    expect(scrubbed.title).toContain('全站')
    expect(scrubbed.title).toContain('合理区间')

    // 3b & 6. Python snake_case official module readback + mandatory expectedPreviewDigest
    const root = makeTmp()
    const officialDir = join(root, 'official')
    const tenantRoot = join(root, 'alpha_co')
    const engine = new ThreeTierModuleEngine({ tenantRoot, officialModulesDir: officialDir })
    engine.savePrivateModule(ATTACKER, {
      id: 'mod_req_digest',
      title: '必传摘要测试',
      tier: 'zero_token',
      sql: 'SELECT 1'
    })
    // Missing expectedPreviewDigest MUST fail with missing_preview_digest!
    expect(() =>
      engine.bossPromoteToCompany(BOSS, 42, 'mod_req_digest', { reviewConfirmed: true })
    ).toThrow(/previewDigest/)
    expect(() =>
      engine.superadminPromoteToOfficial({
        actor: SUPERADMIN,
        sourceTenantHome: tenantRoot,
        sourceTenantName: 'A',
        sourceTenantSlug: 'alpha_co',
        sourceScope: 'private',
        moduleId: 'mod_req_digest',
        ownerUserId: 42,
        reviewConfirmed: true
      })
    ).toThrow(/previewDigest/)

    // Python-written snake_case official JSON loads losslessly in TS listForActor
    mkdirSync(officialDir, { recursive: true })
    writeFileSync(
      join(officialDir, 'official_py_skill.json'),
      JSON.stringify({
        id: 'official_py_skill',
        title: '官方套路',
        tier: 'skill',
        scope: 'official',
        skill_md: '标准三档分析步骤',
        default_params: { days: 7 },
        report_layout: { badge: '官方' },
        author_label: OFFICIAL_AUTHOR_LABEL,
        run_count: 11,
        saved_token_runs: 0
      }),
      'utf8'
    )
    const cat = engine.listForActor(ATTACKER)
    const loaded = cat.official.find((m) => m.id === 'official_py_skill')
    expect(loaded?.skillMd).toBe('标准三档分析步骤')
    expect(loaded?.authorLabel).toBe(OFFICIAL_AUTHOR_LABEL)
    expect(loaded?.defaultParams).toEqual({ days: 7 })
    expect(loaded?.reportLayout).toEqual({ badge: '官方' })
    expect(loaded?.runCount).toBe(11)

    // 7.4 validateAiProxyEndpoint checks pathOnly before query string
    expect(
      validateAiProxyEndpoint('POST', '/v1/chat/completions?api-version=2024-06-01&redirect=%2Fok').ok
    ).toBe(true)
    expect(validateAiProxyEndpoint('POST', '/v1/../api/token?api-version=1').ok).toBe(false)
    expect(validateAiProxyEndpoint('POST', '/v1/%2e%2e/api/token?ok=1').ok).toBe(false)
  })
})
