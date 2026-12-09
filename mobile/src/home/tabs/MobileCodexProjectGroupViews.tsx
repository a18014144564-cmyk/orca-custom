import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { spacing, type MobilePalette } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { homeListStylesSheet } from '../home-list-styles'
import {
  resolveMobileCodexProjectExpanded,
  resolveMobileCodexProjectGroupExpanded
} from './mobile-codex-collapse-state'
import type {
  MobileCodexProjectGroupSection,
  MobileHostGroupedEntry,
  MobileHostGroupedProjects
} from './mobile-codex-project-groups'
import type {
  MobileCodexProjectRow,
  MobileCodexRecentRow,
  MobileCodexTone
} from './mobile-codex-projects'
import { mobileHomeProjectsStyles } from './mobile-home-projects-styles'
import {
  MobileCodexHostGroupView,
  MobileCodexProjectRowView,
  MobileCodexRecentRowView
} from './MobileHomeProjectsRows'

const categoryGroupStyles = themedStyleSheet((colors) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 38,
    paddingHorizontal: spacing.md,
    paddingVertical: 8
  },
  title: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary
  },
  children: {
    marginLeft: 14,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.borderSubtle,
    paddingLeft: 4
  },
  emptyText: {
    fontSize: 12,
    color: colors.textMuted,
    paddingHorizontal: spacing.md,
    paddingVertical: 8
  },
  ungroupedLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textMuted,
    paddingHorizontal: spacing.md,
    paddingTop: 8,
    paddingBottom: 2
  }
}))

function categoryToneColor(tone: MobileCodexTone, colors: MobilePalette): string | null {
  if (tone === 'working' || tone === 'attention') {
    return colors.statusAmber
  }
  if (tone === 'active') {
    return colors.statusGreen
  }
  return null
}

const MobileCodexProjectGroupSectionView = memo(function MobileCodexProjectGroupSectionView(props: {
  section: MobileCodexProjectGroupSection
  clientOf?: (hostId: string) => RpcClient | null
  expanded: boolean
  projectExpandOverrides: Readonly<Record<string, boolean>>
  onlyActive: boolean
  separated: boolean
  onToggleGroup: () => void
  onToggleProject: (projectKey: string, currentlyExpanded: boolean) => void
  onOpenWorktree: (host: HostCatalogEntry, row: Worktree) => void
  onSelectThread: (item: MobileCodexRecentRow) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const groupStyles = useThemedStyles(categoryGroupStyles)
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const { section, expanded } = props
  const collapsedDot = !expanded ? categoryToneColor(section.statusTone, colors) : null

  return (
    <View>
      {props.separated ? <View style={homeListStyles.separator} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${section.group.name}，${section.projectCount} 个项目`}
        accessibilityState={{ expanded }}
        onPress={props.onToggleGroup}
        style={({ pressed }) => [groupStyles.header, pressed && styles.rowPressed]}
      >
        {expanded ? (
          <ChevronDown size={14} color={colors.textMuted} />
        ) : (
          <ChevronRight size={14} color={colors.textMuted} />
        )}
        <Text style={groupStyles.title} numberOfLines={1}>
          {section.group.name}
        </Text>
        <View style={styles.codexTrailing}>
          {collapsedDot ? (
            <View style={[styles.treeDot, { backgroundColor: collapsedDot }]} />
          ) : null}
          {!expanded && section.unread ? <View style={styles.unreadDot} /> : null}
          <Text style={styles.hostGroupCount}>{section.projectCount}</Text>
        </View>
      </Pressable>
      {expanded ? (
        <View style={groupStyles.children}>
          {section.projects.length === 0 ? (
            <Text style={groupStyles.emptyText}>暂无项目</Text>
          ) : (
            section.projects.map((project, index) => {
              const projectExpanded = resolveMobileCodexProjectExpanded(
                project,
                props.projectExpandOverrides
              )
              return (
                <MobileCodexProjectRowView
                  key={project.key}
                  project={project}
                  client={props.clientOf?.(project.host.id)}
                  multiHost={false}
                  expanded={projectExpanded}
                  onlyActive={props.onlyActive}
                  separated={index > 0}
                  onToggleExpand={() => props.onToggleProject(project.key, projectExpanded)}
                  onOpenWorktree={props.onOpenWorktree}
                  onSelectThread={props.onSelectThread}
                />
              )
            })
          )}
        </View>
      ) : null}
    </View>
  )
})

export const MobileCodexHostGroupedProjectsView = memo(
  function MobileCodexHostGroupedProjectsView(props: {
    grouped: MobileHostGroupedProjects
    clientOf?: (hostId: string) => RpcClient | null
    projectExpandOverrides: Readonly<Record<string, boolean>>
    groupExpandOverrides: Readonly<Record<string, boolean>>
    onlyActive: boolean
    onToggleGroup: (collapseKey: string, currentlyExpanded: boolean) => void
    onToggleProject: (projectKey: string, currentlyExpanded: boolean) => void
    onOpenWorktree: (host: HostCatalogEntry, row: Worktree) => void
    onSelectThread: (item: MobileCodexRecentRow) => void
  }) {
    const groupStyles = useThemedStyles(categoryGroupStyles)
    const homeListStyles = useThemedStyles(homeListStylesSheet)
    const { grouped } = props
    if (grouped.groups.length === 0) {
      return (
        <>
          {grouped.ungroupedProjects.map((project, index) => {
            const expanded = resolveMobileCodexProjectExpanded(
              project,
              props.projectExpandOverrides
            )
            return (
              <MobileCodexProjectRowView
                key={project.key}
                project={project}
                client={props.clientOf?.(project.host.id)}
                multiHost={false}
                expanded={expanded}
                onlyActive={props.onlyActive}
                separated={index > 0}
                onToggleExpand={() => props.onToggleProject(project.key, expanded)}
                onOpenWorktree={props.onOpenWorktree}
                onSelectThread={props.onSelectThread}
              />
            )
          })}
        </>
      )
    }

    return (
      <>
        {grouped.groups.map((section, index) => {
          const expanded = resolveMobileCodexProjectGroupExpanded(
            section.collapseKey,
            props.groupExpandOverrides
          )
          return (
            <MobileCodexProjectGroupSectionView
              key={section.collapseKey}
              section={section}
              clientOf={props.clientOf}
              expanded={expanded}
              projectExpandOverrides={props.projectExpandOverrides}
              onlyActive={props.onlyActive}
              separated={index > 0}
              onToggleGroup={() => props.onToggleGroup(section.collapseKey, expanded)}
              onToggleProject={props.onToggleProject}
              onOpenWorktree={props.onOpenWorktree}
              onSelectThread={props.onSelectThread}
            />
          )
        })}
        {grouped.ungroupedProjects.length > 0 ? (
          <View>
            <View style={homeListStyles.separator} />
            <Text style={groupStyles.ungroupedLabel}>未分组</Text>
            {grouped.ungroupedProjects.map((project, index) => {
              const expanded = resolveMobileCodexProjectExpanded(
                project,
                props.projectExpandOverrides
              )
              return (
                <MobileCodexProjectRowView
                  key={project.key}
                  project={project}
                  client={props.clientOf?.(project.host.id)}
                  multiHost={false}
                  expanded={expanded}
                  onlyActive={props.onlyActive}
                  separated={index > 0}
                  onToggleExpand={() => props.onToggleProject(project.key, expanded)}
                  onOpenWorktree={props.onOpenWorktree}
                  onSelectThread={props.onSelectThread}
                />
              )
            })}
          </View>
        ) : null}
      </>
    )
  }
)

export const MobileCodexProjectsContentBody = memo(function MobileCodexProjectsContentBody(props: {
  viewMode: 'tree' | 'recent'
  visibleProjects: readonly MobileCodexProjectRow[]
  hostProjectGroups: readonly MobileHostGroupedEntry[] | null
  singleHostGrouped: MobileHostGroupedProjects | null
  clientOf?: (hostId: string) => RpcClient | null
  visibleRecent: readonly MobileCodexRecentRow[]
  hiddenRecentCount: number
  hostStates: Readonly<Record<string, ConnectionState>>
  collapsedHosts: ReadonlySet<string>
  projectExpandOverrides: Readonly<Record<string, boolean>>
  groupExpandOverrides: Readonly<Record<string, boolean>>
  onlyActive: boolean
  onToggleHost: (hostId: string) => void
  onToggleGroup: (collapseKey: string, currentlyExpanded: boolean) => void
  onToggleProject: (projectKey: string, currentlyExpanded: boolean) => void
  onOpenWorktree: (host: HostCatalogEntry, row: Worktree) => void
  onSelectThread: (item: MobileCodexRecentRow) => void
  onShowAllRecent: () => void
}) {
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const homeListStyles = useThemedStyles(homeListStylesSheet)

  if (props.viewMode === 'tree') {
    if (props.visibleProjects.length === 0) {
      return (
        <View style={homeListStyles.group}>
          <Text style={styles.recentEmptyText}>当前没有进行中的项目或对话</Text>
        </View>
      )
    }
    if (props.hostProjectGroups) {
      return (
        <View style={styles.hostGroupsWrap}>
          {props.hostProjectGroups.map(({ host, projects, grouped }) => (
            <MobileCodexHostGroupView
              key={host.id}
              host={host}
              online={props.hostStates[host.id] === 'connected'}
              projects={projects}
              collapsed={props.collapsedHosts.has(host.id)}
              onToggleHost={() => props.onToggleHost(host.id)}
            >
              <MobileCodexHostGroupedProjectsView
                grouped={grouped}
                clientOf={props.clientOf}
                projectExpandOverrides={props.projectExpandOverrides}
                groupExpandOverrides={props.groupExpandOverrides}
                onlyActive={props.onlyActive}
                onToggleGroup={props.onToggleGroup}
                onToggleProject={props.onToggleProject}
                onOpenWorktree={props.onOpenWorktree}
                onSelectThread={props.onSelectThread}
              />
            </MobileCodexHostGroupView>
          ))}
        </View>
      )
    }
    if (!props.singleHostGrouped) {
      return null
    }
    return (
      <View style={homeListStyles.group}>
        <MobileCodexHostGroupedProjectsView
          grouped={props.singleHostGrouped}
          clientOf={props.clientOf}
          projectExpandOverrides={props.projectExpandOverrides}
          groupExpandOverrides={props.groupExpandOverrides}
          onlyActive={props.onlyActive}
          onToggleGroup={props.onToggleGroup}
          onToggleProject={props.onToggleProject}
          onOpenWorktree={props.onOpenWorktree}
          onSelectThread={props.onSelectThread}
        />
      </View>
    )
  }

  return (
    <View style={homeListStyles.group}>
      {props.visibleRecent.length === 0 ? (
        <Text style={styles.recentEmptyText}>
          {props.onlyActive ? '当前没有进行中的单聊' : '暂无最近单聊'}
        </Text>
      ) : (
        <>
          {props.visibleRecent.map((item, index) => (
            <MobileCodexRecentRowView
              key={item.key}
              item={item}
              separated={index > 0}
              onPress={() => props.onSelectThread(item)}
            />
          ))}
          {props.hiddenRecentCount > 0 ? (
            <>
              <View style={homeListStyles.separator} />
              <Pressable
                accessibilityRole="button"
                onPress={props.onShowAllRecent}
                style={({ pressed }) => [styles.showMoreRow, pressed && styles.rowPressed]}
              >
                <Text style={styles.showMoreText}>展开其余 {props.hiddenRecentCount} 条…</Text>
              </Pressable>
            </>
          ) : null}
        </>
      )}
    </View>
  )
})
