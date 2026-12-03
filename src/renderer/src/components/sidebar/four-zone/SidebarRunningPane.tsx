import React, { useCallback, useMemo, useRef, useState } from 'react'
import { Activity, Bot, Check, Clock, Laptop, Layers, Monitor, Server, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { createActivityThreadActions } from '@/components/activity/thread-list/activity-thread-actions'
import { openBotFromSidebar } from '@/components/bots/BotRow'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { findBotGroupRoom } from '../../../../../shared/bots/bot-group'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useBotGroups } from '@/lib/bot-group-list'
import {
  DESKTOP_IDLE_HIDE_PRESETS,
  dismissDesktopRunningWindows,
  formatDesktopIdleHideShortLabel,
  setDesktopRunningIdleHideMs,
  toggleDesktopRunningGroupByDevice,
  useDesktopRunningWindowsPrefs
} from './sidebar-running-prefs'
import {
  formatDesktopRunningAge,
  type DesktopRunningSectionBucket,
  type DesktopRunningWindowItem
} from './sidebar-running-windows'
import { useDesktopRunningWindows } from './use-desktop-running-windows'

const KIND_LABELS = { project: '项目', bot: 'Bot', team: '团队' } as const

function SectionBadge({ bucket, label }: { bucket: DesktopRunningSectionBucket; label: string }): React.JSX.Element {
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

function DeviceBadge({ item }: { item: DesktopRunningWindowItem }): React.JSX.Element {
  const Icon = item.platform === 'win' ? Monitor : item.platform === 'mac' ? Laptop : Server
  const badgeClass =
    item.platform === 'win'
      ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
      : item.platform === 'mac'
        ? 'bg-purple-500/12 text-purple-600 dark:text-purple-400'
        : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
  const label =
    item.platform === 'win'
      ? `Win · ${item.deviceName}`
      : item.platform === 'mac'
        ? `Mac · ${item.deviceName}`
        : item.deviceName
  return (
    <span className={cn('inline-flex max-w-[130px] items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium', badgeClass)}>
      <Icon className="size-2.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  )
}

const RunningCard = React.memo(function RunningCard({
  item,
  now,
  showDeviceBadge,
  selected,
  onSelect,
  onDismiss
}: {
  item: DesktopRunningWindowItem
  now: number
  showDeviceBadge: boolean
  selected: boolean
  onSelect: (item: DesktopRunningWindowItem) => void
  onDismiss: (item: DesktopRunningWindowItem) => void
}): React.JSX.Element {
  const statusChipClass =
    item.status === 'attention'
      ? 'bg-red-500/12 text-red-600 dark:text-red-400'
      : item.status === 'working'
        ? 'bg-amber-500/14 text-amber-700 dark:text-amber-400'
        : 'bg-foreground/[0.06] text-muted-foreground'
  const dotClass =
    item.status === 'attention'
      ? 'bg-red-500'
      : item.status === 'working'
        ? 'bg-amber-500 animate-pulse'
        : 'bg-muted-foreground/60'

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(item)
        }
      }}
      className={cn(
        'group relative flex cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected
          ? 'border-ring/50 bg-worktree-sidebar-accent shadow-2xs'
          : 'border-foreground/[0.07] bg-foreground/[0.025] hover:bg-foreground/[0.055]'
      )}
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1">
          {showDeviceBadge ? <DeviceBadge item={item} /> : null}
          <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {KIND_LABELS[item.kind]}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className={cn('inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums', statusChipClass)}>
            <span className={cn('size-1.5 rounded-full', dotClass)} />
            {formatDesktopRunningAge(item, now)}
          </span>
          {item.status === 'idle' ? (
            <button
              type="button"
              title="从列表中隐藏"
              aria-label={`隐藏 ${item.title}`}
              onClick={(e) => {
                e.stopPropagation()
                onDismiss(item)
              }}
              className="hidden size-4 items-center justify-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground group-hover:inline-flex"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </div>
      <div className={cn('truncate text-xs text-foreground', (item.unread || item.status !== 'idle') && 'font-medium')}>
        {item.title}
      </div>
      {item.subtitle && item.subtitle !== item.title ? (
        <div className="truncate text-[11px] text-muted-foreground">{item.subtitle}</div>
      ) : null}
    </div>
  )
})

export const SidebarRunningPane = React.memo(function SidebarRunningPane({
  onOpen
}: {
  onOpen: () => void
}): React.JSX.Element {
  const { model, now } = useDesktopRunningWindows()
  const prefs = useDesktopRunningWindowsPrefs()
  const acknowledgeAgents = useAppStore((s) => s.acknowledgeAgents)
  const unacknowledgeAgents = useAppStore((s) => s.unacknowledgeAgents)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeRoomId = useAppStore(selectActiveBotGroupRoomId)
  const groups = useBotGroups()
  const activeGroupId = activeRoomId ? findBotGroupRoom(groups, activeRoomId)?.group.id ?? null : null
  const [selectedPaneKey, setSelectedPaneKey] = useState<string | null>(null)

  const threadsRef = useRef(model.items.flatMap((i) => (i.thread ? [i.thread] : [])))
  threadsRef.current = model.items.flatMap((i) => (i.thread ? [i.thread] : []))

  const threadActions = useMemo(
    () =>
      createActivityThreadActions({
        getMarkAllReadThreads: () => threadsRef.current,
        acknowledgeAgents,
        unacknowledgeAgents,
        setSelectedPaneKey
      }),
    [acknowledgeAgents, unacknowledgeAgents]
  )

  const handleSelect = useCallback(
    (item: DesktopRunningWindowItem) => {
      if (item.thread) {
        threadActions.selectThread(item.thread)
        onOpen()
        return
      }
      if (item.bot) {
        openBotFromSidebar(item.bot, onOpen)
        return
      }
      if (item.group) {
        void openBotGroup(item.group)
          .then(onOpen)
          .catch((error: unknown) => toast.error(String(error)))
      }
    },
    [onOpen, threadActions]
  )

  const handleDismissOne = useCallback((item: DesktopRunningWindowItem) => {
    dismissDesktopRunningWindows([item])
  }, [])

  const handleClearIdle = useCallback(() => {
    const idleItems = model.items.filter((i) => i.status === 'idle')
    if (idleItems.length > 0) {
      dismissDesktopRunningWindows(idleItems)
    }
  }, [model.items])

  const isSelected = (item: DesktopRunningWindowItem): boolean => {
    if (item.kind === 'team' && item.group) {
      return activeGroupId === item.group.id
    }
    if (item.kind === 'bot' && item.bot) {
      return activeGroupId === null && activeWorktreeId === folderWorkspaceKey(item.bot.folderWorkspaceId)
    }
    if (item.kind === 'project' && item.thread) {
      return activeGroupId === null && (selectedPaneKey ? selectedPaneKey === item.thread.paneKey : activeWorktreeId === item.thread.worktree.id)
    }
    return false
  }

  const timeoutLabel = formatDesktopIdleHideShortLabel(prefs.idleHideMs)
  const summaryText =
    model.activeCount > 0 && model.idleCount > 0
      ? `${model.activeCount} 个运行中 · ${model.idleCount} 个最近活跃`
      : model.activeCount > 0
        ? `${model.activeCount} 个窗口正在运行`
        : model.idleCount > 0
          ? `${model.idleCount} 个最近聊过（${timeoutLabel === '常驻' ? '常驻' : `${timeoutLabel}后自动消失`}）`
          : '全部设备当前均空闲'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-1 px-3 pt-2.5 pb-1.5">
        <div className="flex items-center gap-1.5">
          <Activity className="size-3.5 text-muted-foreground" />
          <span className="text-xs font-semibold text-foreground">运行中</span>
        </div>
        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title={`空闲消失时间：${timeoutLabel}`}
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
                    className={cn(
                      'size-3.5',
                      prefs.idleHideMs === preset.ms ? 'opacity-100' : 'opacity-0'
                    )}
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
                aria-label={prefs.groupByDevice ? '切换为按活跃混排' : '切换为按 Bot / Win / Mac 分组'}
                onClick={toggleDesktopRunningGroupByDevice}
                className={cn(
                  'inline-flex size-6 items-center justify-center rounded-md transition-colors',
                  prefs.groupByDevice
                    ? 'bg-foreground/12 text-foreground'
                    : 'text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground'
                )}
              >
                <Layers className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {prefs.groupByDevice ? '当前：按 Bot / Win / Mac 分组（点击切回混排）' : '按 Bot / Win / Mac 分组'}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 text-[11px] text-muted-foreground">
        <span className="truncate">{summaryText}</span>
        {model.idleCount > 0 ? (
          <button
            type="button"
            onClick={handleClearIdle}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
          >
            <Trash2 className="size-3" />
            <span>清空空闲</span>
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {model.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center text-muted-foreground">
            <Activity className="size-6 opacity-40" />
            <div className="text-xs font-medium text-foreground/80">暂无进行中的窗口</div>
            <div className="text-[11px] leading-relaxed">
              当 Win、Mac 上的项目或 Bot 正在运行、待确认或刚活跃时，会实时汇总在这里。
            </div>
          </div>
        ) : prefs.groupByDevice ? (
          <div className="flex flex-col gap-3">
            {model.groupedByDevice.map((group) => (
              <div key={group.bucket} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between px-1">
                  <SectionBadge bucket={group.bucket} label={group.label} />
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {group.activeCount > 0 ? `${group.activeCount}/${group.items.length}` : group.items.length}
                  </span>
                </div>
                {group.items.map((item) => (
                  <RunningCard
                    key={item.key}
                    item={item}
                    now={now}
                    showDeviceBadge={group.bucket === 'bot' || group.distinctDeviceCount > 1}
                    selected={isSelected(item)}
                    onSelect={handleSelect}
                    onDismiss={handleDismissOne}
                  />
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {model.items.map((item) => (
              <RunningCard
                key={item.key}
                item={item}
                now={now}
                showDeviceBadge
                selected={isSelected(item)}
                onSelect={handleSelect}
                onDismiss={handleDismissOne}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
})
