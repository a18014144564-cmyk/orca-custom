import {
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  FolderGit2,
  FolderTree,
  Laptop,
  LayoutGrid,
  Monitor,
  Plus,
  Settings,
  SlidersHorizontal
} from 'lucide-react-native'
import { useCallback, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import type { AgentListRow } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { homeListStylesSheet } from '../home-list-styles'
import type { MobileHomeData } from '../use-mobile-home-data'
import {
  resolveMobileCodexProjectExpanded,
  setMobileCodexAllProjectsExpanded,
  setMobileCodexViewMode,
  toggleMobileCodexHostCollapsed,
  toggleMobileCodexOnlyActive,
  toggleMobileCodexProjectExpanded,
  useMobileCodexCollapseState
} from './mobile-codex-collapse-state'
import { buildMobileCodexProjectsModel, countMobilePlatformProjects, type MobileCodexProjectRow, type MobileCodexRecentRow } from './mobile-codex-projects'
import { collectBotHomeWorktreeIds, resolvePlatformConnectionHealth, type MobileProjectsPlatform } from './mobile-four-zone'
import { mobileHomeProjectsStyles } from './mobile-home-projects-styles'
import { MobileCodexHostGroupView, MobileCodexProjectRowView, MobileCodexRecentRowView, PlatformSegmentButton } from './MobileHomeProjectsRows'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'
import { MobileHomeTabHeader, MobileHomeTabHeaderButton } from './MobileHomeTabHeader'
import { MobileProjectsAttentionSection } from './MobileProjectsAttentionSection'
import { partitionProjectAttentionRows } from './mobile-project-attention'

const SWIPE_THRESHOLD_PX = 42
const INITIAL_RECENT_LIMIT = 24

function projectHasLiveActivity(project: MobileCodexProjectRow): boolean {
  return project.statusTone !== 'idle' || project.unread || project.threads.some((t) => t.statusTone !== 'idle' || t.unread)
}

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
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data, platform, winHosts, macHosts, onSelectPlatform } = props

  const { viewMode, projectExpandOverrides, collapsedHosts, onlyActive } = useMobileCodexCollapseState()
  const [showAllRecent, setShowAllRecent] = useState(false)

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
        hosts: currentHosts, worktreeInfo: data.worktreeInfo, hostStates: data.hostStates,
        botHomeWorktreeIds, onlyActiveRecent: onlyActive
      }),
    [botHomeWorktreeIds, currentHosts, data.hostStates, data.worktreeInfo, onlyActive]
  )
  const inactiveCount = useMemo(
    () => countMobilePlatformProjects(inactiveHosts, data.worktreeInfo, botHomeWorktreeIds),
    [botHomeWorktreeIds, data.worktreeInfo, inactiveHosts]
  )
  const winCount = isWin ? currentModel.projects.length : inactiveCount
  const macCount = isWin ? inactiveCount : currentModel.projects.length
  const winHealth = useMemo(() => resolvePlatformConnectionHealth(winHosts, data.hostStates), [data.hostStates, winHosts])
  const macHealth = useMemo(() => resolvePlatformConnectionHealth(macHosts, data.hostStates), [data.hostStates, macHosts])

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
    () => (onlyActive ? currentModel.projects.filter(projectHasLiveActivity) : currentModel.projects),
    [currentModel.projects, onlyActive]
  )
  const collapsibleProjects = useMemo(
    () => visibleProjects.filter((p) => p.threads.length > 0 || p.items.length > 1),
    [visibleProjects]
  )
  const collapsibleProjectKeys = useMemo(() => collapsibleProjects.map((p) => p.key), [collapsibleProjects])
  const anyCollapsibleExpanded = collapsibleProjects.some((p) =>
    resolveMobileCodexProjectExpanded(p, projectExpandOverrides)
  )

  const hostProjectGroups = useMemo(() => {
    if (!multiHost) { return null }
    const byHost = new Map<string, { host: HostCatalogEntry; projects: MobileCodexProjectRow[] }>()
    for (const host of currentHosts) { byHost.set(host.id, { host, projects: [] }) }
    for (const project of visibleProjects) { byHost.get(project.host.id)?.projects.push(project) }
    return [...byHost.values()]
      .filter((group) => group.projects.length > 0)
      .sort((a, b) => {
        const aAtt = a.projects.some((p) => p.statusTone === 'attention') ? 1 : 0
        const bAtt = b.projects.some((p) => p.statusTone === 'attention') ? 1 : 0
        return bAtt - aAtt
      })
  }, [currentHosts, multiHost, visibleProjects])

  const handlePressRecent = useCallback(
    (item: MobileCodexRecentRow) => {
      if (item.agentRow) {
        props.onOpenAgent(item.agentRow)
        return
      }
      if (item.row) {
        props.onOpenWorktree(item.host, item.row)
      }
    },
    [props]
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
          <MobileHomeTabHeaderButton icon={LayoutGrid} accessibilityLabel="切换经典视图" onPress={props.onToggleClassicLayout} />
          <MobileHomeTabHeaderButton icon={Settings} accessibilityLabel={t('common.settings', 'Settings')} onPress={props.onOpenSettings} />
        </>
      }
    />
  )

  const switcher = (
    <View style={[styles.switcherWrap, isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }]}>
      <View style={styles.switcherTrack} accessibilityRole="tablist">
        <PlatformSegmentButton label="Win" count={winCount} attentionCount={attention.win.length} health={winHealth} selected={isWin} onPress={() => onSelectPlatform('win')} onLongPress={() => handleSegmentLongPress('win')} />
        <PlatformSegmentButton label="Mac" count={macCount} attentionCount={attention.mac.length} health={macHealth} selected={!isWin} onPress={() => onSelectPlatform('mac')} onLongPress={() => handleSegmentLongPress('mac')} />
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
    currentHosts.length === 0 ? (
      <View style={styles.emptyWrap}>
        <MobileHomeTabEmpty
          icon={isWin ? Monitor : Laptop}
          title={isWin ? '暂无 Windows 主机' : '暂无 Mac 主机'}
          message={
            isWin
              ? '配对 Windows 电脑后，这里将直接展示它的项目与单聊列表。'
              : '配对 Mac 电脑后，这里将直接展示它的项目与单聊列表。'
          }
        />
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.pairButton, pressed && styles.pairButtonPressed]}
          onPress={props.onPairDesktop}
        >
          <Plus size={16} color={colors.onAccent} />
          <Text style={styles.pairButtonText}>
            {isWin ? '配对 Windows 主机' : '配对 Mac 主机'}
          </Text>
        </Pressable>
      </View>
    ) : currentModel.projects.length === 0 && currentModel.totalRecentCount === 0 ? (
      currentConnecting ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color={colors.textSecondary} />
        </View>
      ) : (
        <View style={styles.emptyWrap}>
          <MobileHomeTabEmpty
            icon={FolderGit2}
            title={isWin ? '暂无可显示的 Win 项目' : '暂无可显示的 Mac 项目'}
            message={
              data.hostStates[currentHosts[0]!.id] === 'connected'
                ? '点击右下角 + 新建工作区，或在桌面端添加项目仓库。'
                : '长按上方平台标签或点下方按钮打开主机以同步项目列表。'
            }
          />
          {data.hostStates[currentHosts[0]!.id] !== 'connected' ? (
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [styles.pairButton, pressed && styles.pairButtonPressed]}
              onPress={() => props.onOpenHost(currentHosts[0]!)}
            >
              <Text style={styles.pairButtonText}>打开主机</Text>
            </Pressable>
          ) : null}
        </View>
      )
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
          <Text style={styles.sectionHeaderTitle}>{viewMode === 'tree' ? '线程' : '最近'}</Text>
          <View style={styles.headerActions}>
            {viewMode === 'tree' && collapsibleProjectKeys.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={anyCollapsibleExpanded ? '全部折叠项目' : '全部展开项目'}
                onPress={() => setMobileCodexAllProjectsExpanded(collapsibleProjectKeys, !anyCollapsibleExpanded)}
                style={styles.filterButton}
              >
                {anyCollapsibleExpanded ? <ChevronsDownUp size={14} color={colors.textMuted} /> : <ChevronsUpDown size={14} color={colors.textMuted} />}
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={viewMode === 'tree' ? '切换为按最近时间排序' : '切换为按项目分组'}
              onPress={() => setMobileCodexViewMode(viewMode === 'tree' ? 'recent' : 'tree')}
              style={styles.filterButton}
            >
              {viewMode === 'tree' ? <Clock size={14} color={colors.textMuted} /> : <FolderTree size={14} color={colors.textMuted} />}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={onlyActive ? '显示全部' : '仅显示进行中'}
              accessibilityState={{ selected: onlyActive }}
              onPress={toggleMobileCodexOnlyActive}
              style={[styles.filterButton, onlyActive && styles.filterButtonActive]}
            >
              <SlidersHorizontal size={14} color={onlyActive ? colors.textPrimary : colors.textMuted} />
            </Pressable>
          </View>
        </View>

        {viewMode === 'tree' ? (
          visibleProjects.length === 0 ? (
            <View style={homeListStyles.group}>
              <Text style={styles.recentEmptyText}>当前没有进行中的项目或对话</Text>
            </View>
          ) : hostProjectGroups ? (
            <View style={styles.hostGroupsWrap}>
              {hostProjectGroups.map(({ host, projects }) => (
                <MobileCodexHostGroupView
                  key={host.id}
                  host={host}
                  online={data.hostStates[host.id] === 'connected'}
                  projects={projects}
                  collapsed={collapsedHosts.has(host.id)}
                  projectExpandOverrides={projectExpandOverrides}
                  onlyActive={onlyActive}
                  onToggleHost={() => toggleMobileCodexHostCollapsed(host.id)}
                  onToggleProject={toggleMobileCodexProjectExpanded}
                  onOpenWorktree={props.onOpenWorktree}
                  onSelectThread={handlePressRecent}
                />
              ))}
            </View>
          ) : (
            <View style={homeListStyles.group}>
              {visibleProjects.map((project, index) => {
                const expanded = resolveMobileCodexProjectExpanded(project, projectExpandOverrides)
                return (
                  <MobileCodexProjectRowView
                    key={project.key}
                    project={project}
                    multiHost={false}
                    expanded={expanded}
                    onlyActive={onlyActive}
                    separated={index > 0}
                    onToggleExpand={() => toggleMobileCodexProjectExpanded(project.key, expanded)}
                    onOpenWorktree={props.onOpenWorktree}
                    onSelectThread={handlePressRecent}
                  />
                )
              })}
            </View>
          )
        ) : (
          <View style={homeListStyles.group}>
            {visibleRecent.length === 0 ? (
              <Text style={styles.recentEmptyText}>
                {onlyActive ? '当前没有进行中的单聊' : '暂无最近单聊'}
              </Text>
            ) : (
              <>
                {visibleRecent.map((item, index) => (
                  <MobileCodexRecentRowView
                    key={item.key}
                    item={item}
                    separated={index > 0}
                    onPress={() => handlePressRecent(item)}
                  />
                ))}
                {hiddenRecentCount > 0 ? (
                  <>
                    <View style={homeListStyles.separator} />
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setShowAllRecent(true)}
                      style={({ pressed }) => [styles.showMoreRow, pressed && styles.rowPressed]}
                    >
                      <Text style={styles.showMoreText}>展开其余 {hiddenRecentCount} 条…</Text>
                    </Pressable>
                  </>
                ) : null}
              </>
            )}
          </View>
        )}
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
