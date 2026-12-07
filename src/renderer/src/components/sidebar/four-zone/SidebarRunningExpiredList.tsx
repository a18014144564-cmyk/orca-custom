import React from 'react'
import { ArrowLeft, Bot, History, Laptop, Monitor, Server } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { HostPlatformBucket } from './sidebar-four-zone-model'
import {
  formatDesktopDisappearedAgo,
  type DesktopExpiredRunningWindowItem,
  type DesktopRunningSectionBucket,
  type DesktopRunningWindowItem
} from './sidebar-running-windows'

export function RunningSectionBadge({
  bucket,
  label
}: {
  bucket: DesktopRunningSectionBucket
  label: string
}): React.JSX.Element {
  const Icon = bucket === 'bot' ? Bot : bucket === 'win' ? Monitor : bucket === 'mac' ? Laptop : Server
  const tone =
    bucket === 'bot'
      ? 'text-amber-600 dark:text-amber-400'
      : bucket === 'win'
        ? 'text-blue-600 dark:text-blue-400'
        : bucket === 'mac'
          ? 'text-purple-600 dark:text-purple-400'
          : 'text-emerald-600 dark:text-emerald-400'
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[11px] font-semibold', tone)}>
      <Icon className="size-3 shrink-0" />
      <span>{label}</span>
    </span>
  )
}

function ExpiredDeviceBadge({
  platform,
  deviceName
}: {
  platform: HostPlatformBucket
  deviceName: string
}): React.JSX.Element {
  const Icon = platform === 'win' ? Monitor : platform === 'mac' ? Laptop : Server
  const prefix = platform === 'win' ? 'Win' : platform === 'mac' ? 'Mac' : '远程'
  const tone =
    platform === 'win'
      ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
      : platform === 'mac'
        ? 'bg-purple-500/12 text-purple-600 dark:text-purple-400'
        : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
  return (
    <span
      className={cn(
        'inline-flex min-w-0 shrink items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
        tone
      )}
    >
      <Icon className="size-2.5 shrink-0" />
      <span className="truncate">
        {prefix} · {deviceName}
      </span>
    </span>
  )
}

export function SidebarRunningExpiredList({
  expiredItems,
  idleHideMs,
  timeoutLabel,
  now,
  onBack,
  onSelect
}: {
  expiredItems: readonly DesktopExpiredRunningWindowItem[]
  idleHideMs: number | null
  timeoutLabel: string
  now: number
  onBack: () => void
  onSelect: (item: DesktopRunningWindowItem) => void
}): React.JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 text-[11px] text-muted-foreground">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
        >
          <ArrowLeft className="size-3" />
          <span>返回运行中</span>
        </button>
        <span className="truncate text-[10.5px] tabular-nums">
          已自动消失 ({expiredItems.length})
        </span>
      </div>
      <div className="px-3 pb-2 text-[10.5px] text-muted-foreground/85">
        {idleHideMs === null
          ? '当前设为「常驻」，空闲窗口不会自动消失。'
          : `按最新消失时间从上到下排序（空闲超 ${timeoutLabel} 自动移出）`}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {expiredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center text-muted-foreground">
            <History className="size-6 opacity-40" />
            <div className="text-xs font-medium text-foreground/80">暂无已自动消失的窗口</div>
            <div className="text-[11px] leading-relaxed">
              {idleHideMs === null
                ? '切回 15m / 30m 等自动消失档位后，超时隐藏的窗口会按时间倒序出现在这里。'
                : '当空闲窗口超过自动消失时间从「运行中」隐藏后，会按最新消失排在最上方。'}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {expiredItems.map(({ item, disappearedAt }) => {
              const kindLabel = item.kind === 'team' ? '团队' : item.kind === 'bot' ? 'Bot' : '项目'
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelect(item)}
                  className="group flex w-full flex-col gap-1 rounded-lg border border-foreground/[0.07] bg-foreground/[0.025] px-2.5 py-2 text-left transition-colors hover:border-foreground/[0.14] hover:bg-foreground/[0.055]"
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                      <ExpiredDeviceBadge platform={item.platform} deviceName={item.deviceName} />
                      <span className="shrink-0 rounded-full bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {kindLabel}
                      </span>
                    </div>
                    <span className="shrink-0 rounded-full bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {formatDesktopDisappearedAgo(disappearedAt, now)}
                    </span>
                  </div>
                  <div className="truncate text-xs font-medium text-foreground">{item.title}</div>
                  <div className="truncate text-[11px] text-muted-foreground">{item.subtitle}</div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
