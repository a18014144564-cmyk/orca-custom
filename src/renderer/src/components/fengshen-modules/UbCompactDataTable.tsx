import React, { useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, Info } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  formatReportCellValue,
  reportChineseTitle,
  reportEmptyClass,
  reportNumber,
  resolveChineseColumnLabel
} from './ModuleReportCharts'
import type { UiZeroTokenRunResult } from './types'

type ReportRow = Record<string, unknown>
type TableEntry = { key: string; row: ReportRow; name?: string; stations?: ReportRow[] }
type Sort = { column: string; direction: 'ascending' | 'descending' }

const HIDDEN_KEYS = new Set([
  'source_account', 'entity_id', 'district_id', 'station_ids', 'entity_type', 'business', 'offline_cost_missing'
])
const NAME_KEYS = new Set(['district_name', 'entity_name', 'station_name'])

function escapeCsv(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function buildUtf8BomCsv(
  rows: ReportRow[],
  columns: string[],
  columnLabels?: Record<string, string>
): string {
  const header = columns.map((col) => {
    const label = resolveChineseColumnLabel(col, columnLabels)
    return escapeCsv(/^[=+\-@]/.test(label) ? `'${label}` : label)
  })
  const body = rows.map((row) => columns.map((col) => {
    const raw = row[col]
    const formatted = formatReportCellValue(col, raw)
    const number = reportNumber(raw)
    const negativeLiteral = number !== null && number < 0 && /^-¥?\d[\d,.]*(?:%| 秒)?$/.test(formatted)
    return escapeCsv(!negativeLiteral && /^(?:\s*[=+\-@]|[\t\r\n])/.test(formatted) ? `'${formatted}` : formatted)
  }).join(','))
  return `\uFEFF${[header.join(','), ...body].join('\r\n')}`
}

function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = /\.csv$/i.test(filename) ? filename : `${filename}.csv`
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function firstText(...values: unknown[]): string | undefined {
  const value = values.find((item) => typeof item === 'string' && item.trim())
  return typeof value === 'string' ? value.trim() : undefined
}

function groupBreakdown(rows: ReportRow[]): TableEntry[] {
  const entries = rows.map((row, index): TableEntry => ({ key: String(index), row }))
  const districts = entries.filter(({ row }) => row.entity_type === 'district' && (row.business == null || row.business === 'ub'))
  for (const entry of districts) {
    entry.name = firstText(entry.row.district_name, entry.row.entity_name) ?? '商圈片'
    entry.stations = []
  }
  return entries.filter((entry) => {
    const { row } = entry
    if (row.entity_type === 'district' || (row.business != null && row.business !== 'ub')) return true
    const matches = districts.filter(({ row: district, name }) => {
      const id = district.district_id ?? district.entity_id
      const parentId = row.district_id ?? row.parent_entity_id
      const stationId = row.station_id ?? row.entity_id
      const listed = stationId != null && Array.isArray(district.station_ids)
        && district.station_ids.some((member) => String(member) === String(stationId))
      const sameDistrict = parentId != null && id != null
        ? String(parentId) === String(id)
        : listed || firstText(row.district_name, row.parent_entity_name) === name
      const city = row.city_name ?? row.city
      const districtCity = district.city_name ?? district.city
      return sameDistrict && (city == null || districtCity == null || city === districtCity)
        && (row.source_account == null || district.source_account == null || row.source_account === district.source_account)
    })
    if (matches.length !== 1) return true
    matches[0].stations?.push(row)
    return false
  })
}

const BADGE_COLORS = {
  red: 'bg-red-50 text-red-800',
  yellow: 'bg-amber-50 text-amber-800',
  green: 'bg-emerald-50 text-emerald-800'
}

function cellTone(column: string, value: unknown): keyof typeof BADGE_COLORS | null {
  if (value == null || value === '') return null
  if (column === 'risk_level') {
    return value === '高风险' ? 'red' : value === '重点关注' ? 'yellow' : value === '正常' ? 'green' : null
  }
  if (column === 'latest_outcome') return ['达标', '通过', '合格'].includes(String(value)) ? 'green' : 'red'
  const number = reportNumber(value)
  if (number === null) return null
  if (column === 'ontime_rate_pct') return number < 93 ? 'red' : number < 96 ? 'yellow' : 'green'
  if (column === 'unsatisfied_rate_pct') return number > 0.3 ? 'red' : number > 0.1 ? 'yellow' : null
  if (column === 'quality_fee') return number < 0 ? 'red' : 'green'
  return null
}

export function ReportOfflineCostNotice({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <Info className="size-3.5 shrink-0" aria-hidden />
      <span>净利测算提示：{reportChineseTitle(text, '部分站点的线下成本，财务那边暂未提供。')}</span>
    </div>
  )
}

export function UbCompactDataTable({
  result,
  rows,
  columns,
  columnLabels,
  title,
  emptyMessage = '当前筛选条件下暂无明细数据',
  hideOfflineNotice,
  exportFilename,
  freezeFirstColumn = true,
  align = 'center',
  compact = true,
  groupUbDistrictRows = true
}: {
  result: UiZeroTokenRunResult
  rows?: ReportRow[]
  columns?: string[]
  columnLabels?: Record<string, string>
  title?: string
  emptyMessage?: string
  hideOfflineNotice?: boolean
  exportFilename?: string
  freezeFirstColumn?: boolean
  align?: string
  compact?: boolean
  groupUbDistrictRows?: boolean
}): React.JSX.Element {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [sort, setSort] = useState<Sort | null>(null)
  const sourceRows = rows ?? result.rows ?? []
  const mergedLabels = { ...result.columnLabels, ...columnLabels }
  const entries = rows === undefined && result.grouping === 'ub_district_expandable' && result.groups?.length
    ? result.groups.map((group, index): TableEntry => ({
      key: String(index),
      row: {
        ...(group.summary ?? group.stations[0]),
        entity_name: group.districtName,
        district_name: group.districtName,
        station_name: group.districtName
      },
      name: group.districtName,
      stations: group.stations
    }))
    : groupUbDistrictRows ? groupBreakdown(sourceRows) : sourceRows.map((row, index): TableEntry => ({ key: String(index), row }))
  const inferred = Object.keys(sourceRows[0] ?? entries[0]?.row ?? {}).filter((key) => !HIDDEN_KEYS.has(key))
  const defaultFirst = inferred.find((key) => NAME_KEYS.has(key))
  const shown = columns?.length ? columns : defaultFirst ? [defaultFirst, ...inferred.filter((col) => col !== defaultFirst)] : inferred
  const hasRows = entries.length > 0 && shown.length > 0
  const safeTitle = title ? reportChineseTitle(title, '业务明细') : undefined
  const groupColumn = shown.find((col) => NAME_KEYS.has(col)) ?? shown[0]
  const activeSort = sort && shown.includes(sort.column) ? sort : null
  const missing = (value: unknown): boolean => value == null || value === ''
  const numericSort = activeSort && !NAME_KEYS.has(activeSort.column) && !/_(?:id|ids|code)$/.test(activeSort.column)
    && entries.every((entry) => [entry.row, ...(entry.stations ?? [])].every((row) => {
      const value = row[activeSort.column]
      return missing(value) || reportNumber(value) !== null
    }))
  const compare = (a: ReportRow, b: ReportRow): number => {
    if (!activeSort) return 0
    const { column, direction } = activeSort
    const left = a[column]
    const right = b[column]
    if (missing(left) || missing(right)) return Number(missing(left)) - Number(missing(right))
    const comparison = numericSort
      ? Number(left) - Number(right)
      : formatReportCellValue(column, left).localeCompare(formatReportCellValue(column, right), 'zh-CN')
    return direction === 'ascending' ? comparison : -comparison
  }
  const ordered = activeSort ? [...entries].sort((a, b) => compare(a.row, b.row)) : entries
  const stationsFor = (entry: TableEntry): ReportRow[] => {
    const stations = entry.stations ?? []
    return activeSort ? [...stations].sort(compare) : stations
  }
  const toggleSort = (column: string): void => {
    setSort((previous) => previous?.column !== column ? { column, direction: 'ascending' }
      : previous.direction === 'ascending' ? { column, direction: 'descending' } : null)
  }
  const padding = compact ? 'px-3 py-1.5' : 'px-4 py-3'
  const alignment = align === 'left' ? 'text-left' : align === 'right' ? 'text-right' : 'text-center'
  const stationLabel = (station: ReportRow, index: number): string => firstText(station.station_name, station.entity_name) ?? `站队 ${index + 1}`
  const withGroupName = (row: ReportRow, name?: string): ReportRow => name && NAME_KEYS.has(groupColumn) ? { ...row, [groupColumn]: name } : row
  const exportRows = (): ReportRow[] => ordered.flatMap((entry) => [
    withGroupName(entry.row, entry.name),
    ...stationsFor(entry).map((station, index) => withGroupName(station, stationLabel(station, index)))
  ])
  const renderRow = (row: ReportRow, key: string, entry?: TableEntry, stationName?: string): React.JSX.Element => (
    <tr key={key} className={cn('border-b border-[#ECECEC] last:border-b-0', stationName ? 'bg-[#FAFAFA]' : 'bg-white')}>
      {shown.map((col, index) => {
        const isGroupColumn = col === groupColumn
        const name = isGroupColumn && NAME_KEYS.has(col) ? entry?.name ?? stationName : undefined
        const text = formatReportCellValue(col, name ?? row[col])
        const tone = cellTone(col, row[col])
        const isOpen = entry ? Boolean(expanded[entry.key]) : false
        const Icon = isOpen ? ChevronDown : ChevronRight
        return (
          <td key={col} className={cn('whitespace-nowrap tabular-nums', padding, alignment,
            index === 0 && freezeFirstColumn && 'sticky left-0 z-10 border-r border-[#ECECEC] bg-inherit font-medium')}>
            {isGroupColumn && entry?.stations?.length ? (
              <button type="button" aria-expanded={isOpen} onClick={() => setExpanded((prev) => ({ ...prev, [entry.key]: !isOpen }))}
                className="inline-flex items-center gap-1 rounded px-1 hover:bg-orange-50 focus-visible:outline-[#EA580C]">
                <Icon className="size-3.5 text-[#EA580C]" aria-hidden />
                {entry.name ?? text} <span className="text-[#666666]">（{entry.stations.length}站）</span>
              </button>
            ) : isGroupColumn && stationName ? (
              <span>└ {stationName}{NAME_KEYS.has(col) ? '' : ` · ${text}`}</span>
            ) : tone ? (
              <span className={cn('rounded-full px-2 py-0.5 font-medium', BADGE_COLORS[tone])}>{text}</span>
            ) : text}
            {isGroupColumn && entry?.stations?.length && !NAME_KEYS.has(col) ? <span className="ml-2">{text}</span> : null}
          </td>
        )
      })}
    </tr>
  )

  return (
    <section className="min-w-0 space-y-2.5 text-[#0D0D0D]">
      {result.offlineCostNotice && !hideOfflineNotice ? <ReportOfflineCostNotice text={result.offlineCostNotice} /> : null}
      {safeTitle || hasRows ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {safeTitle ? <h2 className="text-sm font-semibold">{safeTitle}</h2> : null}
          {hasRows ? (
            <button type="button" className="ml-auto rounded-md border border-[#ECECEC] bg-white px-3 py-1.5 text-xs font-medium hover:bg-orange-50"
              onClick={() => downloadCsv(buildUtf8BomCsv(exportRows(), shown, mergedLabels), exportFilename ?? safeTitle ?? '报表明细')}>
              导出表格
            </button>
          ) : null}
        </div>
      ) : null}
      {hasRows ? (
        <div className="w-full overflow-x-auto rounded-lg border border-[#ECECEC] bg-white">
          <table aria-label={safeTitle} className="w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr className="bg-[#F8F8F8]">
                {shown.map((col, index) => {
                  const direction = activeSort?.column === col ? activeSort.direction : 'none'
                  const Icon = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown
                  return (
                    <th key={col} scope="col" aria-sort={direction} className={cn('whitespace-nowrap border-b border-[#ECECEC]', padding, alignment,
                      index === 0 && freezeFirstColumn && 'sticky left-0 z-10 min-w-[128px] border-r bg-inherit')}>
                      <button type="button" onClick={() => toggleSort(col)} className="inline-flex items-center gap-1 rounded font-semibold hover:text-[#C2410C] focus-visible:outline-[#EA580C]">
                        {resolveChineseColumnLabel(col, mergedLabels)}
                        <Icon className={cn('size-3', direction === 'none' ? 'text-[#777777]' : 'text-[#C2410C]')} aria-hidden />
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {ordered.map((entry) => (
                <React.Fragment key={entry.key}>
                  {renderRow(entry.row, entry.key, entry)}
                  {expanded[entry.key] ? stationsFor(entry).map((station, index) => renderRow(
                    station, `${entry.key}-${index}`, undefined, stationLabel(station, index)
                  )) : null}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className={reportEmptyClass}>{reportChineseTitle(emptyMessage, '当前筛选条件下暂无明细数据')}</div>}
    </section>
  )
}
