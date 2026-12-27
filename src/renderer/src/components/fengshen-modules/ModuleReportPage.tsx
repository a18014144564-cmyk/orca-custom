import React from 'react'
import { ArrowLeft, Info, MessageSquare, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { resolveTemplateSourceLabel } from './ModuleDirectoryView'
import { UbCompactDataTable } from './UbCompactDataTable'
import type { UiModuleItem, UiZeroTokenRunResult } from './types'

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
}

/**
 * M2: Full-screen ledger table page for zero-token report results.
 */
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
  onBringToChat
}: ModuleReportPageProps): React.JSX.Element {
  const sourceLabel = module ? resolveTemplateSourceLabel(module) : '本公司'

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-white px-4 py-5 text-[#0D0D0D] sm:px-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2.5 text-xs font-medium"
              onClick={onBack}
            >
              <ArrowLeft className="size-3.5" />
              <span>{backLabel}</span>
            </Button>
            <span className="text-muted-foreground/50">|</span>
            <h1 className="truncate text-base font-bold tracking-tight">{title}</h1>
            <span className="rounded bg-[#ea580c]/12 px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
              {badgeLabel ?? `即时报表 · ${sourceLabel}`}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onRerun ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={loading}
                onClick={onRerun}
              >
                <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
                <span>{loading ? '查询中…' : '重新查询'}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1.5 bg-[#18181b] text-xs text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
              onClick={onBringToChat}
            >
              <MessageSquare className="size-3" />
              <span>带入参谋对话分析</span>
            </Button>
          </div>
        </header>

        {error ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        {loading && !result ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card/50 px-4 py-16 text-xs text-muted-foreground">
            <RefreshCw className="size-4 animate-spin text-[#ea580c]" />
            <span>正在汇总所辖商圈与站点最新数据…</span>
          </div>
        ) : result ? (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                共 <strong className="text-foreground">{result.rowCount}</strong> 条记录 ·{' '}
                {result.grouping === 'ub_district_expandable'
                  ? '原 UB 商圈片支持点击展开子站队，新专送站点平铺展示'
                  : '首列已冻结，支持横向滚动'}
              </span>
              {result.offlineCostNotice ? (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                  <Info className="size-3.5" />
                  <span>部分站点缺线下成本</span>
                </span>
              ) : null}
            </div>
            <UbCompactDataTable result={result} />
          </section>
        ) : (
          <div className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-xs text-muted-foreground">
            暂无可展示的数据，点击右上角「重新查询」拉取最新结果。
          </div>
        )}
      </div>
    </div>
  )
}
