import { createHmac } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DingTalkBroadcastError,
  DingTalkBroadcastService,
  buildSignedDingTalkRobotUrl,
  computeDingTalkRobotSignature,
  mapDingTalkRobotError,
  maskDingTalkWebhook,
  stripBroadcastHiddenMarkers,
  truncateBroadcastBody,
  validateDingTalkRobotWebhook,
  type DingTalkRobotFetchFn
} from './dingtalk-broadcast'
import { evaluateEgressTarget } from './egress-whitelist-proxy'
import { FengshenMultiUserController } from './hooks'
import { lookupManagedRpcPolicy } from './rpc-policy-whitelist'
import {
  readMultiUserRuntimeConfig,
  type FengshenUserContext,
  type PersistedDeviceBinding
} from './types'

const VALID_TOKEN = 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6'
const VALID_WEBHOOK = `https://oapi.dingtalk.com/robot/send?access_token=${VALID_TOKEN}`
const VALID_SECRET = 'SEC9f8e7d6c5b4a3210fedcba9876543210'

const BOSS_USER: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'demo_co',
  userId: 12,
  username: 'boss_li',
  displayName: '李总',
  role: 'owner',
  roleCodes: ['owner'],
  isBoss: true,
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: ['fee_daily_bill'],
  scopeHash: 'boss-scope'
}

const STAFF_USER: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'demo_co',
  userId: 25,
  username: 'station_wang',
  displayName: '王站长',
  role: 'operator',
  roleCodes: ['station_manager'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['fee_daily_bill'],
  scopeHash: 'staff-scope'
}

const OPS_USER: FengshenUserContext = {
  tenantId: '00000000-0000-0000-0000-000000000001',
  tenantSlug: 'demo_co',
  userId: 99,
  username: 'ops_audit',
  displayName: '巡检员',
  role: 'ops_readonly',
  roleCodes: ['ops_readonly'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: [],
  scopeHash: 'ops-scope'
}

const tempDirs: string[] = []

function makeTempTenantRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-dt-broadcast-'))
  tempDirs.push(dir)
  return dir
}

function makeBinding(user: FengshenUserContext): PersistedDeviceBinding {
  return {
    deviceId: `dev_${user.userId}`,
    boundAt: Date.now(),
    lastSeenAt: Date.now(),
    userContext: user
  }
}

function okFetch(): ReturnType<typeof vi.fn<DingTalkRobotFetchFn>> {
  return vi.fn<DingTalkRobotFetchFn>().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ errcode: 0, errmsg: 'ok' })
  })
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('DingTalk robot webhook SSRF protection & HMAC-SHA256 signing', () => {
  it('accepts only canonical https://oapi.dingtalk.com/robot/send?access_token=... URLs', () => {
    const valid = validateDingTalkRobotWebhook(`${VALID_WEBHOOK}&extra=ignored`)
    expect(valid.canonicalUrl).toBe(VALID_WEBHOOK)
    expect(valid.accessToken).toBe(VALID_TOKEN)

    const badUrls = [
      '',
      'not-a-url',
      `http://oapi.dingtalk.com/robot/send?access_token=${VALID_TOKEN}`,
      `https://127.0.0.1/robot/send?access_token=${VALID_TOKEN}`,
      `https://169.254.169.254/robot/send?access_token=${VALID_TOKEN}`,
      `https://10.0.0.1/robot/send?access_token=${VALID_TOKEN}`,
      `https://oapi.dingtalk.com.evil.com/robot/send?access_token=${VALID_TOKEN}`,
      `https://fake-oapi.dingtalk.com/robot/send?access_token=${VALID_TOKEN}`,
      `https://oapi.dingtalk.com:8443/robot/send?access_token=${VALID_TOKEN}`,
      `https://user:pass@oapi.dingtalk.com/robot/send?access_token=${VALID_TOKEN}`,
      `https://oapi.dingtalk.com/robot/send/other?access_token=${VALID_TOKEN}`,
      `https://oapi.dingtalk.com/v1/robot/send?access_token=${VALID_TOKEN}`,
      'https://oapi.dingtalk.com/robot/send',
      'https://oapi.dingtalk.com/robot/send?access_token=short'
    ]
    for (const url of badUrls) {
      expect(() => validateDingTalkRobotWebhook(url), `should reject ${url}`).toThrow(
        DingTalkBroadcastError
      )
    }
  })

  it('preserves P1-4 sandbox egress block on oapi.dingtalk.com', () => {
    const decision = evaluateEgressTarget('oapi.dingtalk.com', 443)
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toBe('host_not_in_allowlist')
  })

  it('computes official DingTalk HMAC-SHA256 signature accurately', () => {
    const ts = 1798672800000
    const expectedBase64 = createHmac('sha256', VALID_SECRET)
      .update(`${ts}\n${VALID_SECRET}`, 'utf8')
      .digest('base64')
    const expectedEncoded = encodeURIComponent(expectedBase64)

    expect(computeDingTalkRobotSignature(VALID_SECRET, ts)).toBe(expectedEncoded)
    expect(buildSignedDingTalkRobotUrl(VALID_WEBHOOK, VALID_SECRET, ts)).toBe(
      `${VALID_WEBHOOK}&timestamp=${ts}&sign=${expectedEncoded}`
    )
  })

  it('masks access_token cleanly in webhook summary', () => {
    const masked = maskDingTalkWebhook(VALID_WEBHOOK)
    expect(masked).toBe('https://oapi.dingtalk.com/robot/send?access_token=a1b2****o5p6')
    expect(masked).not.toContain(VALID_TOKEN)
  })
})

describe('DingTalkBroadcastService persistence, RBAC, masking & error mapping', () => {
  it('persists channels atomically with 0600 permissions and never exposes secret or full token', () => {
    const root = makeTempTenantRoot()
    const service = new DingTalkBroadcastService(root, { fetchFn: okFetch() })

    const created = service.createChannel(BOSS_USER, {
      name: '核心管理群',
      webhookUrl: VALID_WEBHOOK,
      secret: VALID_SECRET,
      remark: '早报同步'
    })
    expect(created.ok).toBe(true)
    expect(created.channel.hasSecret).toBe(true)
    expect(created.channel.webhookMasked).toContain('a1b2****o5p6')
    expect(JSON.stringify(created)).not.toContain(VALID_SECRET)
    expect(JSON.stringify(created)).not.toContain(VALID_TOKEN)

    if (process.platform !== 'win32') {
      const mode = statSync(service.storagePath).mode & 0o777
      expect(mode).toBe(0o600)
    }
    const leftovers = readdirSync(root).filter((f) => f.includes('.tmp.'))
    expect(leftovers).toEqual([])

    // Update leaving secret blank preserves original secret
    const updated = service.updateChannel(BOSS_USER, {
      id: created.channel.id,
      name: '华东核心管理群',
      secret: ''
    })
    expect(updated.channel.name).toBe('华东核心管理群')
    expect(updated.channel.hasSecret).toBe(true)
    expect(JSON.stringify(service.listChannels())).not.toContain(VALID_SECRET)
    expect(JSON.stringify(service.listChannels())).not.toContain(VALID_TOKEN)
  })

  it('enforces boss-only RBAC on create/update/delete/test while allowing member read & confirmed send', async () => {
    const root = makeTempTenantRoot()
    const fetchMock = okFetch()
    const service = new DingTalkBroadcastService(root, {
      fetchFn: fetchMock,
      nowFn: () => 1798672800000
    })

    for (const nonBoss of [STAFF_USER, OPS_USER]) {
      expect(() =>
        service.createChannel(nonBoss, {
          name: '非法群',
          webhookUrl: VALID_WEBHOOK,
          secret: VALID_SECRET
        })
      ).toThrow(/仅企业老板/)
    }

    const { channel } = service.createChannel(BOSS_USER, {
      name: '运营播报群',
      webhookUrl: VALID_WEBHOOK,
      secret: VALID_SECRET
    })

    expect(() => service.updateChannel(STAFF_USER, { id: channel.id, name: '改名' })).toThrow(
      /仅企业老板/
    )
    expect(() => service.deleteChannel(STAFF_USER, channel.id)).toThrow(/仅企业老板/)
    await expect(service.testChannel(STAFF_USER, channel.id)).rejects.toThrow(/仅企业老板/)

    // Staff can list channels
    expect(service.listChannels().channels).toHaveLength(1)

    // Staff manual send requires confirmed === true
    await expect(
      service.sendManualBroadcast(STAFF_USER, {
        channelId: channel.id,
        title: '今日速览',
        content: '各站完单达标 98.2%',
        confirmed: false
      })
    ).rejects.toThrow(/人工确认/)

    // Ops readonly cannot send manual broadcast
    await expect(
      service.sendManualBroadcast(OPS_USER, {
        channelId: channel.id,
        title: '今日速览',
        content: '各站完单达标 98.2%',
        confirmed: true
      })
    ).rejects.toThrow(/运维巡检账号无权/)

    // Confirmed send succeeds with redirect: 'error' and signed URL
    const sent = await service.sendManualBroadcast(STAFF_USER, {
      channelId: channel.id,
      title: '今日速览',
      content: '各站完单达标 98.2%\n<!-- guanlan-next-reply: 查看超时站点 -->',
      confirmed: true
    })
    expect(sent.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [calledUrl, calledInit] = fetchMock.mock.calls[0]!
    expect(calledUrl).toContain('&timestamp=1798672800000&sign=')
    expect(calledInit.redirect).toBe('error')
    expect(calledInit.body).not.toContain('guanlan-next-reply')

    const logs = service.listLogs().logs
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({
      source: 'manual',
      triggerLabel: '王站长',
      channelName: '运营播报群',
      ok: true
    })
  })

  it('maps DingTalk error codes and network/timeout failures into plain Chinese without leaking secrets', async () => {
    expect(mapDingTalkRobotError(310000, 'sign not match').code).toBe('dingtalk_sign_mismatch')
    expect(mapDingTalkRobotError(310000, 'sign not match').message).toContain('加签密钥不匹配')
    expect(mapDingTalkRobotError(310000, 'keywords not in content').code).toBe(
      'dingtalk_keyword_mismatch'
    )
    expect(mapDingTalkRobotError(300001, 'invalid token').code).toBe('dingtalk_webhook_invalid')
    expect(mapDingTalkRobotError(130101, 'rate limit').code).toBe('dingtalk_rate_limited')

    const root = makeTempTenantRoot()
    const failFetch = vi
      .fn<DingTalkRobotFetchFn>()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ errcode: 310000, errmsg: 'sign not match' })
      })
      .mockRejectedValueOnce(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))
      .mockRejectedValueOnce(new Error(`failed connecting to ${VALID_WEBHOOK} ${VALID_SECRET}`))

    const service = new DingTalkBroadcastService(root, { fetchFn: failFetch })
    const { channel } = service.createChannel(BOSS_USER, {
      name: '告警群',
      webhookUrl: VALID_WEBHOOK,
      secret: VALID_SECRET
    })

    const r1 = await service.testChannel(BOSS_USER, channel.id)
    expect(r1.ok).toBe(false)
    expect(r1.errorCode).toBe('dingtalk_sign_mismatch')
    expect(r1.message).toContain('加签密钥不匹配')

    const r2 = await service.testChannel(BOSS_USER, channel.id)
    expect(r2.ok).toBe(false)
    expect(r2.errorCode).toBe('dingtalk_timeout')
    expect(r2.message).toContain('超时')

    const r3 = await service.testChannel(BOSS_USER, channel.id)
    expect(r3.ok).toBe(false)
    expect(r3.errorCode).toBe('dingtalk_network_error')
    expect(r3.message).not.toContain(VALID_TOKEN)
    expect(r3.message).not.toContain(VALID_SECRET)
    expect(JSON.stringify(service.listLogs())).not.toContain(VALID_TOKEN)
    expect(JSON.stringify(service.listLogs())).not.toContain(VALID_SECRET)
  })
})

describe('Cron auto-broadcast hook & FengshenMultiUserController RPC integration', () => {
  it('strips hidden markers, truncates oversized text, isolates per-channel failures, and keeps legacy empty jobs zero-op', async () => {
    const cleaned = stripBroadcastHiddenMarkers(
      '昨日完单 12,340 单。\n:::visual\n{"type":"bar"}\n:::\n<!-- guanlan-next-reply: 展开看荣巷站 -->'
    )
    expect(cleaned).toBe('昨日完单 12,340 单。')
    expect(truncateBroadcastBody('甲'.repeat(5000), 300)).toContain('正文较长，已截断')

    const root = makeTempTenantRoot()
    const fetchMock = vi
      .fn<DingTalkRobotFetchFn>()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ errcode: 310000, errmsg: 'sign not match' })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ errcode: 0, errmsg: 'ok' })
      })

    const service = new DingTalkBroadcastService(root, { fetchFn: fetchMock })
    const chDisabled = service.createChannel(BOSS_USER, {
      name: '已停用群',
      webhookUrl: VALID_WEBHOOK,
      secret: VALID_SECRET,
      enabled: false
    }).channel
    const chFailing = service.createChannel(BOSS_USER, {
      name: '密钥错误群',
      webhookUrl: VALID_WEBHOOK,
      secret: VALID_SECRET,
      enabled: true
    }).channel
    const chHealthy = service.createChannel(BOSS_USER, {
      name: '正常接收群',
      webhookUrl: VALID_WEBHOOK,
      secret: VALID_SECRET,
      enabled: true
    }).channel

    // Legacy job without broadcastChannelIds -> zero-op
    const emptySummary = await service.executeCronBroadcastHook({
      jobName: '旧版早报',
      rawContent: '仅观澜内查看'
    })
    expect(emptySummary).toEqual({
      attempted: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      results: []
    })

    // Multi-group job: disabled skipped, failing isolated, healthy still succeeds
    const summary = await service.executeCronBroadcastHook({
      jobName: '早 8 点经营日盘速览',
      rawContent: '各站昨日达成率 99.1%。\n<!-- guanlan-next-reply: 核查缺勤骑手 -->',
      broadcastChannelIds: [chDisabled.id, chFailing.id, chHealthy.id, 'missing_id']
    })
    expect(summary.attempted).toBe(2)
    expect(summary.succeeded).toBe(1)
    expect(summary.failed).toBe(1)
    expect(summary.skipped).toBe(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]![1].body).not.toContain('guanlan-next-reply')
    expect(fetchMock.mock.calls[1]![1].body).toContain('早 8 点经营日盘速览')

    const logs = service.listLogs().logs
    expect(logs.map((l) => [l.source, l.channelName, l.ok])).toEqual([
      ['cron', '正常接收群', true],
      ['cron', '密钥错误群', false]
    ])
  })

  it('whitelists and dispatches all fengshen.dingtalkBroadcast.* RPCs through FengshenMultiUserController', async () => {
    const methods = [
      'fengshen.dingtalkBroadcast.list',
      'fengshen.dingtalkBroadcast.create',
      'fengshen.dingtalkBroadcast.update',
      'fengshen.dingtalkBroadcast.delete',
      'fengshen.dingtalkBroadcast.test',
      'fengshen.dingtalkBroadcast.send',
      'fengshen.dingtalkBroadcast.logs',
      'fengshen.dingtalkBroadcast.dispatchCron'
    ]
    for (const method of methods) {
      expect(lookupManagedRpcPolicy(method)).toEqual({ kind: 'fengshen_custom' })
    }

    const root = makeTempTenantRoot()
    const fetchMock = okFetch()
    const config = readMultiUserRuntimeConfig({
      ORCA_TENANT_ROOT: root,
      ORCA_GLOBAL_SLOTS_DIR: join(root, 'slots')
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true }),
      dingtalkBroadcastFetch: fetchMock
    })

    const bossBinding = makeBinding(BOSS_USER)
    const staffBinding = makeBinding(STAFF_USER)

    const createRes = await controller.handleBuiltinRpc(
      {
        id: '1',
        method: 'fengshen.dingtalkBroadcast.create',
        params: {
          name: '总部经营播报群',
          webhookUrl: VALID_WEBHOOK,
          secret: VALID_SECRET,
          remark: '每日早报'
        }
      },
      bossBinding
    )
    expect(createRes.handled && createRes.ok).toBe(true)
    if (!createRes.handled || !createRes.ok) {
      throw new Error('Expected create RPC to succeed')
    }
    const createdObj =
      createRes.result && typeof createRes.result === 'object' ? createRes.result : null
    const createdChannel =
      createdObj && 'channel' in createdObj && createdObj.channel && typeof createdObj.channel === 'object'
        ? createdObj.channel
        : null
    const channelId =
      createdChannel && 'id' in createdChannel && typeof createdChannel.id === 'string'
        ? createdChannel.id
        : ''
    expect(channelId).toBeTruthy()

    // Register cron job with broadcastChannelIds in ManagedCronJobGuard
    controller.cronGuard.registerJob({
      jobId: 'cron_daily_morning',
      ownerUserId: BOSS_USER.userId,
      tenantId: BOSS_USER.tenantId,
      cronExpr: '0 8 * * *',
      broadcastChannelIds: [channelId]
    })

    const cronRes = await controller.dispatchCronBroadcast({
      jobId: 'cron_daily_morning',
      jobName: '早 8 点经营日盘速览',
      rawContent: '全盘达成 102%<!-- guanlan-next-reply: 看站点明细 -->'
    })
    expect(cronRes.succeeded).toBe(1)

    // Staff cannot delete channel
    const staffDel = await controller.handleBuiltinRpc(
      { id: '2', method: 'fengshen.dingtalkBroadcast.delete', params: { id: channelId } },
      staffBinding
    )
    expect(staffDel.handled && !staffDel.ok).toBe(true)
    if (staffDel.handled && !staffDel.ok) {
      expect(staffDel.code).toBe('broadcast_manage_forbidden')
    }

    // Staff can read logs
    const logsRes = await controller.handleBuiltinRpc(
      { id: '3', method: 'fengshen.dingtalkBroadcast.logs', params: {} },
      staffBinding
    )
    expect(logsRes.handled && logsRes.ok).toBe(true)
  })
})
