import React from 'react'
import { ArrowLeft, Info, MessageSquare, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { resolveTemplateSourceLabel } from './ModuleDirectoryView'
import { ReportKpiGrid, ReportSvgTrendChart, reportChineseTitle, reportPanelClass } from './ModuleReportCharts'
import { ReportOfflineCostNotice, UbCompactDataTable } from './UbCompactDataTable'
import {
  getModuleReportFilterKeys,
  sanitizeModuleRunParams,
  type UiModuleFilterOptions,
  type UiModuleItem,
  type UiReportSection,
  type UiZeroTokenRunResult
} from './types'

export type ModuleReportPageProps = {
  module?: UiModuleItem | null
  title: string
  badgeLabel?: string
  result: UiZeroTokenRunResult | null
  loading: boolean
  error: string | null
  backLabel?: string
  onBack: () => void
  onRerun?: () => void
  onBringToChat: () => void
  filterOptions?: UiModuleFilterOptions | null
  loadingFilterOptions?: boolean
  activeParams?: Record<string, unknown>
  onApplyParams?: (params: Record<string, unknown>) => void
}

const DATE_PRESETS = [
  { label: '默认', days: null },
  { label: '近7天', days: 7 },
  { label: '近30天', days: 30 },
  { label: '本月', days: 0 }
]
const BUSINESS_OPTIONS = [{ value: 'zs', label: '新专送' }, { value: 'ub', label: '原 UB' }]
const filterControl = 'h-7 rounded-md border border-[#ECECEC] bg-white px-2 text-xs focus-visible:outline-[#EA580C]'

function localDate(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((item) => String(item).padStart(2, '0')).join('-')
}

function datePreset(days: number | null, today: Date): [string | null, string | null] {
  if (days === null) return [null, null]
  const start = new Date(today.getTime())
  start.setDate(days === 0 ? 1 : today.getDate() - days + 1)
  return [localDate(start), localDate(today)]
}

function ReportFilters({ module, keys, filterOptions, loadingFilterOptions, activeParams, onApplyParams }: {
  module?: UiModuleItem | null
  keys: ReturnType<typeof getModuleReportFilterKeys>
  filterOptions?: UiModuleFilterOptions | null
  loadingFilterOptions?: boolean
  activeParams: Record<string, unknown>
  onApplyParams: (params: Record<string, unknown>) => void
}): React.JSX.Element {
  const { start, end, city, business } = keys
  const apply = (changes: Record<string, unknown>): void => onApplyParams(sanitizeModuleRunParams(module, { ...activeParams, ...changes }))
  const valueFor = (key: string): string => typeof activeParams[key] === 'string' ? activeParams[key] as string : ''
  const today = new Date()
  const businessOptions = filterOptions?.deliveryLines?.length
    ? BUSINESS_OPTIONS.filter(({ value }) => filterOptions.deliveryLines.includes(value))
    : BUSINESS_OPTIONS
  const filterButton = (selected: boolean): string => cn(filterControl, selected ? 'border-orange-200 bg-orange-50 font-medium text-[#9A3412]' : 'hover:bg-neutral-50')

  return (
    <div role="group" aria-label="报表筛选" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[#ECECEC] bg-white px-3 py-2.5">
      {start || end ? (
        <div role="group" aria-label="筛选日期" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium">日期</span>
          {DATE_PRESETS.map(({ label, days }) => {
            const [from, to] = datePreset(days, today)
            const selected = (!start || valueFor(start) === (from ?? '')) && (!end || valueFor(end) === (to ?? ''))
            return (
              <button key={label} type="button" aria-pressed={selected} className={filterButton(selected)}
                onClick={() => apply({ ...(start ? { [start]: from } : {}), ...(end ? { [end]: to } : {}) })}>
                {label}
              </button>
            )
          })}
          {start ? <input type="date" aria-label="开始日期" className={filterControl} value={valueFor(start)} onChange={(event) => apply({ [start]: event.target.value || null })} /> : null}
          {start && end ? <span className="text-xs text-[#666666]">至</span> : null}
          {end ? <input type="date" aria-label="结束日期" className={filterControl} value={valueFor(end)} onChange={(event) => apply({ [end]: event.target.value || null })} /> : null}
        </div>
      ) : null}
      {city ? (
        <label className="flex items-center gap-1.5 text-xs font-medium">
          城市
          <select aria-label="筛选城市" aria-busy={loadingFilterOptions || undefined} className={filterControl} value={valueFor(city)} onChange={(event) => apply({ [city]: event.target.value || null })}>
            <option value="">全部城市</option>
            {(filterOptions?.cities ?? []).map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      ) : null}
      {business ? (
        <div role="group" aria-label="筛选业务线" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium">业务线</span>
          <button type="button" aria-pressed={!BUSINESS_OPTIONS.some(({ value }) => value === valueFor(business))}
            className={filterButton(!BUSINESS_OPTIONS.some(({ value }) => value === valueFor(business)))} onClick={() => apply({ [business]: null })}>
            全部
          </button>
          {businessOptions.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={valueFor(business) === value} className={filterButton(valueFor(business) === value)} onClick={() => apply({ [business]: value })}>
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

type TrendSection = Extract<UiReportSection, { type: 'line' | 'bar' }>

function isTrend(section: UiReportSection): section is TrendSection {
  return section.type === 'line' || section.type === 'bar'
}

function ReportCanvas({ module, result, sections, datasets }: {
  module?: UiModuleItem | null
  result: UiZeroTokenRunResult
  sections: UiReportSection[]
  datasets: NonNullable<UiZeroTokenRunResult['datasets']>
}): React.JSX.Element {
  const columnLabels = { ...module?.columnLabels, ...result.columnLabels }
  const blocks: React.ReactNode[] = []
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    if (isTrend(section)) {
      const start = index
      const charts = [section]
      let next = sections[index + 1]
      while (next && isTrend(next)) {
        charts.push(next)
        index += 1
        next = sections[index + 1]
      }
      blocks.push(
        <div key={start} className={cn('grid grid-cols-1 gap-3', charts.length > 1 && 'lg:grid-cols-2')}>
          {charts.map((chart, chartIndex) => <ReportSvgTrendChart key={chartIndex} section={chart} dataset={datasets[chart.dataset]} columnLabels={columnLabels} />)}
        </div>
      )
    } else if (section.type === 'kpi') {
      blocks.push(<ReportKpiGrid key={index} section={section} dataset={datasets[section.dataset]} columnLabels={columnLabels} />)
    } else if (section.type === 'note') {
      blocks.push(
        <aside key={index} className="rounded-xl border border-[#ECECEC] bg-[#FAFAFA] px-4 py-3 text-xs text-[#555555]">
          {section.title ? <h2 className="mb-1 font-semibold text-[#0D0D0D]">{reportChineseTitle(section.title, '看板说明')}</h2> : null}
          <p className="whitespace-pre-line leading-relaxed">{reportChineseTitle(section.text, '请结合实际经营情况查看下方数据。')}</p>
        </aside>
      )
    } else if (section.type === 'table') {
      const dataset = datasets[section.dataset]
      const tableTitle = reportChineseTitle(section.title, '业务明细')
      blocks.push(
        <div key={index} className={reportPanelClass}>
          <UbCompactDataTable result={result} rows={dataset?.rows ?? []} columns={section.columns ?? dataset?.columns}
            columnLabels={columnLabels} title={tableTitle} hideOfflineNotice exportFilename={tableTitle}
            freezeFirstColumn={section.freezeFirstColumn} align={section.align} compact={section.compact}
            groupUbDistrictRows={section.groupUbDistrictRows}
            emptyMessage={section.dataset === 'ka_detail' ? '当前筛选条件下暂无 KA 门店考核记录' : undefined} />
        </div>
      )
    }
  }
  return (
    <div className="space-y-3">
      {result.offlineCostNotice ? <ReportOfflineCostNotice text={result.offlineCostNotice} /> : null}
      {blocks}
    </div>
  )
}

export function ModuleReportPage({
  module,
  title,
  badgeLabel,
  result,
  loading,
  error,
  backLabel = '返回模板广场',
  onBack,
  onRerun,
  onBringToChat,
  filterOptions,
  loadingFilterOptions,
  activeParams = {},
  onApplyParams
}: ModuleReportPageProps): React.JSX.Element {
  const sourceLabel = module ? resolveTemplateSourceLabel(module) : '本公司'
  const keys = getModuleReportFilterKeys(module)
  const applyFilters = Object.values(keys).some(Boolean) ? onApplyParams : undefined
  const refresh = applyFilters ? () => applyFilters(sanitizeModuleRunParams(module, activeParams)) : onRerun
  const refreshLabel = applyFilters ? '刷新数据' : '重新查询'
  const sections = module?.reportLayout?.sections

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-white px-4 py-5 text-[#0D0D0D] sm:px-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECECEC] pb-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2.5 text-xs font-medium" onClick={onBack}>
              <ArrowLeft className="size-3.5" />
              <span>{backLabel}</span>
            </Button>
            <span className="text-[#666666]" aria-hidden>|</span>
            <h1 className="truncate text-base font-bold tracking-tight">{reportChineseTitle(title, '经营报表')}</h1>
            <span className="rounded bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-[#9A3412]">
              {badgeLabel ?? `即时报表 · ${sourceLabel}`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {refresh ? (
              <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 text-xs" disabled={loading} onClick={refresh}>
                <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
                <span>{loading ? '查询中…' : refreshLabel}</span>
              </Button>
            ) : null}
            <Button type="button" size="sm" className="h-7 gap-1.5 bg-[#18181B] text-xs text-white hover:bg-[#272523]" onClick={onBringToChat} disabled={Boolean(applyFilters) && loading}>
              <MessageSquare className="size-3" />
              <span>带入参谋对话分析</span>
            </Button>
          </div>
        </header>

        {applyFilters ? <ReportFilters module={module} keys={keys} filterOptions={filterOptions} loadingFilterOptions={loadingFilterOptions} activeParams={activeParams} onApplyParams={applyFilters} /> : null}
        {error ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            {reportChineseTitle(error, '暂时无法获取报表，请检查筛选条件后重试。')}
          </div>
        ) : null}
        {loading && !result ? (
          <div role="status" className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#ECECEC] px-4 py-16 text-xs text-[#666666]">
            <RefreshCw className="size-4 animate-spin text-[#EA580C]" />
            <span>正在汇总所辖商圈与站点最新数据…</span>
          </div>
        ) : result?.datasets && sections?.length ? (
          <ReportCanvas module={module} result={result} sections={sections} datasets={result.datasets} />
        ) : result ? (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#666666]">
              <span>
                共 <strong className="text-[#0D0D0D]">{result.rowCount}</strong> 条记录 ·{' '}
                {result.grouping === 'ub_district_expandable'
                  ? '原 UB 商圈片支持点击展开子站队，新专送站点平铺展示'
                  : '首列已冻结，支持横向滚动'}
              </span>
              {result.offlineCostNotice ? (
                <span className="inline-flex items-center gap-1 text-amber-800">
                  <Info className="size-3.5" />
                  <span>部分站点缺线下成本</span>
                </span>
              ) : null}
            </div>
            <UbCompactDataTable result={result} columnLabels={module?.columnLabels} />
          </section>
        ) : (
          <div className="rounded-xl border border-dashed border-[#ECECEC] px-4 py-12 text-center text-xs text-[#666666]">
            暂无可展示的数据，点击右上角「{refreshLabel}」获取最新结果。
          </div>
        )}
      </div>
    </div>
  )
}
