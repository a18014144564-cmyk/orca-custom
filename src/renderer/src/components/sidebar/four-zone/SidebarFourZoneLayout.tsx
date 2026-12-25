import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import React, { useMemo, useState } from 'react'
import { FolderPlus, Loader2 } from 'lucide-react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import type { VirtualizedScrollAnchor } from '@/lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { SidebarBotsSplit, SidebarProjectsListSlot } from '../SidebarBotsSplit'
import { WorktreeListGate as WorktreeList } from '../worktree-list/listing/WorktreeListGate'
import { SidebarPlatformCodexPane } from './SidebarPlatformCodexPane'
import { SidebarMergedBotsZone } from './SidebarMergedBotsZone'
import { SidebarRunningPane } from './SidebarRunningPane'
import { SidebarZoneSwitcher } from './SidebarZoneSwitcher'
import { appStoreActions } from '@/store/actions'
import { useSidebarFourZone } from './sidebar-four-zone'
import type { SidebarZoneMode } from './sidebar-four-zone-model'

export function useAgentsCollapseState() {
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<ReadonlySet<string>>(() => new Set())
  return useMemo(
    () => ({
      collapsedGroupKeys,
      onToggleGroupCollapse: (groupKey: string) =>
        setCollapsedGroupKeys((prev) => {
          const next = new Set(prev)
          if (next.has(groupKey)) {
            next.delete(groupKey)
          } else {
            next.add(groupKey)
          }
          return next
        })
    }),
    [collapsedGroupKeys]
  )
}

export function useSidebarFourZoneView(sidebarBody: string) {
  const botsEnabled = useAppStoreKey('settings', (settings) => settings?.botsEnabled ?? false)
  const fourZone = useSidebarFourZone(botsEnabled)
  const [legacyClassicList, setLegacyClassicList] = useState(false)
  const view = useMemo(
    () =>
      resolveSidebarFourZoneView({
        zoneMode: fourZone.zoneMode,
        sidebarBody,
        botsEnabled,
        legacyClassicList,
        winHostIds: fourZone.classifiedHosts.winHostIds,
        macHostIds: fourZone.classifiedHosts.macHostIds,
        otherHostIds: fourZone.classifiedHosts.otherHostIds
      }),
    [
      fourZone.zoneMode,
      sidebarBody,
      botsEnabled,
      legacyClassicList,
      fourZone.classifiedHosts.winHostIds,
      fourZone.classifiedHosts.macHostIds,
      fourZone.classifiedHosts.otherHostIds
    ]
  )
  return { ...fourZone, botsEnabled, legacyClassicList, setLegacyClassicList, ...view }
}

export function resolveSidebarFourZoneView(args: {
  zoneMode: SidebarZoneMode
  sidebarBody: string
  botsEnabled: boolean
  legacyClassicList: boolean
  winHostIds: readonly ExecutionHostId[]
  macHostIds: readonly ExecutionHostId[]
  otherHostIds: readonly ExecutionHostId[]
}) {
  const classicMode = args.zoneMode === 'all' || args.sidebarBody === 'agents'
  const useCodexPane =
    args.sidebarBody !== 'agents' &&
    (args.zoneMode === 'win' ||
      args.zoneMode === 'mac' ||
      (args.zoneMode === 'all' && !args.legacyClassicList))
  const merged = [...args.winHostIds, ...args.macHostIds, ...args.otherHostIds]
  const allZoneHostIds = merged.length > 0 ? merged : (['local'] as ExecutionHostId[])
  const botsShown = classicMode && args.sidebarBody !== 'agents' && args.botsEnabled
  const zoneTitleOverride =
    args.zoneMode === 'win' ? 'Windows 主机' : args.zoneMode === 'mac' ? 'Mac 主机' : undefined
  const zoneEmptyMessage =
    args.zoneMode === 'win'
      ? '暂无 Windows 主机工作区'
      : args.zoneMode === 'mac'
        ? '暂无 Mac 主机工作区（可在设置中配对 Mac 主机）'
        : undefined
  const showProjectsZone = classicMode || args.zoneMode === 'win' || args.zoneMode === 'mac'
  return {
    classicMode,
    useCodexPane,
    allZoneHostIds,
    botsShown,
    zoneTitleOverride,
    zoneEmptyMessage,
    showProjectsZone
  }
}

export const SidebarBotsSection = lazyWithRetry(() =>
  import('@/components/bots/SidebarBotsSection').then((m) => ({ default: m.SidebarBotsSection }))
)

export function SidebarFourZoneBotsArea({
  botsShown,
  classicMode,
  zoneMode,
  projectsCollapsed,
  projectsFirst,
  onOpenBot
}: {
  botsShown: boolean
  classicMode: boolean
  zoneMode: SidebarZoneMode
  projectsCollapsed: boolean
  projectsFirst: boolean
  onOpenBot: () => void
}): React.JSX.Element | null {
  if (botsShown) {
    return (
      <SidebarBotsSplit projectsCollapsed={projectsCollapsed} projectsFirst={projectsFirst}>
        <React.Suspense fallback={null}>
          <SidebarBotsSection onOpenBot={onOpenBot} reorderable />
        </React.Suspense>
      </SidebarBotsSplit>
    )
  }
  if (!classicMode && zoneMode === 'bots') {
    return <SidebarMergedBotsZone onOpenBot={onOpenBot} botsSection={SidebarBotsSection} />
  }
  if (!classicMode && zoneMode === 'running') {
    return <SidebarRunningPane onOpen={onOpenBot} />
  }
  return null
}

export type SidebarFourZoneView = ReturnType<typeof useSidebarFourZoneView>

export function SidebarFourZoneSwitcherBar({
  zone
}: {
  zone: SidebarFourZoneView
}): React.JSX.Element {
  return (
    <SidebarZoneSwitcher
      mode={zone.zoneMode}
      onChange={(next) => {
        if (next === 'dispatch') {
          appStoreActions.openDispatchPage()
        } else {
          zone.setZoneMode(next)
        }
      }}
      botsEnabled={zone.botsEnabled}
      teamCount={zone.teamCount}
      botCount={zone.botCount}
      winHostCount={zone.classifiedHosts.winHostCount}
      macHostCount={zone.classifiedHosts.macHostCount}
    />
  )
}

export function SidebarFourZoneProjectsBody({
  visible,
  botsShown,
  projectsCollapsed,
  zone,
  closeWorkspaceBoard,
  worktreeScrollOffsetRef,
  worktreeScrollAnchorRef,
  workspaceBoardOpen,
  workspaceBoardAvailable,
  previewWorkspaceBoardFromDrag,
  solidifyWorkspaceBoardFromDrag,
  cancelWorkspaceBoardDragPreview,
  projectsCollapseTarget
}: {
  botsShown: boolean
  projectsCollapsed: boolean
  visible: boolean
  zone: SidebarFourZoneView
  closeWorkspaceBoard: () => void
  worktreeScrollOffsetRef: React.MutableRefObject<number>
  worktreeScrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor | null>
  workspaceBoardOpen: boolean
  workspaceBoardAvailable: boolean
  previewWorkspaceBoardFromDrag: () => void
  solidifyWorkspaceBoardFromDrag: () => void
  cancelWorkspaceBoardDragPreview: () => void
  projectsCollapseTarget: HTMLDivElement | null
}): React.JSX.Element {
  const t = useTranslate()
  const {
    useCodexPane,
    zoneMode,
    classicMode,
    legacyClassicList,
    setLegacyClassicList,
    allZoneHostIds,
    hostIdsOverride,
    zoneEmptyMessage
  } = zone
  return (
    <SidebarProjectsListSlot botsShown={botsShown} collapsed={projectsCollapsed}>
      {useCodexPane ? (
        <SidebarPlatformCodexPane
          hostIds={zoneMode === 'all' ? allZoneHostIds : (hostIdsOverride ?? [])}
          alwaysGroupByHost={zoneMode === 'all'}
          emptyStateMessage={zoneEmptyMessage}
          onWorktreeClick={closeWorkspaceBoard}
          onSwitchClassicList={zoneMode === 'all' ? () => setLegacyClassicList(true) : undefined}
        />
      ) : (
        <>
          {zoneMode === 'all' && legacyClassicList ? (
            <div className="flex justify-end px-2 pt-1">
              <button
                type="button"
                onClick={() => setLegacyClassicList(false)}
                className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-foreground"
              >
                {t('fourZone.backToHostTree', 'Back to host tree')}
              </button>
            </div>
          ) : null}
          <WorktreeList
            visible={visible}
            scrollOffsetRef={worktreeScrollOffsetRef}
            scrollAnchorRef={worktreeScrollAnchorRef}
            workspaceBoardOpen={workspaceBoardOpen}
            onWorktreeCardClick={closeWorkspaceBoard}
            {...(workspaceBoardAvailable
              ? {
                  onWorkspaceBoardDragPreviewStart: previewWorkspaceBoardFromDrag,
                  onWorkspaceBoardDragPreviewCommit: solidifyWorkspaceBoardFromDrag,
                  onWorkspaceBoardDragPreviewCancel: cancelWorkspaceBoardDragPreview
                }
              : {})}
            projectsCollapseTarget={projectsCollapseTarget}
            hostIdsOverride={classicMode ? null : hostIdsOverride}
            emptyStateMessage={zoneEmptyMessage}
          />
        </>
      )}
    </SidebarProjectsListSlot>
  )
}

export function SidebarDropAffordanceOverlay({
  affordance
}: {
  affordance: { tone: 'blocked' | 'busy' | string; label: string; description: string }
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-1.5 rounded-md border bg-worktree-sidebar-accent/95 px-4 text-center text-worktree-sidebar-accent-foreground shadow-xs',
        affordance.tone === 'blocked' ? 'border-destructive/70' : 'border-worktree-sidebar-ring/70'
      )}
    >
      {affordance.tone === 'busy' ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      ) : (
        <FolderPlus className="size-5 text-muted-foreground" />
      )}
      <div className="text-sm font-medium">{affordance.label}</div>
      <div className="text-xs text-muted-foreground">{affordance.description}</div>
    </div>
  )
}
