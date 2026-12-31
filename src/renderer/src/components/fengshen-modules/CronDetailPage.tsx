import React, { useState } from 'react'
import { ArrowLeft, ArrowRight, Pause, Pencil, Play, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  formatScheduleLabel,
  type ManagedCronJob,
  type ManagedCronRunRecord,
  type UiBroadcastChannelSummary
} from './types'

export type CronDetailPageProps = {
  job: ManagedCronJob
  channels?: UiBroadcastChannelSummary[]
  runningNow: boolean
  notice: string | null
  onBack: () => void
  onRunNow: () => Promise<void>
  onEdit: () => void
  onToggleEnabled: () => void
  onDelete: () => void
  onViewRunReport: (record: ManagedCronRunRecord) => void
}

const EMPTY_CHANNELS: UiBroadcastChannelSummary[] = []

/**
 * C3: Task detail & execution history page.
 */
export function CronDetailPage({
  job,
  channels = EMPTY_CHANNELS,
  runningNow,
  notice,
  onBack,
  onRunNow,
  onEdit,
  onToggleEnabled,
  onDelete,
  onViewRunReport
}: CronDetailPageProps): React.JSX.Element {
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const targetLabel = (() => {
    const ids = job.broadcastChannelIds ?? []
    if (ids.length === 0) {
      return '仅在观澜内查看'
    }
    const byId = new Map(channels.map((ch) => [ch.id, ch]))
    return ids
      .map((id) => {
        const ch = byId.get(id)
        if (!ch) {
          return '钉钉群（已移除）'
        }
        return ch.enabled ? ch.name : `${ch.name}（已停用）`
      })
      .join('、')
  })()

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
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
              <span>返回播报任务</span>
            </Button>
            <span className="text-muted-foreground/50">|</span>
            <h1 className="truncate text-base font-bold tracking-tight">{job.name}</h1>
          </div>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
              job.enabled
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                : 'bg-muted text-muted-foreground'
            )}
          >
            {job.enabled ? '● 运行正常' : '○ 已暂停'}
          </span>
        </header>

        {notice ? (
          <div className="rounded-lg border border-border bg-muted/45 px-3.5 py-2 text-xs text-foreground">
            {notice}
          </div>
        ) : null}

        <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
          <div className="grid gap-3 border-b border-border/70 pb-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <span className="text-muted-foreground">任务类型：</span>
              <strong className="text-foreground">
                {job.mode === 'zero_token' ? '定时经营报表' : '钉钉协同同步'}
              </strong>
            </div>
            <div>
              <span className="text-muted-foreground">执行计划：</span>
              <strong className="text-foreground">{formatScheduleLabel(job.preset)}</strong>
            </div>
            <div>
              <span className="text-muted-foreground">关联内容：</span>
              <strong className="text-foreground">{job.moduleTitle}</strong>
            </div>
            <div>
              <span className="text-muted-foreground">推送目标：</span>
              <strong className="text-foreground">{targetLabel}</strong>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={runningNow}
              className="h-8 gap-1.5 bg-[#ea580c] text-xs font-semibold text-white hover:bg-[#c2410c]"
              onClick={() => void onRunNow()}
            >
              <Play className="size-3.5" />
              <span>{runningNow ? '试跑中…' : '立即试跑一次'}</span>
            </Button>
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={onEdit}>
              <Pencil className="size-3" />
              <span>编辑设置</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={onToggleEnabled}
            >
              <Pause className="size-3" />
              <span>{job.enabled ? '暂停任务' : '恢复启用'}</span>
            </Button>

            {confirmingDelete ? (
              <div className="ml-auto flex items-center gap-2">
                <span className="text-xs text-destructive">确认删除该任务？</span>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-7 text-xs"
                  onClick={onDelete}
                >
                  确认删除
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setConfirmingDelete(false)}
                >
                  取消
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-auto h-8 gap-1 border-[#ea580c]/30 text-xs text-[#c2410c] hover:bg-[#ea580c]/10 dark:text-[#fb923c]"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 className="size-3" />
                <span>删除任务</span>
              </Button>
            )}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border bg-muted/45 px-4 py-2.5 text-xs font-semibold">
            最近执行记录
          </div>
          {job.runs.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              暂无执行记录，点击上方「立即试跑一次」即可验证结果。
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {job.runs.map((record) => (
                <div
                  key={record.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">{record.ranAt}</span>
                    <span className={cn(record.ok ? 'text-foreground' : 'text-destructive')}>
                      {record.summary}
                    </span>
                    {record.broadcastSummary ? (
                      <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-medium text-[#1D4ED8]">
                        {record.broadcastSummary}
                      </span>
                    ) : null}
                  </div>
                  {record.runResult ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 text-xs"
                      onClick={() => onViewRunReport(record)}
                    >
                      <span>查看当次报表</span>
                      <ArrowRight className="size-3" />
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
