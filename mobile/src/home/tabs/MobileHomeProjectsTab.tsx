import {
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  FolderTree,
  LayoutGrid,
  Settings,
  SlidersHorizontal
} from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import type { AgentListRow } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { MobileHomeData } from '../use-mobile-home-data'
import {
  resolveMobileCodexProjectExpanded,
  resolveMobileCodexProjectGroupExpanded,
  setMobileCodexAllProjectsExpanded,
  setMobileCodexViewMode,
  toggleMobileCodexHostCollapsed,
  toggleMobileCodexOnlyActive,
  toggleMobileCodexProjectExpanded,
  toggleMobileCodexProjectGroupExpanded,
  useMobileCodexCollapseState
} from './mobile-codex-collapse-state'
import {
  buildMobileCodexProjectsModel,
  countMobilePlatformProjects,
  type MobileCodexRecentRow
} from './mobile-codex-projects'
import { projectHasLiveActivity } from './mobile-codex-helpers'
import {
  rememberLiveMobileCodexThreads,
  useMobileArchivedCodexThreads
} from './mobile-codex-thread-archive'
import { reopenMobileArchivedCodexThread } from './mobile-codex-vault-sync'
import { buildMobileProjectsGroupedView } from './mobile-codex-project-groups'
import { useSyncedMobileProjectGroupsByHost } from './use-synced-mobile-project-groups'
import {
  collectBotHomeWorktreeIds,
  resolvePlatformConnectionHealth,
  type MobileProjectsPlatform
} from './mobile-four-zone'
import { mobileHomeProjectsStyles } from './mobile-home-projects-styles'
import { MobileCodexProjectsContentBody } from './MobileCodexProjectGroupViews'
import { PlatformSegmentButton } from './MobileHomeProjectsRows'
import { MobileProjectsEmptyBody } from './MobileProjectsEmptyBody'
import { MobileHomeTabHeader, MobileHomeTabHeaderButton } from './MobileHomeTabHeader'
import { MobileProjectsAttentionSection } from './MobileProjectsAttentionSection'
import { partitionProjectAttentionRows } from './mobile-project-attention'

const SWIPE_THRESHOLD_PX = 42
const INITIAL_RECENT_LIMIT = 24

/** 4-zone merged Projects tab: swipe/tap between Win and Mac in pure Codex single-tree layout. */
export function MobileHomeProjectsTab(props: {
  platform: MobileProjectsPlatform
  onSelectPlatform: (platform: MobileProjectsPlatform) => void
  data: MobileHomeData
  winHosts: HostCatalogEntry[]
  macHosts: HostCatalogEntry[]
  bottomInset: number
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onOpenWorktree: (host: HostCatalogEntry, row: Worktree) => void
  onOpenAgent: (row: AgentListRow) => void
  onPairDesktop: () => void
  onOpenSettings: () => void
  onToggleClassicLayout: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data, platform, winHosts, macHosts, onSelectPlatform } = props

  const { viewMode, projectExpandOverrides, groupExpandOverrides, collapsedHosts, onlyActive } =
    useMobileCodexCollapseState()
  const syncedGroupsByDesktopHost = useSyncedMobileProjectGroupsByHost(data.worktreeInfo)
  const archivedThreads = useMobileArchivedCodexThreads()
  const [showAllRecent, setShowAllRecent] = useState(false)
  const clientOf = useCallback(
    (hostId: string) => data.allClients.find((entry) => entry.hostId === hostId)?.client ?? null,
    [data.allClients]
  )

  const botHomeWorktreeIds = useMemo(
    () => collectBotHomeWorktreeIds(data.bots.rows),
    [data.bots.rows]
  )

  const isWin = platform === 'win'
  const currentHosts = isWin ? winHosts : macHosts
  const inactiveHosts = isWin ? macHosts : winHosts
  const currentModel = useMemo(
    () =>
      buildMobileCodexProjectsModel({
        hosts: currentHosts,
        worktreeInfo: data.worktreeInfo,
        hostStates: data.hostStates,
        botHomeWorktreeIds,
        onlyActiveRecent: onlyActive,
        archivedThreads
      }),
    [
      archivedThreads,
      botHomeWorktreeIds,
      currentHosts,
      data.hostStates,
      data.worktreeInfo,
      onlyActive
    ]
  )
  useEffect(() => {
    rememberLiveMobileCodexThreads(currentModel.recentItems)
  }, [currentModel.recentItems])
  const inactiveCount = useMemo(
    () => countMobilePlatformProjects(inactiveHosts, data.worktreeInfo, botHomeWorktreeIds),
    [botHomeWorktreeIds, data.worktreeInfo, inactiveHosts]
  )
  const winCount = isWin ? currentModel.projects.length : inactiveCount
  const macCount = isWin ? inactiveCount : currentModel.projects.length
  const winHealth = useMemo(
    () => resolvePlatformConnectionHealth(winHosts, data.hostStates),
    [data.hostStates, winHosts]
  )
  const macHealth = useMemo(
    () => resolvePlatformConnectionHealth(macHosts, data.hostStates),
    [data.hostStates, macHosts]
  )

  const attention = useMemo(
    () =>
      partitionProjectAttentionRows({
        agentsNeedingYou: data.agentsNeedingYou,
        worktreeInfo: data.worktreeInfo,
        botHomeWorktreeIds,
        winHosts,
        macHosts
      }),
    [botHomeWorktreeIds, data.agentsNeedingYou, data.worktreeInfo, macHosts, winHosts]
  )
  const currentAttentionRows = isWin ? attention.win : attention.mac
  const currentHostNamesById = useMemo(
    () => new Map(currentHosts.map((host) => [host.id, host.name])),
    [currentHosts]
  )

  const multiHost = currentHosts.length > 1
  const currentConnecting = currentHosts.some((host) => data.hostStates[host.id] === 'connecting')

  const visibleProjects = useMemo(
    () =>
      onlyActive ? currentModel.projects.filter(projectHasLiveActivity) : currentModel.projects,
    [currentModel.projects, onlyActive]
  )
  const groupedView = useMemo(
    () =>
      buildMobileProjectsGroupedView({
        hosts: currentHosts,
        allProjects: currentModel.projects,
        visibleProjects,
        groupsByDesktopHost: syncedGroupsByDesktopHost,
        onlyActive
      }),
    [currentHosts, currentModel.projects, onlyActive, syncedGroupsByDesktopHost, visibleProjects]
  )
  const { singleHostGrouped, hostProjectGroups, visibleGroupCollapseKeys } = groupedView
  const collapsibleProjects = useMemo(
    () => visibleProjects.filter((p) => p.threads.length > 0 || p.items.length > 1),
    [visibleProjects]
  )
  const collapsibleProjectKeys = useMemo(
    () => collapsibleProjects.map((p) => p.key),
    [collapsibleProjects]
  )
  const anyCollapsibleExpanded =
    collapsibleProjects.some((p) => resolveMobileCodexProjectExpanded(p, projectExpandOverrides)) ||
    visibleGroupCollapseKeys.some((key) =>
      resolveMobileCodexProjectGroupExpanded(key, groupExpandOverrides)
    )

  const handlePressRecent = useCallback(
    (item: MobileCodexRecentRow) => {
      if (item.agentRow) {
        props.onOpenAgent(item.agentRow)
        return
      }
      if (item.archived) {
        void reopenMobileArchivedCodexThread({
          client: clientOf(item.host.id),
          item,
          onNavigate: (href) => data.router.push(href),
          onFallbackWorktree: () => {
            if (item.row) {
              props.onOpenWorktree(item.host, item.row)
            }
          }
        })
        return
      }
      if (item.row) {
        props.onOpenWorktree(item.host, item.row)
      }
    },
    [clientOf, data.router, props]
  )

  const swipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .activeOffsetX([-24, 24])
        .failOffsetY([-16, 16])
        .onEnd((event) => {
          if (event.translationX <= -SWIPE_THRESHOLD_PX && platform === 'win') {
            onSelectPlatform('mac')
          } else if (event.translationX >= SWIPE_THRESHOLD_PX && platform === 'mac') {
            onSelectPlatform('win')
          }
        }),
    [onSelectPlatform, platform]
  )

  const handleSegmentLongPress = (target: MobileProjectsPlatform) => {
    const targetHosts = target === 'win' ? winHosts : macHosts
    if (targetHosts.length > 0) {
      props.onOpenHostActions(targetHosts[0]!)
    } else {
      props.onPairDesktop()
    }
  }

  const header = (
    <MobileHomeTabHeader
      title="项目"
      trailing={
        <>
          <MobileHomeTabHeaderButton
            icon={LayoutGrid}
            accessibilityLabel="切换经典视图"
            onPress={props.onToggleClassicLayout}
          />
          <MobileHomeTabHeaderButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={props.onOpenSettings}
          />
        </>
      }
    />
  )

  const switcher = (
    <View
      style={[
        styles.switcherWrap,
        isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
      ]}
    >
      <View style={styles.switcherTrack} accessibilityRole="tablist">
        <PlatformSegmentButton
          label="Win"
          count={winCount}
          attentionCount={attention.win.length}
          health={winHealth}
          selected={isWin}
          onPress={() => onSelectPlatform('win')}
          onLongPress={() => handleSegmentLongPress('win')}
        />
        <PlatformSegmentButton
          label="Mac"
          count={macCount}
          attentionCount={attention.mac.length}
          health={macHealth}
          selected={!isWin}
          onPress={() => onSelectPlatform('mac')}
          onLongPress={() => handleSegmentLongPress('mac')}
        />
      </View>
    </View>
  )

  if (!data.hostCatalogLoaded) {
    return (
      <>
        {header}
        {switcher}
      </>
    )
  }

  const visibleRecent = showAllRecent
    ? currentModel.recentItems
    : currentModel.recentItems.slice(0, INITIAL_RECENT_LIMIT)
  const hiddenRecentCount = currentModel.recentItems.length - visibleRecent.length

  const body =
    currentHosts.length === 0 ||
    (currentModel.projects.length === 0 && currentModel.totalRecentCount === 0) ? (
      <MobileProjectsEmptyBody
        isWin={isWin}
        hosts={currentHosts}
        hostStates={data.hostStates}
        connecting={currentConnecting}
        onPairDesktop={props.onPairDesktop}
        onOpenHost={props.onOpenHost}
      />
    ) : (
      <ScrollView
        removeClippedSubviews
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          { paddingBottom: props.bottomInset },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
      >
        <MobileProjectsAttentionSection
          items={currentAttentionRows}
          hostNamesById={currentHostNamesById}
          multiHost={multiHost}
          onOpenAgent={props.onOpenAgent}
        />
        <View style={[styles.sectionHeaderRow, styles.sectionHeaderFirst]}>
          <Text style={styles.sectionHeaderTitle}>
            {viewMode === 'tree' ? '项目目录' : '最近任务'}
          </Text>
          <View style={styles.headerActions}>
            {viewMode === 'tree' &&
            (collapsibleProjectKeys.length > 0 || visibleGroupCollapseKeys.length > 0) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={anyCollapsibleExpanded ? '全部折叠目录' : '全部展开目录'}
                onPress={() =>
                  setMobileCodexAllProjectsExpanded(
                    collapsibleProjectKeys,
                    !anyCollapsibleExpanded,
                    visibleGroupCollapseKeys
                  )
                }
                style={styles.filterButton}
              >
                {anyCollapsibleExpanded ? (
                  <ChevronsDownUp size={14} color={colors.textMuted} />
                ) : (
                  <ChevronsUpDown size={14} color={colors.textMuted} />
                )}
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                viewMode === 'tree' ? '切换为按最近任务查看' : '切换为按项目目录查看'
              }
              onPress={() => setMobileCodexViewMode(viewMode === 'tree' ? 'recent' : 'tree')}
              style={styles.filterButton}
            >
              {viewMode === 'tree' ? (
                <Clock size={14} color={colors.textMuted} />
              ) : (
                <FolderTree size={14} color={colors.textMuted} />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={onlyActive ? '显示全部' : '仅显示进行中'}
              accessibilityState={{ selected: onlyActive }}
              onPress={toggleMobileCodexOnlyActive}
              style={[styles.filterButton, onlyActive && styles.filterButtonActive]}
            >
              <SlidersHorizontal
                size={14}
                color={onlyActive ? colors.textPrimary : colors.textMuted}
              />
            </Pressable>
          </View>
        </View>

        <MobileCodexProjectsContentBody
          viewMode={viewMode}
          visibleProjects={visibleProjects}
          hostProjectGroups={hostProjectGroups}
          singleHostGrouped={singleHostGrouped}
          clientOf={clientOf}
          visibleRecent={visibleRecent}
          hiddenRecentCount={hiddenRecentCount}
          hostStates={data.hostStates}
          collapsedHosts={collapsedHosts}
          projectExpandOverrides={projectExpandOverrides}
          groupExpandOverrides={groupExpandOverrides}
          onlyActive={onlyActive}
          onToggleHost={toggleMobileCodexHostCollapsed}
          onToggleGroup={toggleMobileCodexProjectGroupExpanded}
          onToggleProject={toggleMobileCodexProjectExpanded}
          onOpenWorktree={props.onOpenWorktree}
          onSelectThread={handlePressRecent}
          onShowAllRecent={() => setShowAllRecent(true)}
        />
      </ScrollView>
    )

  return (
    <View style={styles.screen}>
      {header}
      {switcher}
      <GestureDetector gesture={swipeGesture}>
        <View style={styles.swipeArea}>{body}</View>
      </GestureDetector>
    </View>
  )
}
