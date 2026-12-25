import React, { useState } from 'react'
import { ChevronDown, ChevronRight, Info } from 'lucide-react'
import type { UiZeroTokenRunResult } from './types'

const COLUMN_LABELS: Record<string, string> = {
  entity_name: '商圈片 / 站点',
  station_id: '站点编号',
  station_name: '站点名称',
  district_name: '商圈片',
  city_name: '城市',
  biz_date: '日期',
  record_days: '记录天数',
  start_date: '起始日期',
  end_date: '截止日期',
  completed_orders: '有效完单',
  total_completed_orders: '累计完单',
  accepted_orders: '接单量',
  attendance_rate: '出勤率(%)',
  ontime_rate: '准时率(%)',
  total_service_fee: '服务费合计(元)',
  offline_cost: '线下成本(元)',
  net_profit: '预估净利(元)'
}

const HIDDEN_KEYS = new Set([
  'source_account',
  'entity_id',
  'district_id',
  'station_ids',
  'entity_type',
  'business',
  'offline_cost_missing'
])

function formatCell(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') {
    if (key === 'offline_cost' || key === 'net_profit') {
      return '财务那边暂未提供'
    }
    return '—'
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value.toLocaleString('zh-CN') : value.toFixed(2)
  }
  return String(value)
}

/**
 * Compact responsive table tuned for 13/14-inch laptops (1280-1440px) and narrow mobile screens:
 * - Centered headers and cells
 * - Frozen sticky first column on horizontal scroll
 * - Original UB defaults to 商圈片 (district) summary rows with click-to-expand child stations
 */
export function UbCompactDataTable({
  result
}: {
  result: UiZeroTokenRunResult
}): React.JSX.Element {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const sampleRow = result.rows[0] ?? {}
  const allColumns = Object.keys(sampleRow).filter((k) => !HIDDEN_KEYS.has(k))
  const firstCol =
    allColumns.find((k) => k === 'district_name' || k === 'entity_name' || k === 'station_name') ??
    allColumns[0] ??
    'entity_name'
  const metricCols = allColumns.filter((k) => k !== firstCol)

  const toggleDistrict = (name: string): void => {
    setExpanded((prev) => ({ ...prev, [name]: !prev[name] }))
  }

  return (
    <div className="space-y-2.5">
      {result.offlineCostNotice ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          <Info className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>净利测算提示：{result.offlineCostNotice}</span>
        </div>
      ) : null}

      <div className="w-full overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[540px] border-collapse text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/50 text-foreground">
              <th className="sticky left-0 z-10 min-w-[148px] border-r border-border bg-muted px-3 py-2 text-center font-semibold">
                {COLUMN_LABELS[firstCol] ?? firstCol}
              </th>
              {metricCols.map((col) => (
                <th
                  key={col}
                  className="whitespace-nowrap px-3 py-2 text-center font-semibold"
                >
                  {COLUMN_LABELS[col] ?? col}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {result.grouping === 'ub_district_expandable' && result.groups.length > 0
              ? result.groups.map((group) => {
                  const isOpen = Boolean(expanded[group.districtName])
                  const summary = group.summary ?? group.stations[0] ?? {}
                  return (
                    <React.Fragment key={group.districtName}>
                      <tr className="border-b border-border/80 bg-background hover:bg-muted/30">
                        <td className="sticky left-0 z-10 border-r border-border bg-background px-3 py-2 text-center font-medium">
                          <button
                            type="button"
                            onClick={() => toggleDistrict(group.districtName)}
                            className="inline-flex items-center justify-center gap-1 text-foreground"
                          >
                            {group.stations.length > 0 ? (
                              isOpen ? (
                                <ChevronDown className="size-3.5" />
                              ) : (
                                <ChevronRight className="size-3.5" />
                              )
                            ) : null}
                            <span>{group.districtName}</span>
                            {group.stations.length > 0 ? (
                              <span className="text-[10px] text-muted-foreground">
                                ({group.stations.length}站)
                              </span>
                            ) : null}
                          </button>
                        </td>
                        {metricCols.map((col) => (
                          <td
                            key={col}
                            className="whitespace-nowrap px-3 py-2 text-center tabular-nums"
                          >
                            {formatCell(col, summary[col])}
                          </td>
                        ))}
                      </tr>

                      {isOpen
                        ? group.stations.map((st, idx) => (
                            <tr
                              key={`${group.districtName}-${idx}`}
                              className="border-b border-border/50 bg-muted/20 text-muted-foreground"
                            >
                              <td className="sticky left-0 z-10 border-r border-border bg-muted/30 px-3 py-1.5 text-center">
                                └ {String(st.station_name ?? st.entity_name ?? `站队 ${idx + 1}`)}
                              </td>
                              {metricCols.map((col) => (
                                <td
                                  key={col}
                                  className="whitespace-nowrap px-3 py-1.5 text-center tabular-nums"
                                >
                                  {formatCell(col, st[col])}
                                </td>
                              ))}
                            </tr>
                          ))
                        : null}
                    </React.Fragment>
                  )
                })
              : result.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    className="border-b border-border/70 bg-background hover:bg-muted/30"
                  >
                    <td className="sticky left-0 z-10 border-r border-border bg-background px-3 py-2 text-center font-medium">
                      {formatCell(firstCol, row[firstCol])}
                    </td>
                    {metricCols.map((col) => (
                      <td
                        key={col}
                        className="whitespace-nowrap px-3 py-2 text-center tabular-nums"
                      >
                        {formatCell(col, row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
