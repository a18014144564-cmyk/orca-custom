import React from 'react'
import { cn } from '@/lib/class-names'
import type { UiBroadcastAuditLogEntry } from './types'

const SOURCE_LABELS: Record<UiBroadcastAuditLogEntry['source'], string> = {
  cron: '播报任务',
  manual: '对话发送',
  test: '连通测试'
}

export function formatBroadcastTimeLabel(iso: string | null): string {
  if (!iso) {
    return '尚未发送'
  }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) {
    return iso
  }
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function RobotBroadcastLogsCard({
  logs
}: {
  logs: readonly UiBroadcastAuditLogEntry[]
}): React.JSX.Element {
  return (
    <section
      aria-label="最近播报记录"
      className="h-fit overflow-hidden rounded-2xl border border-black/[0.08] bg-white"
    >
      <div className="flex items-center justify-between border-b border-black/[0.06] bg-[#FAFAFA] px-4 py-3">
        <h2 className="text-xs font-semibold text-[#0D0D0D]">最近播报记录</h2>
        <span className="text-[11px] text-[#8E8E8E]">最近 {logs.length} 条</span>
      </div>
      {logs.length === 0 ? (
        <div className="space-y-1.5 px-4 py-10 text-center">
          <p className="text-xs font-medium text-[#555555]">暂无播报发送记录</p>
          <p className="text-[11px] leading-relaxed text-[#8E8E8E]">
            配置播报群并测试发送，或运行播报任务后，这里会实时记录送达状态。
          </p>
        </div>
      ) : (
        <div className="divide-y divide-black/[0.05]">
          {logs.map((entry) => (
            <div key={entry.id} className="space-y-1 px-4 py-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      entry.ok ? 'bg-[#10B981]' : 'bg-destructive'
                    )}
                  />
                  <span className="truncate font-medium text-[#0D0D0D]">{entry.triggerLabel}</span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-[#8E8E8E]">
                  {formatBroadcastTimeLabel(entry.sentAt)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pl-3 text-[11px] text-[#666666]">
                <span className="truncate">
                  → {entry.channelName} · {SOURCE_LABELS[entry.source]}
                </span>
                <span
                  className={cn(
                    'shrink-0 font-medium',
                    entry.ok ? 'text-[#047857]' : 'text-destructive'
                  )}
                >
                  {entry.ok ? '发送成功' : entry.errorMessage || '发送失败'}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
