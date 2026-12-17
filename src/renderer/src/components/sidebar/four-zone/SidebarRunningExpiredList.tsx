import { useTranslate } from '@/i18n/use-translate'
import React from 'react'
import {
  ArrowLeft,
  Bot,
  Check,
  Clock,
  History,
  Laptop,
  Layers,
  Monitor,
  Server
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import type { HostPlatformBucket } from './sidebar-four-zone-model'
import {
  DESKTOP_IDLE_HIDE_PRESETS,
  setDesktopRunningIdleHideMs,
  toggleDesktopRunningGroupByDevice
} from './sidebar-running-prefs'
import {
  formatDesktopDisappearedAgo,
  type DesktopExpiredRunningWindowItem,
  type DesktopRunningSectionBucket,
  type DesktopRunningWindowItem
} from './sidebar-running-windows'

export function SidebarRunningHeaderActions({
  expiredOpen,
  expiredCount,
  timeoutLabel,
  idleHideMs,
  groupByDevice,
  onToggleExpired
}: {
  expiredOpen: boolean
  expiredCount: number
  timeoutLabel: string
  idleHideMs: number | null
  groupByDevice: boolean
  onToggleExpired: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-pressed={expiredOpen}
            aria-label={t(
              'fourZone.autoHiddenWindowsValue',
              'Auto-hidden windows ({{expiredCount}})',
              { expiredCount }
            )}
            onClick={onToggleExpired}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[11px] transition-colors',
              expiredOpen
                ? 'border-foreground/20 bg-foreground/12 font-medium text-foreground'
                : 'border-foreground/[0.08] bg-foreground/[0.04] text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground'
            )}
          >
            <History className="size-3 shrink-0" />
            {expiredCount > 0 ? <span className="tabular-nums">{expiredCount}</span> : null}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {expiredOpen
            ? t('fourZone.backToRunningList', 'Back to running list')
            : t(
                'fourZone.autoHiddenWindowsValueNewestFirst',
                'Auto-hidden windows ({{expiredCount}}, newest first)',
                { expiredCount }
              )}
        </TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title={t('fourZone.idleTimeoutValue', 'Idle timeout: {{timeoutLabel}}', {
              timeoutLabel
            })}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-foreground/[0.08] bg-foreground/[0.04] px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
          >
            <Clock className="size-3" />
            <span>{timeoutLabel}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {DESKTOP_IDLE_HIDE_PRESETS.map((preset) => (
            <DropdownMenuItem
              key={String(preset.ms)}
              onSelect={() => setDesktopRunningIdleHideMs(preset.ms)}
            >
              <Check
                className={cn('size-3.5', idleHideMs === preset.ms ? 'opacity-100' : 'opacity-0')}
              />
              <span>{preset.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={
              groupByDevice
                ? t('fourZone.sortByActivityAcrossDevices', 'Sort by activity across devices')
                : t('fourZone.groupCardsByWindowsBotAndMac', 'Group cards by Windows, Bot and Mac')
            }
            onClick={toggleDesktopRunningGroupByDevice}
            className={cn(
              'inline-flex size-6 items-center justify-center rounded-md transition-colors',
              groupByDevice
                ? 'bg-foreground/12 text-foreground'
                : 'text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground'
            )}
          >
            <Layers className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {groupByDevice
            ? t(
                'fourZone.groupedByWindowsBotAndMacClickTo',
                'Grouped by Windows, Bot and Mac. Click to sort by activity.'
              )
            : t('fourZone.groupByWindowsBotAndMac', 'Group by Windows, Bot and Mac')}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

export function RunningDeviceBadge({
  item,
  compact = false
}: {
  item: DesktopRunningWindowItem
  compact?: boolean
}): React.JSX.Element {
  const Icon = item.platform === 'win' ? Monitor : item.platform === 'mac' ? Laptop : Server
  const badgeClass =
    item.platform === 'win'
      ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
      : item.platform === 'mac'
        ? 'bg-purple-500/12 text-purple-600 dark:text-purple-400'
        : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
  const label = compact
    ? item.platform === 'win'
      ? 'Win'
      : item.platform === 'mac'
        ? 'Mac'
        : item.deviceName
    : item.platform === 'win'
      ? `Win · ${item.deviceName}`
      : item.platform === 'mac'
        ? `Mac · ${item.deviceName}`
        : item.deviceName
  return (
    <span
      className={cn(
        'inline-flex min-w-0 shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium',
        badgeClass
      )}
    >
      {!compact ? <Icon className="size-2.5 shrink-0" /> : null}
      <span className="truncate">{label}</span>
    </span>
  )
}

export function RunningSectionBadge({
  bucket,
  label
}: {
  bucket: DesktopRunningSectionBucket
  label: string
}): React.JSX.Element {
  const Icon =
    bucket === 'bot' ? Bot : bucket === 'win' ? Monitor : bucket === 'mac' ? Laptop : Server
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
  const t = useTranslate()

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 text-[11px] text-muted-foreground">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
        >
          <ArrowLeft className="size-3" />
          <span>{t('fourZone.backToRunning', 'Back to Running')}</span>
        </button>
        <span className="truncate text-[10.5px] tabular-nums">
          {t('fourZone.autoHidden', 'Auto-hidden (')}
          {expiredItems.length})
        </span>
      </div>
      <div className="px-3 pb-2 text-[10.5px] text-muted-foreground/85">
        {idleHideMs === null
          ? t(
              'fourZone.idleWindowsStayVisibleWithTheCurrentSetting',
              'Idle windows stay visible with the current setting.'
            )
          : t(
              'fourZone.newestFirstWindowsHiddenAfterValueOfInactivity',
              'Newest first. Windows hidden after {{timeoutLabel}} of inactivity return when opened or resumed.',
              { timeoutLabel }
            )}
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {expiredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center text-muted-foreground">
            <History className="size-6 opacity-40" />
            <div className="text-xs font-medium text-foreground/80">
              {t('fourZone.noAutoHiddenWindows', 'No auto-hidden windows')}
            </div>
            <div className="text-[11px] leading-relaxed">
              {idleHideMs === null
                ? t(
                    'fourZone.setAnIdleTimeoutSuchAs15Or',
                    'Set an idle timeout such as 15 or 30 minutes to see hidden windows here, newest first.'
                  )
                : t(
                    'fourZone.idleWindowsAppearHereWhenHiddenNewestFirst',
                    'Idle windows appear here when hidden, newest first.'
                  )}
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
                  {item.question && item.question !== item.title ? (
                    <div className="truncate text-[11px] text-foreground/75">{item.question}</div>
                  ) : null}
                  {item.subtitle &&
                  item.subtitle !== item.title &&
                  item.subtitle !== item.question ? (
                    <div className="truncate text-[10.5px] text-muted-foreground">
                      {item.subtitle}
                    </div>
                  ) : null}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
