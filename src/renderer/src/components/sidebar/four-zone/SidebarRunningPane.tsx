import { useRunningCollapse } from './use-running-collapse'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import React, { useCallback, useMemo, useState } from 'react'
import { Activity, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { createActivityThreadActions } from '@/components/activity/thread-list/activity-thread-actions'
import { openBotFromSidebar } from '@/components/bots/BotRow'
import { isBotChatTab } from '@/components/bots/bot-workspace'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import { findBotGroupRoom } from '../../../../../shared/bots/bot-group'
import {
  getRepoExecutionHostId,
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useBotGroups } from '@/lib/bot-group-list'
import { SidebarRunningBranchRow } from './SidebarRunningBranchRow'
import { usePublishRunningCounts } from './sidebar-running-badge'
import { SidebarRunningCard } from './SidebarRunningCard'
import { SidebarRunningExpiredList, SidebarRunningHeaderActions } from './SidebarRunningExpiredList'
import {
  computeDesktopRunningFilterState,
  SidebarRunningFilterPills,
  SidebarRunningSection,
  type DesktopRunningStatusFilter
} from './SidebarRunningSection'
import {
  formatDesktopIdleHideShortLabel,
  markDesktopRunningWindowSeen,
  moveDesktopRunningSection,
  moveDesktopRunningSectionToTop,
  reorderDesktopRunningSection,
  resetDesktopRunningSectionOrder,
  restoreDesktopRunningWindows,
  toggleDesktopRunningWindowPinned,
  useTrackDesktopRunningCompletion
} from './sidebar-running-prefs'
import { isDefaultDesktopRunningSectionOrder } from './sidebar-running-section-order'
import { dismissAndCloseDesktopRunningItems } from './sidebar-running-tab-close'
import {
  formatDesktopRunningSummaryText,
  isDesktopRunningItemSelected,
  prewarmDesktopRunningItem,
  prewarmDesktopRunningItems,
  selectActiveRunningFrontPaneKey
} from './sidebar-running-prefetch'
import type { DesktopRunningWindowItem, DesktopRunningWindowTree } from './sidebar-running-windows'
import { useDesktopRunningWindows } from './use-desktop-running-windows'

export const SidebarRunningPane = React.memo(function SidebarRunningPane({
  onOpen
}: {
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const { model, now, prefs } = useDesktopRunningWindows()
  usePublishRunningCounts(model)
  const {
    acknowledgeAgents,
    unacknowledgeAgents,
    setTabCustomTitle,
    updateRepo,
    updateFolderWorkspace
  } = appStoreActions
  const activeWorktreeId = useAppStoreKey('activeWorktreeId')
  const activeRoomId = useAppStoreFields(
    [
      'activeView',
      'activeWorkspaceKey',
      'activeWorktreeId',
      'activeGroupIdByWorktree',
      'groupsByWorktree',
      'unifiedTabsByWorktree'
    ],
    selectActiveBotGroupRoomId
  )
  const activeFrontPaneKey = useAppStoreFields(
    [
      'activeView',
      'activeWorkspaceKey',
      'activeWorktreeId',
      'activeGroupIdByWorktree',
      'groupsByWorktree',
      'unifiedTabsByWorktree'
    ],
    selectActiveRunningFrontPaneKey
  )
  const groups = useBotGroups()
  const activeGroupId = activeRoomId
    ? (findBotGroupRoom(groups, activeRoomId)?.group.id ?? null)
    : null
  const [expiredOpen, setExpiredOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState<DesktopRunningStatusFilter>(null)
  const { collapsedGroups, collapsedSections, toggleGroupCollapsed, toggleSectionCollapsed } =
    useRunningCollapse()
  const getMarkAllReadThreads = useLatestHandler(() =>
    model.items.flatMap((item) => (item.thread ? [item.thread] : []))
  )
  const threadActions = useMemo(
    () =>
      createActivityThreadActions({
        getMarkAllReadThreads,
        acknowledgeAgents,
        unacknowledgeAgents
      }),
    [acknowledgeAgents, unacknowledgeAgents, getMarkAllReadThreads]
  )

  const handleSelect = useCallback(
    (item: DesktopRunningWindowItem) => {
      markDesktopRunningWindowSeen(item)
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

  const dismissRunningItems = useLatestHandler((items: readonly DesktopRunningWindowItem[]) => {
    const state = useAppStore.getState()
    dismissAndCloseDesktopRunningItems(
      items,
      model.items,
      state,
      (tab) => !isBotChatTab(tab, state)
    )
  })

  const handleDismissOne = useCallback(
    (item: DesktopRunningWindowItem) => dismissRunningItems([item]),
    [dismissRunningItems]
  )

  const handleTogglePin = useCallback(
    (item: DesktopRunningWindowItem) => toggleDesktopRunningWindowPinned(item.key),
    []
  )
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
        const hostId = getWorktreeExecutionHostId(
          thread.worktree,
          undefined,
          LOCAL_EXECUTION_HOST_ID
        )
        await updateFolderWorkspace(
          parsed.folderWorkspaceId,
          { name: nextName },
          { executionHostId: hostId }
        )
      }
    },
    [updateFolderWorkspace, updateRepo]
  )

  const clearableIdleItems = useMemo(
    () => model.items.filter((i) => i.status === 'idle' && !i.pinned),
    [model.items]
  )
  const filtered = useMemo(
    () => computeDesktopRunningFilterState(model, statusFilter, prefs.sectionOrder),
    [model, prefs.sectionOrder, statusFilter]
  )

  const handleClearIdle = useCallback(
    () => dismissRunningItems(clearableIdleItems),
    [clearableIdleItems, dismissRunningItems]
  )

  const handlePrewarm = useCallback(
    (item: DesktopRunningWindowItem) => prewarmDesktopRunningItem(item, 'intent'),
    []
  )
  const handleCompletedItems = useCallback(
    (completed: readonly DesktopRunningWindowItem[]) =>
      prewarmDesktopRunningItems(completed, 'completed'),
    []
  )
  const isSelected = (item: DesktopRunningWindowItem): boolean =>
    isDesktopRunningItemSelected(item, { activeGroupId, activeFrontPaneKey, activeWorktreeId })

  useTrackDesktopRunningCompletion(model.items, isSelected, handleCompletedItems)

  const renderTree = (
    tree: DesktopRunningWindowTree,
    showDeviceBadge: boolean,
    embedded = false
  ) => {
    const collapsed = collapsedGroups.has(tree.groupKey)
    return (
      <div key={tree.groupKey} className="flex flex-col">
        <SidebarRunningCard
          item={tree.parent}
          now={tree.parent.status === 'idle' && !tree.parent.completedUnseen ? now : 0}
          showDeviceBadge={showDeviceBadge}
          embedded={embedded}
          selected={isSelected(tree.parent)}
          branchCount={tree.children.length}
          activeBranchCount={tree.activeChildCount}
          collapsed={collapsed}
          groupKey={tree.groupKey}
          onToggleCollapse={toggleGroupCollapsed}
          onTogglePin={handleTogglePin}
          onPrewarm={handlePrewarm}
          onSelect={handleSelect}
          onDismiss={handleDismissOne}
          onRenameWindow={handleRenameWindow}
          onRenameProject={handleRenameProject}
        />
        {tree.children.length > 0 && !collapsed ? (
          <div
            className={cn(
              "relative flex flex-col gap-1 pl-3.5 before:pointer-events-none before:absolute before:left-0 before:w-[1.5px] before:rounded-full before:bg-foreground/15 before:content-['']",
              embedded
                ? 'mr-2.5 mb-2 ml-4 before:-top-0.5 before:bottom-3.5'
                : 'mt-1 ml-3.5 before:-top-1 before:bottom-3.5'
            )}
          >
            {tree.children.map((child) => (
              <SidebarRunningBranchRow
                key={child.key}
                item={child}
                now={child.status === 'idle' && !child.completedUnseen ? now : 0}
                selected={isSelected(child)}
                onPrewarm={handlePrewarm}
                onSelect={handleSelect}
                onTogglePin={handleTogglePin}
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
  const summaryText = formatDesktopRunningSummaryText(
    model.activeCount,
    model.idleCount,
    timeoutLabel
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-1 px-3 pt-2.5 pb-1.5">
        <div className="flex items-center gap-1.5">
          <Activity className="size-3.5 text-muted-foreground" />
          <span className="text-xs font-semibold text-foreground">
            {t('fourZone.running', 'Running')}
          </span>
        </div>
        <SidebarRunningHeaderActions
          expiredOpen={expiredOpen}
          expiredCount={model.expiredItems.length}
          timeoutLabel={timeoutLabel}
          idleHideMs={prefs.idleHideMs}
          groupByDevice={prefs.groupByDevice}
          onToggleExpired={() => setExpiredOpen((prev) => !prev)}
        />
      </div>

      {expiredOpen ? (
        <SidebarRunningExpiredList
          expiredItems={model.expiredItems}
          idleHideMs={prefs.idleHideMs}
          timeoutLabel={timeoutLabel}
          now={now}
          onBack={() => setExpiredOpen(false)}
          onSelect={(item) => {
            restoreDesktopRunningWindows([item.key], Date.now())
            setExpiredOpen(false)
            handleSelect(item)
          }}
        />
      ) : (
        <>
          <SidebarRunningFilterPills
            filter={statusFilter}
            workingCount={filtered.working}
            attentionCount={filtered.attention}
            completedCount={filtered.completed}
            onChange={setStatusFilter}
          />
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 text-[11px] text-muted-foreground">
            <span className="truncate">{summaryText}</span>
            {clearableIdleItems.length > 0 && !statusFilter ? (
              <button
                type="button"
                onClick={handleClearIdle}
                className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
              >
                <Trash2 className="size-3" />
                <span>{t('fourZone.clearIdleWindows', 'Clear idle windows')}</span>
              </button>
            ) : null}
          </div>

          <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {filtered.count === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center text-muted-foreground">
                <Activity className="size-6 opacity-40" />
                <div className="text-xs font-medium text-foreground/80">
                  {statusFilter === 'completed'
                    ? t('fourZone.noRecentlyCompletedWindows', 'No recently completed windows')
                    : statusFilter
                      ? t('fourZone.noMatchingWindows', 'No matching windows')
                      : t('fourZone.noRunningWindows', 'No running windows')}
                </div>
                {!statusFilter ? (
                  <div className="text-[11px] leading-relaxed">
                    {t(
                      'fourZone.activeProjectsAndBotsOnWindowsAndMac',
                      'Active projects and bots on Windows and Mac appear here when running, awaiting confirmation or recently active.'
                    )}
                  </div>
                ) : null}
              </div>
            ) : prefs.groupByDevice ? (
              <div className="flex flex-col gap-3">
                {(() => {
                  const visibleBuckets = filtered.groupedByDevice.map((g) => g.bucket)
                  const isDefaultOrder = isDefaultDesktopRunningSectionOrder(prefs.sectionOrder)
                  return filtered.groupedByDevice.map((group, index) => (
                    <SidebarRunningSection
                      key={group.bucket}
                      group={group}
                      collapsed={collapsedSections.has(group.bucket)}
                      canMoveUp={index > 0}
                      canMoveDown={index < filtered.groupedByDevice.length - 1}
                      canReorder={filtered.groupedByDevice.length > 1}
                      isDefaultOrder={isDefaultOrder}
                      onToggleCollapsed={() => toggleSectionCollapsed(group.bucket)}
                      onMoveUp={() => moveDesktopRunningSection(group.bucket, -1, visibleBuckets)}
                      onMoveDown={() => moveDesktopRunningSection(group.bucket, 1, visibleBuckets)}
                      onMoveToTop={() => moveDesktopRunningSectionToTop(group.bucket)}
                      onReorder={reorderDesktopRunningSection}
                      onResetOrder={resetDesktopRunningSectionOrder}
                    >
                      <div className="divide-y divide-foreground/[0.07] overflow-hidden rounded-lg border border-foreground/[0.08] bg-foreground/[0.025]">
                        {group.trees.map((tree) =>
                          renderTree(
                            tree,
                            group.bucket === 'bot' || group.distinctDeviceCount > 1,
                            true
                          )
                        )}
                      </div>
                    </SidebarRunningSection>
                  ))
                })()}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {filtered.trees.map((tree) => renderTree(tree, true))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
})
