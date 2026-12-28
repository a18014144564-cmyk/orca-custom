// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FengshenModulesPage from './FengshenModulesPage'
import { ModuleReportPage } from './ModuleReportPage'
import { evaluateThresholdTone, formatReportCellValue } from './ModuleReportCharts'
import { buildUtf8BomCsv, UbCompactDataTable } from './UbCompactDataTable'
import type { UiModuleItem, UiZeroTokenDatasetResult, UiZeroTokenRunResult } from './types'

const { rpc, startChat } = vi.hoisted(() => ({ rpc: vi.fn(), startChat: vi.fn() }))
vi.mock('./fengshen-rpc-client', () => ({ callFengshenRpc: rpc }))
vi.mock('./managed-chat-store', () => ({ startNewManagedAdvisorChat: startChat }))
vi.mock('./ModuleDetailCreatePage', () => ({ ModuleDetailCreatePage: () => null }))
vi.mock('./ModulePromotionReviewPage', () => ({ ModulePromotionReviewPage: () => null }))
vi.mock('./ModuleDirectoryView', () => ({
  resolveTemplateSourceLabel: () => '观澜官方精选',
  ModuleDirectoryView: ({ officialModules, onRunReport }: {
    officialModules: UiModuleItem[]
    onRunReport: (module: UiModuleItem) => void
  }) => (
    <div>{officialModules.map((module) => (
      <button key={module.id} type="button" onClick={() => onRunReport(module)}>{module.title}</button>
    ))}</div>
  )
}))

const legacy: UiModuleItem = {
  id: 'legacy', title: '历史站点报表', tier: 'zero_token', scope: 'official',
  sql: 'SELECT 1', runCount: 0, savedTokenRuns: 0
}
const official: UiModuleItem = {
  id: 'official', title: '经营质量看板', tier: 'zero_token', scope: 'official',
  runCount: 0, savedTokenRuns: 0,
  queries: { summary: 'SELECT 1', trend: 'SELECT 2', breakdown: 'SELECT 3', ka_detail: 'SELECT 4' },
  paramsSchema: { properties: {
    start_date: { format: 'date' }, end_date: { format: 'date' },
    city: { type: 'string' }, delivery_line: { enum: ['zs', 'ub'] }, source_account: { type: 'string' }
  } },
  defaultParams: { start_date: '', end_date: null, city: null, delivery_line: null, source_account: '数据来源甲', unknown: 42 },
  reportLayout: { sections: [
    { type: 'kpi', title: '经营总览', dataset: 'summary', cards: [
      { field: 'completed_orders', title: '完单总量', thresholds: [{ op: '>=', value: 1000, color: 'green' }] },
      { field: 'ontime_rate_pct', title: '平均准时率', thresholds: [{ op: '<', value: 96, color: 'yellow' }] },
      { field: 'total_service_fee', title: '服务费总额', thresholds: [{ op: '<', value: 0, color: 'red' }] }
    ] },
    { type: 'note', title: '看数说明', text: '不同业务线请分别比较。' },
    { type: 'line', title: '完单走势', dataset: 'trend', xField: 'biz_date', yFields: ['completed_orders', 'accepted_orders'] },
    { type: 'bar', title: '服务费走势', dataset: 'trend', xField: 'biz_date', yFields: ['total_service_fee'] },
    { type: 'table', title: '经营与财务明细', dataset: 'breakdown', columns: ['entity_name', 'completed_orders', 'risk_level', 'offline_cost'], groupUbDistrictRows: true },
    { type: 'table', title: 'KA 门店考核', dataset: 'ka_detail', columns: ['store_name', 'latest_outcome'] }
  ] }
}

function dataset(rows: Record<string, unknown>[], columns = Object.keys(rows[0] ?? {})): UiZeroTokenDatasetResult {
  return { rows, columns, rowCount: rows.length, truncated: false }
}

const legacyResult: UiZeroTokenRunResult = {
  moduleId: legacy.id, title: legacy.title, llmCalls: 0, tokensUsed: 0, rowCount: 1,
  grouping: 'flat_station', groups: [], rows: [{ station_name: '南门站', station_id: '001', completed_orders: 1234 }],
  offlineCostNotice: null
}
const report: UiZeroTokenRunResult = {
  ...legacyResult,
  moduleId: official.id, title: official.title, rowCount: 4, rows: [], offlineCostNotice: '部分站点线下成本尚未补齐。',
  columnLabels: { accepted_orders: '接单总量', completed_orders: 'completed_orders', entity_name: '经营单元' },
  datasets: {
    summary: dataset([{ date_range_text: '六月统计', completed_orders: 12345, ontime_rate_pct: 95.5, total_service_fee: -1234.56 }]),
    trend: dataset(Array.from({ length: 12 }, (_, index) => ({
      biz_date: `2026-06-${String(index + 1).padStart(2, '0')}`, completed_orders: 1234 + index,
      accepted_orders: 1250 + index, total_service_fee: -12.5 - index
    }))),
    breakdown: dataset([
      { entity_name: '湖滨商圈', entity_type: 'district', business: 'ub', completed_orders: 200, risk_level: '高风险', offline_cost: null },
      { entity_name: '湖滨站队', entity_type: 'station', business: 'ub', district_name: '湖滨商圈', completed_orders: 10, risk_level: '正常', offline_cost: 20 },
      { entity_name: '北门站', entity_type: 'station', business: 'zs', completed_orders: '30', risk_level: '正常', offline_cost: 0 },
      { entity_name: '东门站', entity_type: 'station', business: 'zs', completed_orders: '120', risk_level: '重点关注', offline_cost: 5 }
    ]),
    ka_detail: dataset([], ['store_name', 'latest_outcome'])
  }
}

const hasRpc = (method: string): unknown[][] => rpc.mock.calls.filter(([name]) => name === method)
const runCalls = (): unknown[][] => hasRpc('fengshen.modules.runZeroToken')

beforeEach(() => {
  rpc.mockReset()
  startChat.mockReset()
  rpc.mockImplementation(async (method: string, payload: { moduleId?: string }) => {
    if (method === 'fengshen.modules.list') return { official: [official, legacy] }
    if (method === 'fengshen.modules.filterOptions') return { ok: true, cities: ['杭州', '宁波'], deliveryLines: ['ub', 'zs'], sourceAccounts: [] }
    if (method === 'fengshen.modules.runZeroToken') return payload.moduleId === official.id ? report : legacyResult
    throw new Error('未约定的调用')
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function enterOfficialReport(): Promise<void> {
  render(<FengshenModulesPage />)
  fireEvent.click(await screen.findByRole('button', { name: official.title }))
  await screen.findByRole('heading', { name: '经营总览' })
}

function renderCanvas(module = official, result = report): ReturnType<typeof render> {
  return render(<ModuleReportPage module={module} title={module.title} result={result} loading={false} error={null}
    onBack={vi.fn()} onBringToChat={vi.fn()} />)
}

describe('模块报表画布', () => {
  it('只透传声明的筛选键，按本地日期查询且用空值恢复默认，并缓存选项', async () => {
    vi.setSystemTime(new Date(2026, 5, 18, 12))
    await enterOfficialReport()
    expect(hasRpc('fengshen.modules.filterOptions')).toHaveLength(1)
    const params: Record<string, string | null> = {
      start_date: null, end_date: null, city: null, delivery_line: null, source_account: '数据来源甲'
    }
    const expectLatest = (): void => {
      expect(runCalls().at(-1)?.[1]).toEqual({ scope: 'official', moduleId: official.id, params })
    }
    expectLatest()
    for (const [name, date] of [['近7天', '2026-06-12'], ['近30天', '2026-05-20'], ['本月', '2026-06-01']]) {
      fireEvent.click(screen.getByRole('button', { name }))
      params.start_date = date
      params.end_date = '2026-06-18'
      expectLatest()
      await screen.findByRole('heading', { name: '经营总览' })
    }
    fireEvent.change(screen.getByLabelText('筛选城市'), { target: { value: '杭州' } })
    params.city = '杭州'
    expectLatest()
    for (const [name, value] of [['原 UB', 'ub'], ['新专送', 'zs']]) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}$`) }))
      params.delivery_line = value
      expectLatest()
    }
    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-06-10' } })
    params.start_date = '2026-06-10'
    expectLatest()
    fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-06-16' } })
    params.end_date = '2026-06-16'
    expectLatest()
    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '' } })
    params.start_date = null
    expectLatest()
    fireEvent.click(screen.getByRole('button', { name: '默认' }))
    params.end_date = null
    expectLatest()
    fireEvent.change(screen.getByLabelText('筛选城市'), { target: { value: '' } })
    params.city = null
    expectLatest()
    fireEvent.click(screen.getByRole('button', { name: /^全部$/ }))
    params.delivery_line = null
    expectLatest()
    const count = runCalls().length
    fireEvent.click(await screen.findByRole('button', { name: '刷新数据' }))
    expect(runCalls()).toHaveLength(count + 1)
    expectLatest()
    fireEvent.click(screen.getByRole('button', { name: '返回模板广场' }))
    fireEvent.click(await screen.findByRole('button', { name: official.title }))
    await screen.findByRole('heading', { name: '经营总览' })
    expect(hasRpc('fengshen.modules.filterOptions')).toHaveLength(1)
    expectLatest()
  })

  it('筛选选项请求失败时仍立即显示报表', async () => {
    const fallback = rpc.getMockImplementation()!
    rpc.mockImplementation((method, ...args) => method === 'fengshen.modules.filterOptions'
      ? Promise.reject(new Error('筛选选项暂不可用'))
      : fallback(method, ...args))
    await enterOfficialReport()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['全部城市'])
    expect(runCalls()).toHaveLength(1)
  })

  it('只展示授权业务线，未取到城市时仍能查数', () => {
    const apply = vi.fn()
    render(<ModuleReportPage module={official} title={official.title} result={report} loading={false} error={null}
      filterOptions={{ ok: true, cities: [], deliveryLines: ['ub'], sourceAccounts: [] }} onApplyParams={apply}
      activeParams={{ unexpected: '不应发送', start_date: '' }} onBack={vi.fn()} onBringToChat={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '新专送' })).toBeNull()
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['全部城市'])
    fireEvent.click(screen.getByRole('button', { name: '原 UB' }))
    expect(apply).toHaveBeenLastCalledWith({ start_date: null, delivery_line: 'ub' })
  })

  it('顺序渲染概览、说明、相邻图表及明细，且不泄漏底层列名', () => {
    const { container } = renderCanvas()
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      '经营总览', '看数说明', '完单走势', '服务费走势', '经营与财务明细', 'KA 门店考核'
    ])
    for (const label of ['六月统计', '12,345', '95.50%', '-¥1,234.56', '健康', '关注', '告警']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    expect(screen.getAllByText(/部分站点线下成本尚未补齐/)).toHaveLength(1)
    const line = screen.getByRole('heading', { name: '完单走势' }).closest('section')!
    const bar = screen.getByRole('heading', { name: '服务费走势' }).closest('section')!
    expect(line.parentElement).toBe(bar.parentElement)
    expect(line.parentElement?.className).toContain('lg:grid-cols-2')
    const chart = line.querySelector('svg[viewBox="0 0 640 230"]')!
    expect(chart.querySelectorAll('path')).toHaveLength(2)
    expect(Array.from(chart.querySelectorAll('text')).filter((item) => /^06-\d\d$/.test(item.textContent ?? ''))).toHaveLength(10)
    const firstDay = within(line).getByRole('img', { name: /^2026-06-01，/ })
    fireEvent.mouseEnter(firstDay)
    expect(screen.getByRole('tooltip').textContent).toBe('2026-06-01有效完单：1,234接单总量：1,250')
    fireEvent.mouseLeave(firstDay)
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.focus(firstDay)
    expect(screen.getByRole('tooltip')).toBeTruthy()
    fireEvent.blur(firstDay)
    fireEvent.click(within(line).getByRole('button', { name: '柱状' }))
    expect(within(line).getByRole('button', { name: '柱状' }).getAttribute('aria-pressed')).toBe('true')
    expect(chart.querySelectorAll('path')).toHaveLength(0)
    expect(chart.querySelectorAll('rect[rx="1"]')).toHaveLength(24)
    fireEvent.click(within(line).getByRole('button', { name: '折线' }))
    expect(chart.querySelectorAll('path')).toHaveLength(2)
    expect(screen.getByRole('table', { name: '经营与财务明细' })).toBeTruthy()
    expect(screen.getByText('当前筛选条件下暂无 KA 门店考核记录')).toBeTruthy()
    expect(container.textContent).not.toMatch(/completed_orders|ontime_rate_pct|fee_daily_bill|total_service_fee|entity_name|biz_date|station_id|\b(?:zs|district)\b/)
  })

  it('在指定数据集缺失时展示各区块的中文空态', () => {
    renderCanvas(official, { ...report, datasets: {} })
    expect(screen.getByText('当前筛选条件下暂无关键指标数据')).toBeTruthy()
    expect(screen.getAllByText('当前筛选区间暂无趋势数据')).toHaveLength(2)
    expect(screen.getByText('当前筛选条件下暂无明细数据')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('按数字循环排序并展开商圈片，保留风险徽章与缺失成本提示', () => {
    renderCanvas()
    const table = screen.getByRole('table', { name: '经营与财务明细' })
    const nameOrder = (): string[] => within(table).getAllByRole('row').slice(1)
      .map((row) => within(row).getAllByRole('cell')[0].textContent ?? '')
    expect(screen.queryByText(/湖滨站队/)).toBeNull()
    const district = within(table).getByRole('button', { name: /湖滨商圈/ })
    fireEvent.click(district)
    expect(district.getAttribute('aria-expanded')).toBe('true')
    expect(within(table).getByText('└ 湖滨站队')).toBeTruthy()
    fireEvent.click(district)
    expect(screen.queryByText(/湖滨站队/)).toBeNull()
    expect(within(table).getByText('高风险').className).toContain('bg-red-50')
    expect(within(table).getByText('重点关注').className).toContain('bg-amber-50')
    expect(within(table).getByText('正常').className).toContain('bg-emerald-50')
    expect(within(table).getByText('财务那边暂未提供')).toBeTruthy()
    const sort = within(table).getByRole('button', { name: '有效完单' })
    fireEvent.click(sort)
    expect(sort.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
    expect(nameOrder()).toEqual(['北门站', '东门站', expect.stringContaining('湖滨商圈')])
    fireEvent.click(sort)
    expect(sort.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    expect(nameOrder()).toEqual([expect.stringContaining('湖滨商圈'), '东门站', '北门站'])
    fireEvent.click(sort)
    expect(sort.closest('th')?.getAttribute('aria-sort')).toBe('none')
    expect(nameOrder()).toEqual([expect.stringContaining('湖滨商圈'), '北门站', '东门站'])
    expect(screen.getByRole('button', { name: '导出表格' })).toBeTruthy()
  })

  it('导出带中文表头和安全引号的表格，负数金额保留原样', () => {
    const csv = buildUtf8BomCsv([
      { entity_name: '甲,"乙"\n丙', total_service_fee: -1234.56, station_id: '001', misc: ' =1+1' },
      { entity_name: '-门店', misc: '@名称' }
    ], ['entity_name', 'total_service_fee', 'station_id', 'misc'], { misc: 'misc' })
    expect(csv).toBe('\uFEFF商圈片或站点,服务费合计,站点编号,业务指标\r\n"甲,""乙""\n丙","-¥1,234.56",001,\' =1+1\r\n\'-门店,—,—,\'@名称')
    expect(formatReportCellValue('business', 'zs')).toBe('新专送')
    expect(formatReportCellValue('entity_type', 'district')).toBe('商圈片')
    expect(evaluateThresholdTone(null, [{ op: '=', value: 0, color: 'red' }])).toBeNull()
    expect(evaluateThresholdTone(5, [{ op: '=', value: 5, color: 'yellow' }, { op: '<=', value: 10, color: 'green' }])).toBe('yellow')
  })

  it('兼容历史商圈片结果和没有新增属性的单语句报表', async () => {
    const { unmount } = render(<UbCompactDataTable result={{ ...legacyResult, grouping: 'ub_district_expandable', groups: [{
      districtName: '老商圈片', business: 'ub', summary: { completed_orders: 1234 }, stations: legacyResult.rows
    }] }} />)
    fireEvent.click(screen.getByRole('button', { name: /老商圈片/ }))
    expect(screen.getByText('└ 南门站')).toBeTruthy()
    unmount()
    render(<FengshenModulesPage />)
    fireEvent.click(await screen.findByRole('button', { name: legacy.title }))
    expect(await screen.findByText('南门站')).toBeTruthy()
    expect(screen.getByRole('button', { name: '重新查询' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: '报表筛选' })).toBeNull()
    expect(runCalls().at(-1)?.[1]).toEqual({ scope: 'official', moduleId: legacy.id, params: {} })
  })

  it('将当前筛选区间、业务线、城市及关键指标摘要带入参谋对话', async () => {
    vi.setSystemTime(new Date(2026, 5, 18, 12))
    await enterOfficialReport()
    fireEvent.click(screen.getByRole('button', { name: '本月' }))
    fireEvent.change(screen.getByLabelText('筛选城市'), { target: { value: '杭州' } })
    fireEvent.click(screen.getByRole('button', { name: '原 UB' }))
    await screen.findByRole('heading', { name: '经营总览' })
    fireEvent.click(screen.getByRole('button', { name: '带入参谋对话分析' }))
    expect(startChat).toHaveBeenCalledWith({ title: official.title, prompt: expect.stringContaining('2026-06-01 至 2026-06-18；城市：杭州；业务线：原 UB') })
    expect(startChat.mock.calls[0][0].prompt).toContain('关键指标摘要：完单总量：12,345；平均准时率：95.50%；服务费总额：-¥1,234.56')
  })
})
