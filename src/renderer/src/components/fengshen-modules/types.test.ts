import { describe, expect, it } from 'vitest'
import { resolveGuanlanCoBranding } from './GuanlanBrand'
import { resolveFriendlySeatDisplay } from './ManagedSidebarNav'
import { groupChatSessionsByRecency } from './managed-chat-store'
import {
  buildBossPromoteConfirmPayload,
  buildCronExpressionFromPreset,
  DEFAULT_DINGTALK_CAPABILITIES,
  formatScheduleLabel,
  resolveDataSyncBadgeState,
  sanitizeUiErrorMessage
} from './types'

it('lists all five DingTalk capabilities in display order with distinct, friendly copy', () => {
  expect(DEFAULT_DINGTALK_CAPABILITIES.map(({ id }) => id)).toEqual([
    'im',
    'contact',
    'todo',
    'oa',
    'drive'
  ])
  expect(new Set(DEFAULT_DINGTALK_CAPABILITIES.map(({ hint }) => hint)).size).toBe(5)
  for (const { label, hint } of DEFAULT_DINGTALK_CAPABILITIES) {
    expect(hint.trim()).not.toBe('')
    expect(`${label} ${hint}`).not.toMatch(
      /扫码绑定后启用|dws|OAuth|Device[\s_-]+Flow|接口用量|90%\s*水位|配额/i
    )
  }
})

describe('resolveFriendlySeatDisplay', () => {
  it.each(['jiuteng', 'admin_01', '12345'])(
    'does not display the account identifier %s',
    (username) => {
      const memberSeat = { label: '经营成员', roleTag: '成员席位', avatarChar: '经' }
      expect(resolveFriendlySeatDisplay({ username })).toEqual(memberSeat)
      expect(resolveFriendlySeatDisplay({ username, displayName: username })).toEqual(memberSeat)
    }
  )

  it('prefers the trimmed Chinese display name and retains the seat role', () => {
    expect(
      resolveFriendlySeatDisplay({ username: 'admin_01', displayName: '  王小明  ', role: 'ops' })
    ).toEqual({
      label: '王小明',
      roleTag: '运营席位',
      avatarChar: '王'
    })
  })

  it('uses a Chinese role label and a single-character avatar', () => {
    const owner = { label: '老板', roleTag: '企业主', avatarChar: '老' }
    expect(resolveFriendlySeatDisplay({ role: 'owner' })).toEqual(owner)
    expect(resolveFriendlySeatDisplay({ is_boss: true, role: 'finance' })).toEqual(owner)
    expect(resolveFriendlySeatDisplay({ role: 'finance' })).toEqual({
      label: '财务',
      roleTag: '财务席位',
      avatarChar: '财'
    })
    expect(resolveFriendlySeatDisplay({ role: 'station_manager' })).toEqual({
      label: '站长',
      roleTag: '站点管理',
      avatarChar: '站'
    })
    expect(resolveFriendlySeatDisplay({ role: 'member' })).toEqual({
      label: '经营成员',
      roleTag: '成员席位',
      avatarChar: '经'
    })
  })
})

describe('groupChatSessionsByRecency', () => {
  const today = new Date(2026, 0, 1).getTime()
  const yesterday = new Date(2025, 11, 31).getTime()
  const now = new Date(2026, 0, 1, 12).getTime()

  it('groups at local midnight and sorts newest first without disturbing ties', () => {
    const todayStart = { id: 'today-start', createdAt: today }
    const todayLater = { id: 'today-later', createdAt: now }
    const sameTime = { id: 'same-time', createdAt: now }
    const yesterdayStart = { id: 'yesterday-start', createdAt: yesterday }
    const yesterdayEnd = { id: 'yesterday-end', createdAt: today - 1 }
    const earlier = { id: 'earlier', createdAt: yesterday - 1 }
    const input = [todayStart, yesterdayStart, earlier, todayLater, sameTime, yesterdayEnd]
    expect(groupChatSessionsByRecency(input, now)).toEqual([
      { key: 'today', label: '今天', items: [todayLater, sameTime, todayStart] },
      { key: 'yesterday', label: '昨天', items: [yesterdayEnd, yesterdayStart] },
      { key: 'earlier', label: '更早', items: [earlier] }
    ])
    expect(input).toEqual([todayStart, yesterdayStart, earlier, todayLater, sameTime, yesterdayEnd])
  })

  it('omits empty groups', () => {
    const session = { createdAt: yesterday }
    expect(groupChatSessionsByRecency([session], now)).toEqual([
      { key: 'yesterday', label: '昨天', items: [session] }
    ])
    expect(groupChatSessionsByRecency([], now)).toEqual([])
  })
})

describe('resolveDataSyncBadgeState', () => {
  it('defaults to a normal status and honors a safe path and trimmed sync label', () => {
    expect(resolveDataSyncBadgeState({})).toEqual({
      tone: 'normal',
      label: '数据已更新',
      detail: '经营数据与老风神同步中，点击可前往查看同步记录',
      actionHref: '/updates',
      actionLabel: '查看采集状态'
    })
    expect(
      resolveDataSyncBadgeState({
        collectUrl: '/updates?tab=sync#latest',
        lastSyncLabel: '  刚刚更新  '
      })
    ).toMatchObject({
      label: '刚刚更新',
      actionHref: '/updates?tab=sync#latest'
    })
  })

  it('warns about expired and paused collection with the renewal entry point', () => {
    expect(resolveDataSyncBadgeState({ collectStatus: 'expired' })).toMatchObject({
      tone: 'warning',
      label: '登录已过期，去老风神续签',
      actionHref: '/hosted/viewer',
      actionLabel: '前往老风神续签'
    })
    expect(
      resolveDataSyncBadgeState({ collectStatus: 'paused', collectUrl: '/hosted/viewer?tab=sync' })
    ).toMatchObject({
      tone: 'warning',
      label: '数据采集已暂停，去老风神查看',
      actionHref: '/hosted/viewer?tab=sync',
      actionLabel: '前往老风神续签'
    })
  })

  it.each(['//evil.com', 'javascript:alert(1)', '/\\evil.com', '/\t/evil.com', '/updates\u007f'])(
    'rejects unsafe collection path %j',
    (collectUrl) => {
      expect(resolveDataSyncBadgeState({ collectUrl }).actionHref).toBe('/updates')
      expect(resolveDataSyncBadgeState({ collectUrl, collectStatus: 'expired' }).actionHref).toBe(
        '/hosted/viewer'
      )
    }
  )
})

describe('sanitizeUiErrorMessage', () => {
  it('blocks raw SQL, internal schema/table names, connection URLs, and stack traces', () => {
    expect(
      sanitizeUiErrorMessage('ERROR: permission denied for relation tenant_ai_views.fee_daily_bill')
    ).toBe('系统正在处理中，请稍后重试。')
    expect(sanitizeUiErrorMessage('SELECT * FROM seat_u42.station_daily_operation failed')).toBe(
      '系统正在处理中，请稍后重试。'
    )
    expect(sanitizeUiErrorMessage('TypeError: cannot read properties at foo.ts:12')).toBe(
      '系统正在处理中，请稍后重试。'
    )
    expect(sanitizeUiErrorMessage('postgresql://ro_u42:secret@127.0.0.1:5432/db')).toBe(
      '系统正在处理中，请稍后重试。'
    )
  })

  it('preserves concise friendly Chinese messages', () => {
    expect(sanitizeUiErrorMessage('财务那边暂未提供')).toBe('财务那边暂未提供')
    expect(sanitizeUiErrorMessage('当前账号密码不正确。')).toBe('当前账号密码不正确。')
  })

  it('buildBossPromoteConfirmPayload requires a valid 64-hex previewDigest', () => {
    const validHex = 'a'.repeat(64)
    expect(
      buildBossPromoteConfirmPayload({
        targetUserId: 42,
        moduleId: 'mod_demo',
        title: '演示模块',
        tier: 'zero_token',
        previewDigest: validHex
      })
    ).toEqual({
      targetUserId: 42,
      moduleId: 'mod_demo',
      reviewConfirmed: true,
      expectedPreviewDigest: validHex
    })
    expect(() =>
      buildBossPromoteConfirmPayload({
        targetUserId: 42,
        moduleId: 'mod_demo',
        title: '演示模块',
        tier: 'zero_token',
        previewDigest: ''
      })
    ).toThrow(/预览摘要/)
  })
})

describe('resolveGuanlanCoBranding', () => {
  it('formats default product branding when tenantName is absent or generic', () => {
    expect(resolveGuanlanCoBranding(undefined)).toEqual({
      brandTitle: '观澜 · 经营参谋',
      companyShort: null,
      tenantSubtitle: '企业专属 AI 决策参谋室',
      documentTitle: '观澜 · 经营参谋',
      heroHeadline: '观澜 · 经营参谋'
    })
    expect(resolveGuanlanCoBranding('风神经营参谋').companyShort).toBeNull()
  })

  it('combines Guanlan product brand with tenant enterprise name without duplicating suffix', () => {
    expect(resolveGuanlanCoBranding('九腾经营参谋')).toEqual({
      brandTitle: '观澜 · 经营参谋',
      companyShort: '九腾',
      tenantSubtitle: '九腾 · 专属参谋室',
      documentTitle: '观澜 · 九腾经营参谋',
      heroHeadline: '九腾 · 观澜 · 经营参谋'
    })
    expect(resolveGuanlanCoBranding('九腾集团')).toEqual({
      brandTitle: '观澜 · 经营参谋',
      companyShort: '九腾集团',
      tenantSubtitle: '九腾集团 · 专属参谋室',
      documentTitle: '观澜 · 九腾集团经营参谋',
      heroHeadline: '九腾集团 · 观澜 · 经营参谋'
    })
  })
})

describe('buildCronExpressionFromPreset', () => {
  it('converts daily and workday visual times to 5-field cron expressions', () => {
    expect(
      buildCronExpressionFromPreset({
        mode: 'zero_token',
        frequency: 'daily',
        time: '08:30',
        intervalMinutes: 60
      })
    ).toBe('30 8 * * *')
    expect(
      buildCronExpressionFromPreset({
        mode: 'zero_token',
        frequency: 'workday',
        time: '09:00',
        intervalMinutes: 60
      })
    ).toBe('0 9 * * 1-5')
  })

  it('locks DingTalk sync interval schedules to working hours (08:00-21:00)', () => {
    const preset = {
      mode: 'dws_poll' as const,
      frequency: 'interval' as const,
      time: '09:00',
      intervalMinutes: 30
    }
    expect(buildCronExpressionFromPreset(preset)).toBe('*/30 8-20 * * *')
    expect(formatScheduleLabel(preset)).toBe('工作时段（08:00–21:00）每 30 分钟')
    expect(buildCronExpressionFromPreset({ ...preset, intervalMinutes: 120 })).toBe(
      '0 8-20/2 * * *'
    )
  })
})
