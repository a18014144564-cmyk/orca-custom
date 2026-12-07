import React, { useCallback, useMemo, useRef, useState } from 'react'
import { Activity, Check, ChevronDown, Clock, History, Layers, Trash2 } from 'lucide-react'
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
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import { findBotGroupRoom } from '../../../../../shared/bots/bot-group'
import {
  getRepoExecutionHostId,
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../../shared/execution-host/execution-host'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../../../shared/workspace/identity/workspace-scope'
import { useBotGroups } from '@/lib/bot-group-list'
import { SidebarRunningBranchRow } from './SidebarRunningBranchRow'
import { SidebarRunningCard } from './SidebarRunningCard'
import { RunningSectionBadge, SidebarRunningExpiredList } from './SidebarRunningExpiredList'
import {
  DESKTOP_IDLE_HIDE_PRESETS,
  dismissDesktopRunningWindows,
  formatDesktopIdleHideShortLabel,
  setDesktopRunningIdleHideMs,
  toggleDesktopRunningGroupByDevice,
  useDesktopRunningWindowsPrefs
} from './sidebar-running-prefs'
import type {
  DesktopRunningSectionBucket,
  DesktopRunningWindowItem,
  DesktopRunningWindowTree
} from './sidebar-running-windows'
import { useDesktopRunningWindows } from './use-desktop-running-windows'

export const SidebarRunningPane = React.memo(function SidebarRunningPane({
  onOpen
}: {
  onOpen: () => void
}): React.JSX.Element {
  const { model, now } = useDesktopRunningWindows()
  const prefs = useDesktopRunningWindowsPrefs()
  const acknowledgeAgents = useAppStore((s) => s.acknowledgeAgents)
  const unacknowledgeAgents = useAppStore((s) => s.unacknowledgeAgents)
  const setTabCustomTitle = useAppStore((s) => s.setTabCustomTitle)
  const updateRepo = useAppStore((s) => s.updateRepo)
  const updateFolderWorkspace = useAppStore((s) => s.updateFolderWorkspace)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeRoomId = useAppStore(selectActiveBotGroupRoomId)
  const groups = useBotGroups()
  const activeGroupId = activeRoomId ? findBotGroupRoom(groups, activeRoomId)?.group.id ?? null : null
  const [selectedPaneKey, setSelectedPaneKey] = useState<string | null>(null)
  const [expiredOpen, setExpiredOpen] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [collapsedSections, setCollapsedSections] = useState<ReadonlySet<DesktopRunningSectionBucket>>(
    () => new Set()
  )

  const toggleGroupCollapsed = useCallback((groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupKey)) {
        next.delete(groupKey)
      } else {
        next.add(groupKey)
      }
      return next
    })
  }, [])

  const toggleSectionCollapsed = useCallback((bucket: DesktopRunningSectionBucket) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(bucket)) {
        next.delete(bucket)
      } else {
        next.add(bucket)
      }
      return next
    })
  }, [])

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

  const handleRenameWindow = useCallback(
    (item: DesktopRunningWindowItem, nextName: string) => {
      const thread = item.thread
      if (!thread) {
        return
      }
      const tabs = useAppStore.getState().unifiedTabsByWorktree[thread.worktree.id] ?? []
      const chatTab = tabs.find(
        (tab) =>
          tab.contentType === 'agent-session' &&
          (tab.id === thread.tab.id ||
            tab.entityId === thread.tab.id ||
            chatPaneKey(tab.entityId) === thread.paneKey)
      )
      setTabCustomTitle(chatTab?.id ?? thread.tab.id, nextName)
    },
    [setTabCustomTitle]
  )

  const handleRenameProject = useCallback(
    async (item: DesktopRunningWindowItem, nextName: string) => {
      const thread = item.thread
      if (!thread) {
        return
      }
      if (thread.repo) {
        await updateRepo(
          thread.repo.id,
          { displayName: nextName },
          { hostId: getRepoExecutionHostId(thread.repo) }
        )
        return
      }
      const parsed = parseWorkspaceKey(thread.worktree.id)
      if (parsed?.type === 'folder') {
        const hostId = getWorktreeExecutionHostId(thread.worktree, undefined, LOCAL_EXECUTION_HOST_ID)
        await updateFolderWorkspace(parsed.folderWorkspaceId, { name: nextName }, { executionHostId: hostId })
      }
    },
    [updateFolderWorkspace, updateRepo]
  )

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
    if (item.thread) {
      return (
        activeGroupId === null &&
        (selectedPaneKey
          ? selectedPaneKey === item.thread.paneKey
          : activeWorktreeId === item.thread.worktree.id && item.kind === 'project')
      )
    }
    if (item.kind === 'bot' && item.bot) {
      return activeGroupId === null && activeWorktreeId === folderWorkspaceKey(item.bot.folderWorkspaceId)
    }
    return false
  }

  const renderTree = (tree: DesktopRunningWindowTree, showDeviceBadge: boolean) => {
    const collapsed = collapsedGroups.has(tree.groupKey)
    return (
      <div key={tree.groupKey} className="flex flex-col">
        <SidebarRunningCard
          item={tree.parent}
          now={now}
          showDeviceBadge={showDeviceBadge}
          selected={isSelected(tree.parent)}
          branchCount={tree.children.length}
          activeBranchCount={tree.activeChildCount}
          collapsed={collapsed}
          onToggleCollapse={
            tree.children.length > 0 ? () => toggleGroupCollapsed(tree.groupKey) : undefined
          }
          onSelect={handleSelect}
          onDismiss={handleDismissOne}
          onRenameWindow={handleRenameWindow}
          onRenameProject={handleRenameProject}
        />
        {tree.children.length > 0 && !collapsed ? (
          <div className="relative mt-1 ml-3.5 flex flex-col gap-1 pl-3.5 before:pointer-events-none before:absolute before:-top-1 before:bottom-3.5 before:left-0 before:w-[1.5px] before:rounded-full before:bg-foreground/15 before:content-['']">
            {tree.children.map((child) => (
              <SidebarRunningBranchRow
                key={child.key}
                item={child}
                now={now}
                selected={isSelected(child)}
                onSelect={handleSelect}
                onDismiss={handleDismissOne}
                onRenameWindow={handleRenameWindow}
              />
            ))}
          </div>
        ) : null}
      </div>
    )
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
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={expiredOpen}
                aria-label={`已自动消失窗口（${model.expiredItems.length}）`}
                onClick={() => setExpiredOpen((prev) => !prev)}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[11px] transition-colors',
                  expiredOpen
                    ? 'border-foreground/20 bg-foreground/12 font-medium text-foreground'
                    : 'border-foreground/[0.08] bg-foreground/[0.04] text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground'
                )}
              >
                <History className="size-3 shrink-0" />
                {model.expiredItems.length > 0 ? (
                  <span className="tabular-nums">{model.expiredItems.length}</span>
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {expiredOpen
                ? '返回运行中列表'
                : `已自动消失窗口（${model.expiredItems.length} 个，按最新消失排序）`}
            </TooltipContent>
          </Tooltip>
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

      {expiredOpen ? (
        <SidebarRunningExpiredList
          expiredItems={model.expiredItems}
          idleHideMs={prefs.idleHideMs}
          timeoutLabel={timeoutLabel}
          now={now}
          onBack={() => setExpiredOpen(false)}
          onSelect={(item) => {
            setExpiredOpen(false)
            handleSelect(item)
          }}
        />
      ) : (
        <>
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
                {model.groupedByDevice.map((group) => {
                  const sectionCollapsed = collapsedSections.has(group.bucket)
                  return (
                    <div key={group.bucket} className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        aria-expanded={!sectionCollapsed}
                        onClick={() => toggleSectionCollapsed(group.bucket)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-md px-1 py-0.5 text-left transition-colors hover:bg-foreground/[0.06]"
                      >
                        <span className="inline-flex items-center gap-1">
                          <ChevronDown
                            className={cn(
                              'size-3 shrink-0 text-muted-foreground transition-transform',
                              sectionCollapsed && '-rotate-90'
                            )}
                          />
                          <RunningSectionBadge bucket={group.bucket} label={group.label} />
                        </span>
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {group.activeCount > 0 ? `${group.activeCount}/${group.items.length}` : group.items.length}
                        </span>
                      </button>
                      {!sectionCollapsed
                        ? group.trees.map((tree) =>
                            renderTree(tree, group.bucket === 'bot' || group.distinctDeviceCount > 1)
                          )
                        : null}
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {model.trees.map((tree) => renderTree(tree, true))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
})
