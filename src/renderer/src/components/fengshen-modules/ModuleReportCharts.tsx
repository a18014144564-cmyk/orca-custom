import React, { useState } from 'react'
import { cn } from '@/lib/class-names'
import type { UiReportSection, UiThresholdRule, UiZeroTokenDatasetResult } from './types'

const COLUMN_LABELS: Record<string, string> = {
  entity_name: '商圈片或站点',
  entity_id: '经营单元编号',
  entity_type: '经营单元类型',
  district_name: '商圈片',
  district_id: '商圈片编号',
  station_name: '站点名称',
  station_id: '站点编号',
  station_ids: '站点编号',
  city_name: '城市',
  city: '城市',
  business: '业务线',
  delivery_line: '业务线',
  source_account: '数据来源账号',
  biz_date: '日期',
  assessment_date: '考核日期',
  record_days: '记录天数',
  start_date: '起始日期',
  end_date: '截止日期',
  date_range_text: '统计区间',
  completed_orders: '有效完单',
  total_completed_orders: '累计完单',
  accepted_orders: '接单量',
  ontime_rate_pct: '准时率',
  ontime_rate: '准时率',
  cancel_rate_pct: '取消率',
  cancel_rate: '取消率',
  cancelled_orders: '取消单量',
  unsatisfied_rate_pct: '不满意率',
  unsatisfied_orders: '不满意单量',
  bad_review_rate_pct: '差评率',
  bad_review_orders: '差评单量',
  ontime_orders: '准时送达单量',
  overtime_orders: '超时单量',
  attended_rider_days: '出勤骑手人天',
  active_rider_days: '活跃骑手人天',
  attendance_rate: '出勤率',
  avg_attendance_rate_pct: '平均出勤率',
  avg_efficiency: '骑手平均单量',
  avg_orders_per_day: '日均单量',
  avg_orders_per_station_day: '站点日均单量',
  avg_overtime_seconds: '平均超时秒数',
  base_fee: '基础服务费',
  quality_fee: '质量奖扣',
  excess_fee: '超额服务费',
  total_service_fee: '服务费合计',
  billable_orders: '计费单量',
  avg_unit_fee: '平均每单服务费',
  offline_cost: '线下成本',
  offline_cost_missing: '线下成本是否缺失',
  net_profit: '预估净利',
  estimated_total: '预估合计',
  latest_eval_rating: '最新考核等级',
  latest_eval_score: '最新考核得分',
  avg_eval_score: '平均考核得分',
  risk_level: '风险等级',
  store_name: '门店名称',
  store_id: '门店编号',
  brand: '品牌',
  assessment_days: '考核天数',
  pass_days: '达标天数',
  fail_days: '未达标天数',
  ka_pass_rate_pct: 'KA 达标率',
  latest_outcome: '最新考核结果',
  entity_count: '经营单元数量',
  station_count: '站点数量',
  district_count: '商圈片数量',
  tail_risk_entity_count: '尾部风险单元数',
  eval_anomaly_count: '考核异常数',
  ka_total_records: 'KA 考核记录数'
}

export function reportChineseTitle(value: string | undefined, fallback: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  return text && /\p{Script=Han}/u.test(text) && !/[a-z]/i.test(text.replace(/\b(?:UB|KPI|KA|CSV)\b/g, ''))
    ? text
    : fallback
}

export function resolveChineseColumnLabel(key: string, columnLabels?: Record<string, string>): string {
  const fallback = Object.prototype.hasOwnProperty.call(COLUMN_LABELS, key) ? COLUMN_LABELS[key] : '业务指标'
  return reportChineseTitle(columnLabels?.[key], fallback)
}

export function reportNumber(value: unknown): number | null {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim()))) {
    return null
  }
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function reportUnit(key: string): 'percent' | 'money' | 'seconds' | 'number' {
  if (/_(pct|rate)$/.test(key)) return 'percent'
  if (/_fee$/.test(key) || ['offline_cost', 'net_profit', 'estimated_total'].includes(key)) return 'money'
  if (key.endsWith('_seconds')) return 'seconds'
  return 'number'
}

export function formatReportCellValue(key: string, value: unknown): string {
  if (value == null || value === '') {
    return key === 'offline_cost' || key === 'net_profit' ? '财务那边暂未提供' : '—'
  }
  if (key === 'business' || key === 'delivery_line') {
    if (value === 'zs') return '新专送'
    if (value === 'ub') return '原 UB'
    return '其他业务'
  }
  if (key === 'entity_type') {
    if (value === 'district') return '商圈片'
    if (value === 'station') return '站点'
    return '其他类型'
  }
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (key.endsWith('_date') && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) {
    return value.slice(0, 10)
  }
  const number = reportNumber(value)
  const unit = reportUnit(key)
  const isCount = /_(orders|count|days|records)$/.test(key)
  const isIdentifier = /_(?:id|ids|code)$/.test(key)
  if (number !== null && !isIdentifier) {
    if (unit === 'percent') return `${number.toFixed(2)}%`
    if (unit === 'money') {
      return `${number < 0 ? '-' : ''}¥${Math.abs(number).toLocaleString('zh-CN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })}`
    }
    if (unit === 'seconds') return `${number.toFixed(2)} 秒`
    if (isCount) return Math.round(number).toLocaleString('zh-CN')
    if (typeof value === 'number') return number.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  }
  if (Array.isArray(value)) return value.map((item) => formatReportCellValue(key, item)).join('、')
  return typeof value === 'object' ? '—' : String(value)
}

export function evaluateThresholdTone(
  value: unknown,
  thresholds?: UiThresholdRule[]
): UiThresholdRule['color'] | null {
  const number = reportNumber(value)
  if (number === null) return null
  for (const rule of thresholds ?? []) {
    const limit = rule.value
    if (
      (rule.op === '>=' && number >= limit) ||
      (rule.op === '<=' && number <= limit) ||
      (rule.op === '>' && number > limit) ||
      (rule.op === '<' && number < limit) ||
      (rule.op === '=' && number === limit)
    ) return rule.color
  }
  return null
}

const KPI_STATUS = {
  green: { label: '健康', color: 'bg-emerald-50 text-emerald-800' },
  yellow: { label: '关注', color: 'bg-amber-50 text-amber-800' },
  red: { label: '告警', color: 'bg-red-50 text-red-800' }
}

export const reportPanelClass = 'min-w-0 rounded-xl border border-[#ECECEC] bg-white p-4 text-[#0D0D0D]'
export const reportEmptyClass = 'rounded-xl border border-dashed border-[#ECECEC] px-4 py-8 text-center text-xs text-[#666666]'

export function ReportKpiGrid({ section, dataset, columnLabels }: {
  section: Extract<UiReportSection, { type: 'kpi' }>
  dataset?: UiZeroTokenDatasetResult
  columnLabels?: Record<string, string>
}): React.JSX.Element {
  const row = dataset?.rows[0]
  return (
    <section className={reportPanelClass}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">{reportChineseTitle(section.title, '经营概况')}</h2>
        {row?.date_range_text ? (
          <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs text-[#9A3412]">
            {formatReportCellValue('date_range_text', row.date_range_text)}
          </span>
        ) : null}
      </div>
      {row && section.cards.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 min-[380px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
          {section.cards.map((card, index) => {
            const tone = evaluateThresholdTone(row[card.field], card.thresholds)
            const status = tone ? KPI_STATUS[tone] : null
            return (
              <div key={`${card.field}-${index}`} className="min-w-0 rounded-lg border border-[#ECECEC] px-3 py-3">
                <div className="text-xs text-[#555555]">
                  {reportChineseTitle(card.title, resolveChineseColumnLabel(card.field, columnLabels))}
                </div>
                <div className="my-1 break-words text-xl font-semibold tabular-nums sm:text-2xl">
                  {formatReportCellValue(card.field, row[card.field])}
                </div>
                {status ? (
                  <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs', status.color)}>
                    <span aria-hidden className="size-1.5 rounded-full bg-current" />{status.label}
                  </span>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : <div className={reportEmptyClass}>当前筛选条件下暂无关键指标数据</div>}
    </section>
  )
}

const SERIES_COLORS = ['#EA580C', '#2563EB', '#0F766E', '#9333EA', '#A16207', '#BE185D']
const LEFT = 78
const RIGHT = 620
const TOP = 16
const BOTTOM = 193

export function ReportSvgTrendChart({ section, dataset, columnLabels }: {
  section: Extract<UiReportSection, { type: 'line' | 'bar' }>
  dataset?: UiZeroTokenDatasetResult
  columnLabels?: Record<string, string>
}): React.JSX.Element {
  const [mode, setMode] = useState(section.type)
  const [hovered, setHovered] = useState<number | null>(null)
  const [focused, setFocused] = useState<number | null>(null)
  const rows = dataset?.rows ?? []
  const series = section.yFields.map((field, index) => ({
    field,
    label: resolveChineseColumnLabel(field, columnLabels),
    color: SERIES_COLORS[index % SERIES_COLORS.length],
    values: rows.map((row) => reportNumber(row[field]))
  }))
  let min = 0
  let max = 0
  let hasValues = false
  for (const item of series) {
    for (const value of item.values) {
      if (value !== null) {
        hasValues = true
        min = Math.min(min, value)
        max = Math.max(max, value)
      }
    }
  }
  if (max === min) max = min + 1
  const slot = (RIGHT - LEFT) / Math.max(1, rows.length)
  const x = (index: number): number => LEFT + slot * (index + 0.5)
  const y = (value: number): number => BOTTOM - ((value - min) / (max - min)) * (BOTTOM - TOP)
  const title = reportChineseTitle(section.title, '数据趋势')
  const labelIndices = new Set(Array.from(
    { length: Math.min(10, rows.length) },
    (_, index) => rows.length <= 10 ? index : Math.round(index * (rows.length - 1) / 9)
  ))
  const activeIndex = hovered ?? focused
  const activeRow = activeIndex === null ? undefined : rows[activeIndex]
  const tickField = series.length > 0 && series.every((item) => reportUnit(item.field) === reportUnit(series[0].field))
    && reportUnit(series[0].field) !== 'number' ? series[0].field : ''
  const dateLabel = (row: Record<string, unknown>): string => formatReportCellValue(section.xField, row[section.xField])
  const barWidth = Math.min(28, slot * 0.76 / Math.max(1, series.length))

  return (
    <section className={reportPanelClass}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <div className="inline-flex rounded-lg border border-[#ECECEC] p-0.5" aria-label="图形样式" role="group">
          {(['line', 'bar'] as const).map((type) => (
            <button key={type} type="button" aria-pressed={mode === type} onClick={() => setMode(type)}
              className={cn('rounded-md px-2 py-1 text-xs', mode === type ? 'bg-orange-50 font-medium text-[#9A3412]' : 'text-[#555555] hover:bg-neutral-50')}>
              {type === 'line' ? '折线' : '柱状'}
            </button>
          ))}
        </div>
      </div>
      {!hasValues ? <div className={reportEmptyClass}>当前筛选区间暂无趋势数据</div> : (
        <>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#555555]">
            {series.map(({ field, label, color }) => (
              <li key={field} className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: color }} />{label}
              </li>
            ))}
          </ul>
          <div className="relative">
            <svg viewBox="0 0 640 230" className="block h-auto w-full" aria-label={title}>
              {Array.from({ length: 5 }, (_, index) => {
                const tick = min + (max - min) * index / 4
                return (
                  <g key={index} aria-hidden>
                    <line x1={LEFT} x2={RIGHT} y1={y(tick)} y2={y(tick)} stroke="#ECECEC" />
                    <text x={LEFT - 7} y={y(tick)} dy="0.32em" textAnchor="end" fill="#666666" fontSize="11">
                      {formatReportCellValue(tickField, tick)}
                    </text>
                  </g>
                )
              })}
              {activeIndex !== null && activeRow ? (
                <line aria-hidden x1={x(activeIndex)} x2={x(activeIndex)} y1={TOP} y2={BOTTOM} stroke="#FDBA74" strokeDasharray="4 3" />
              ) : null}
              {series.map(({ field, color, values }, seriesIndex) => (
                <g key={field} aria-hidden>
                  {mode === 'line' ? (
                    <path d={values.map((value, index) => value === null ? '' : `${index === 0 || values[index - 1] === null ? 'M' : 'L'}${x(index)},${y(value)}`).join(' ')}
                      fill="none" stroke={color} strokeWidth="2" />
                  ) : null}
                  {values.map((value, index) => value === null ? null : mode === 'line' ? (
                    <circle key={index} cx={x(index)} cy={y(value)} r={activeIndex === index ? 4.5 : 2.5} fill={color} />
                  ) : (
                    <rect key={index} x={x(index) + barWidth * (seriesIndex - series.length / 2)} y={Math.min(y(value), y(0))}
                      width={barWidth * 0.9} height={Math.abs(y(value) - y(0))} fill={color} rx="1" />
                  ))}
                </g>
              ))}
              {rows.map((row, index) => {
                const date = dateLabel(row)
                const shortDate = /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(5, 10) : date
                return (
                  <g key={index}>
                    {labelIndices.has(index) ? (
                      <text aria-hidden x={x(index)} y={BOTTOM + 18} textAnchor="middle" fill="#666666" fontSize="11">{shortDate}</text>
                    ) : null}
                    <rect x={LEFT + slot * index} y={TOP} width={slot} height={BOTTOM - TOP + 25} fill="transparent"
                      className="cursor-crosshair outline-none focus-visible:stroke-[#EA580C]"
                      tabIndex={0} role="img"
                      aria-label={`${date}，${series.map(({ field, label }) => `${label}：${formatReportCellValue(field, row[field])}`).join('，')}`}
                      onMouseEnter={() => setHovered(index)} onMouseLeave={() => setHovered(null)}
                      onFocus={() => setFocused(index)} onBlur={() => setFocused(null)} />
                  </g>
                )
              })}
            </svg>
            {activeRow ? (
              <div role="tooltip" className={cn('pointer-events-none absolute top-2 z-10 max-w-[90%] rounded-lg border border-[#ECECEC] bg-white px-3 py-2 text-xs shadow-md', (activeIndex ?? 0) < rows.length / 2 ? 'right-2' : 'left-2')}>
                <div className="mb-1 font-semibold">{dateLabel(activeRow)}</div>
                {series.map(({ field, label }) => (
                  <div key={field} className="tabular-nums">{label}：{formatReportCellValue(field, activeRow[field])}</div>
                ))}
              </div>
            ) : null}
          </div>
        </>
      )}
    </section>
  )
}
