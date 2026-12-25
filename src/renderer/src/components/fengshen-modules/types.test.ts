import { describe, expect, it } from 'vitest'
import { resolveGuanlanCoBranding } from './GuanlanBrand'
import { buildBossPromoteConfirmPayload, sanitizeUiErrorMessage } from './types'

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
