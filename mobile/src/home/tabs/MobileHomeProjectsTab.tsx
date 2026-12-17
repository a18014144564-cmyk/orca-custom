import {
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  FolderTree,
  SlidersHorizontal
} from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Pressable, ScrollView, Text, View } from 'react-native'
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
import { projectHasLiveActivity } from './mobile-codex-project-activity'
import {
  rememberLiveMobileCodexThreads,
  useMobileArchivedCodexThreads
} from './mobile-codex-thread-archive'
import { useMobileProjectHistoryIntent } from './mobile-codex-vault-sync'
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
import { MobileFourZoneTrailing } from '../MobileHomeTabContent'
import { MobileHomeTabHeader } from './MobileHomeTabHeader'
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
  const { worktreeInfo, hostStates } = data

  const { viewMode, projectExpandOverrides, groupExpandOverrides, collapsedHosts, onlyActive } =
    useMobileCodexCollapseState()
  const syncedGroupsByDesktopHost = useSyncedMobileProjectGroupsByHost(worktreeInfo)
  const archivedThreads = useMobileArchivedCodexThreads()
  const [showAllRecent, setShowAllRecent] = useState(false)
  const clientOf = useCallback(
    (hostId: string) => data.allClients.find((entry) => entry.hostId === hostId)?.client ?? null,
    [data.allClients]
  )

  const botHomeWorktreeIds = useMemo(
    () => collectBotHomeWorktreeIds(data.bots.rows, true),
    [data.bots.rows]
  )

  const isWin = platform === 'win'
  const currentHosts = isWin ? winHosts : macHosts
  const inactiveHosts = isWin ? macHosts : winHosts
  const currentModel = useMemo(
    () =>
      buildMobileCodexProjectsModel({
        hosts: currentHosts,
        worktreeInfo,
        hostStates,
        botHomeWorktreeIds,
        onlyActiveRecent: onlyActive,
        archivedThreads
      }),
    [archivedThreads, botHomeWorktreeIds, currentHosts, hostStates, worktreeInfo, onlyActive]
  )
  useEffect(() => {
    rememberLiveMobileCodexThreads(currentModel.recentItems)
  }, [currentModel.recentItems])
  const inactiveCount = useMemo(
    () => countMobilePlatformProjects(inactiveHosts, worktreeInfo, botHomeWorktreeIds),
    [botHomeWorktreeIds, worktreeInfo, inactiveHosts]
  )
  const winCount = isWin ? currentModel.projects.length : inactiveCount
  const macCount = isWin ? inactiveCount : currentModel.projects.length
  const winHealth = useMemo(
    () => resolvePlatformConnectionHealth(winHosts, hostStates),
    [hostStates, winHosts]
  )
  const macHealth = useMemo(
    () => resolvePlatformConnectionHealth(macHosts, hostStates),
    [hostStates, macHosts]
  )

  const attention = useMemo(
    () =>
      partitionProjectAttentionRows({
        agentsNeedingYou: data.agentsNeedingYou,
        worktreeInfo,
        botHomeWorktreeIds,
        winHosts,
        macHosts
      }),
    [botHomeWorktreeIds, data.agentsNeedingYou, worktreeInfo, macHosts, winHosts]
  )
  const currentAttentionRows = isWin ? attention.win : attention.mac
  const currentHostNamesById = useMemo(
    () => new Map(currentHosts.map((host) => [host.id, host.name])),
    [currentHosts]
  )

  const multiHost = currentHosts.length > 1
  const currentConnecting = currentHosts.some((host) => hostStates[host.id] === 'connecting')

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
    () =>
      onlyActive
        ? visibleProjects.filter((p) => p.threads.length > 0 || p.items.length > 1)
        : visibleProjects,
    [onlyActive, visibleProjects]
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

  const openHistory = useMobileProjectHistoryIntent(
    platform,
    clientOf,
    (href) => data.router.push(href),
    () =>
      Alert.alert(
        t(
          'fourZone.historyOpenFailed',
          'Could not open this chat. Check the connection and try again.'
        )
      )
  )
  const handlePressRecent = useCallback(
    (item: MobileCodexRecentRow) => {
      openHistory(item.archived ? item : undefined)
      if (item.agentRow) {
        props.onOpenAgent(item.agentRow)
      } else if (!item.archived && item.row) {
        props.onOpenWorktree(item.host, item.row)
      }
    },
    [openHistory, props]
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
      title={t('fourZone.projects', 'Projects')}
      trailing={
        <MobileFourZoneTrailing
          onToggleLayoutMode={props.onToggleClassicLayout}
          onOpenSettings={props.onOpenSettings}
          settingsLabel={t('common.settings', 'Settings')}
        />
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
          label={t('fourZone.win', 'Win')}
          count={winCount}
          attentionCount={attention.win.length}
          health={winHealth}
          selected={isWin}
          onPress={() => onSelectPlatform('win')}
          onLongPress={() => handleSegmentLongPress('win')}
        />
        <PlatformSegmentButton
          label={t('fourZone.mac', 'Mac')}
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
        hostStates={hostStates}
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
            {viewMode === 'tree'
              ? t('fourZone.projectDirectory', 'Project directory')
              : t('fourZone.recentTasks', 'Recent tasks')}
          </Text>
          <View style={styles.headerActions}>
            {viewMode === 'tree' &&
            (collapsibleProjectKeys.length > 0 || visibleGroupCollapseKeys.length > 0) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  anyCollapsibleExpanded
                    ? t('fourZone.collapseAllFolders', 'Collapse all folders')
                    : t('fourZone.expandAllFolders', 'Expand all folders')
                }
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
                viewMode === 'tree'
                  ? t('fourZone.switchToRecentTasks', 'Switch to recent tasks')
                  : t('fourZone.switchToProjectDirectory', 'Switch to project directory')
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
              accessibilityLabel={
                onlyActive
                  ? t('fourZone.showAllAlt', 'Show all')
                  : t('fourZone.activeOnly', 'Active only')
              }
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
          hostStates={hostStates}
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
