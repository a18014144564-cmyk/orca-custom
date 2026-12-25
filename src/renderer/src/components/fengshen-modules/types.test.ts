import { describe, expect, it } from 'vitest'
import { sanitizeUiErrorMessage } from './types'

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
})
