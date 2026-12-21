import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  GitBranch,
  History
} from 'lucide-react-native'
import { memo, useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { MobilePalette } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { homeListStylesSheet } from '../home-list-styles'
import {
  formatMobileRelativeTime,
  projectIsWorking,
  projectItemTone,
  type MobileCodexProjectRow,
  type MobileCodexRecentRow,
  type MobileCodexTone
} from './mobile-codex-projects'
import { useMobileProjectVaultSync } from './mobile-codex-vault-sync'
import type { PlatformConnectionHealth } from './mobile-four-zone'
import { mobileHomeProjectsStyles } from './mobile-home-projects-styles'
import { MobileProjectNewTaskButton } from './MobileProjectNewTaskButton'

const INITIAL_PROJECT_THREADS = 3

function cleanBranchName(branch: string | null | undefined): string | null {
  if (!branch) {
    return null
  }
  const trimmed = branch.replace(/^refs\/heads\//, '').trim()
  return trimmed.length > 0 ? trimmed : null
}

function toneColor(tone: MobileCodexTone, colors: MobilePalette, unread: boolean): string | null {
  if (tone === 'attention') {
    return colors.statusAmber
  }
  if (tone === 'working') {
    return colors.statusGreen
  }
  return unread ? colors.accentBlue : null
}

export function ProjectActivityDots(props: { working: boolean; attention: boolean }) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  return (
    <>
      {props.working ? (
        <View style={[styles.treeDot, { backgroundColor: colors.statusGreen }]} />
      ) : null}
      {props.attention ? (
        <View style={[styles.treeDot, { backgroundColor: colors.statusAmber }]} />
      ) : null}
    </>
  )
}

function isLiveThread(item: MobileCodexRecentRow): boolean {
  return item.statusTone === 'working' || item.statusTone === 'attention' || item.unread
}

export const MobileCodexProjectRowView = memo(function MobileCodexProjectRowView(props: {
  project: MobileCodexProjectRow
  client?: RpcClient | null
  multiHost: boolean
  expanded: boolean
  onlyActive: boolean
  separated: boolean
  creatingTask?: boolean
  onToggleExpand: () => void
  onOpenWorktree: (host: HostCatalogEntry, row: Worktree) => void
  onNewTask?: (project: MobileCodexProjectRow) => void
  onSelectThread: (item: MobileCodexRecentRow) => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_PROJECT_THREADS)
  const { project } = props
  const history = useMobileProjectVaultSync(
    props.client ?? null,
    project,
    props.expanded && !props.onlyActive
  )
  const label = props.multiHost ? `${project.repo} · ${project.host.name}` : project.repo

  const filteredThreads = props.onlyActive ? project.threads.filter(isLiveThread) : project.threads
  const coveredWorktreeIds = new Set(filteredThreads.map((item) => item.worktreeId))
  const extraItems =
    project.items.length > 1
      ? project.items.filter(
          (item) =>
            !coveredWorktreeIds.has(item.row.worktreeId) &&
            (!props.onlyActive || item.working || item.active || item.unread)
        )
      : []

  const hasChildren = !props.onlyActive || filteredThreads.length > 0 || extraItems.length > 0
  const childrenVisible = hasChildren && props.expanded
  const visibleThreads = filteredThreads.slice(0, visibleLimit)
  const hiddenThreadCount = filteredThreads.length - visibleThreads.length

  return (
    <View>
      {props.separated ? <View style={homeListStyles.separator} /> : null}
      <View style={styles.codexProjectRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => {
            if (hasChildren) {
              props.onToggleExpand()
            } else {
              props.onOpenWorktree(project.host, project.primaryItem.row)
            }
          }}
          onLongPress={() => props.onOpenWorktree(project.host, project.primaryItem.row)}
          style={({ pressed }) => [styles.codexProjectMain, pressed && styles.rowPressed]}
        >
          <View style={styles.folderIconWrap}>
            {childrenVisible ? (
              <FolderOpen size={16} color={colors.textMuted} />
            ) : (
              <Folder size={16} color={colors.textMuted} />
            )}
          </View>
          <Text style={styles.codexProjectTitle} numberOfLines={1}>
            {label}
          </Text>
          <View style={styles.codexTrailing}>
            <ProjectActivityDots
              working={projectIsWorking(project)}
              attention={project.statusTone === 'attention'}
            />
            {!childrenVisible && project.unread ? <View style={styles.unreadDot} /> : null}
            {!childrenVisible && filteredThreads.length + extraItems.length > 0 ? (
              <Text style={styles.hostGroupCount}>
                {filteredThreads.length + extraItems.length}
              </Text>
            ) : null}
          </View>
        </Pressable>
        {props.onNewTask ? (
          <MobileProjectNewTaskButton
            projectLabel={label}
            creating={props.creatingTask}
            onPress={() => props.onNewTask?.(project)}
          />
        ) : null}
      </View>

      {childrenVisible ? (
        <View style={styles.treeThreadList}>
          {visibleThreads.map((thread) => {
            const relTime = formatMobileRelativeTime(thread.timestamp)
            const dot = toneColor(thread.statusTone, colors, thread.unread)
            return (
              <Pressable
                key={thread.key}
                accessibilityRole="button"
                accessibilityLabel={thread.title}
                onPress={() => props.onSelectThread(thread)}
                style={({ pressed }) => [styles.treeThreadRow, pressed && styles.rowPressed]}
              >
                <View style={styles.treeDotSlot}>
                  {thread.archived ? (
                    <History size={11} color={colors.textMuted} />
                  ) : dot ? (
                    <View style={[styles.treeDot, { backgroundColor: dot }]} />
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.treeThreadTitle,
                    thread.archived && { color: colors.textSecondary }
                  ]}
                  numberOfLines={1}
                >
                  {thread.title}
                </Text>
                {thread.statusTone === 'attention' ? (
                  <View style={styles.attentionTag}>
                    <Text style={styles.attentionTagText}>{t('fourZone.pending', 'Pending')}</Text>
                  </View>
                ) : null}
                {relTime ? (
                  <Text style={styles.treeThreadTime} numberOfLines={1}>
                    {relTime}
                  </Text>
                ) : null}
              </Pressable>
            )
          })}

          {extraItems.map((item) => {
            const branch = cleanBranchName(item.row.branch)
            const name = item.row.displayName?.trim() || branch || project.repo
            const dot = toneColor(projectItemTone(item), colors, item.unread)
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={name}
                onPress={() => props.onOpenWorktree(item.host, item.row)}
                style={({ pressed }) => [styles.branchRow, pressed && styles.rowPressed]}
              >
                <GitBranch size={12} color={colors.textMuted} />
                <Text style={styles.branchLabel} numberOfLines={1}>
                  {name}
                </Text>
                {dot ? <View style={[styles.branchDot, { backgroundColor: dot }]} /> : null}
              </Pressable>
            )
          })}

          {hiddenThreadCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setVisibleLimit((limit) => limit + 20)}
              style={({ pressed }) => [styles.treeShowMoreRow, pressed && styles.rowPressed]}
            >
              <Text style={styles.showMoreText}>
                {t('fourZone.showMoreHistory', 'Show more ({{remaining}} remaining)', {
                  remaining: hiddenThreadCount
                })}
              </Text>
            </Pressable>
          ) : null}
          {!props.onlyActive ? (
            <View>
              {history.status !== 'ready' || !filteredThreads.length ? (
                <Text style={styles.showMoreText} accessibilityLiveRegion="polite">
                  {history.status === 'loading'
                    ? t('fourZone.scanningHistory', 'Scanning history…')
                    : history.status === 'offline' || history.status === 'error'
                      ? t(
                          'fourZone.historyUnavailable',
                          'History is unavailable. Cached chats are kept.'
                        )
                      : history.status === 'partial'
                        ? t('fourZone.historyPartial', 'More history may be available.')
                        : t('fourZone.noProjectHistory', 'No project chats found.')}
                </Text>
              ) : null}
              {history.status !== 'loading' && history.status !== 'offline' ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => history.refresh()}
                  style={styles.treeShowMoreRow}
                >
                  <Text style={styles.showMoreText}>
                    {t('fourZone.rescanHistory', 'Rescan history')}
                  </Text>
                </Pressable>
              ) : null}
              {(history.status === 'partial' || history.status === 'ready') && !history.deep ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => history.refresh(true)}
                  style={styles.treeShowMoreRow}
                >
                  <Text style={styles.showMoreText}>
                    {t('fourZone.scanOlderHistory', 'Scan older history')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  )
})

export const MobileCodexRecentRowView = memo(function MobileCodexRecentRowView(props: {
  item: MobileCodexRecentRow
  separated: boolean
  onPress: () => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const { item } = props
  const relTime = formatMobileRelativeTime(item.timestamp)
  const dot = toneColor(item.statusTone, colors, item.unread)

  return (
    <View>
      {props.separated ? <View style={homeListStyles.separator} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.projectName}，${item.title}`}
        onPress={props.onPress}
        style={({ pressed }) => [styles.codexRecentRow, pressed && styles.rowPressed]}
      >
        <View style={styles.treeDotSlot}>
          {dot ? <View style={[styles.treeDot, { backgroundColor: dot }]} /> : null}
        </View>
        <Text style={styles.codexRecentTitle} numberOfLines={1}>
          {item.title}
        </Text>
        {item.title !== item.projectName ? (
          <Text style={styles.treeProjectMeta} numberOfLines={1}>
            {item.projectName}
          </Text>
        ) : null}
        {relTime ? (
          <Text style={styles.codexRecentTime} numberOfLines={1}>
            {relTime}
          </Text>
        ) : null}
      </Pressable>
    </View>
  )
})

export const MobileCodexHostGroupView = memo(function MobileCodexHostGroupView(props: {
  host: HostCatalogEntry
  online: boolean
  projects: readonly MobileCodexProjectRow[]
  collapsed: boolean
  onToggleHost: () => void
  children: ReactNode
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  return (
    <View style={homeListStyles.group}>
      <Pressable
        accessibilityRole="button"
        onPress={props.onToggleHost}
        style={({ pressed }) => [styles.hostGroupHeader, pressed && styles.rowPressed]}
      >
        {props.collapsed ? (
          <ChevronRight size={14} color={colors.textMuted} />
        ) : (
          <ChevronDown size={14} color={colors.textMuted} />
        )}
        <View
          style={[
            styles.hostDot,
            { backgroundColor: props.online ? colors.statusGreen : colors.textMuted }
          ]}
        />
        <Text style={styles.hostGroupTitle} numberOfLines={1}>
          {props.host.name}
        </Text>
        <Text style={styles.hostGroupCount}>{props.projects.length}</Text>
      </Pressable>
      {!props.collapsed ? <View style={styles.hostGroupChildren}>{props.children}</View> : null}
    </View>
  )
})

export const PlatformSegmentButton = memo(function PlatformSegmentButton(props: {
  label: string
  count: number
  attentionCount?: number
  health: PlatformConnectionHealth
  selected: boolean
  onPress: () => void
  onLongPress: () => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileHomeProjectsStyles)
  const dotColor = props.health === 'healthy' ? colors.statusGreen : colors.statusRed
  const attentionCount = props.attentionCount ?? 0
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={`${props.label}，${props.health === 'healthy' ? '已连接' : '连接异常'}${props.count > 0 ? `，${props.count} 个项目` : ''}${attentionCount > 0 ? `，${attentionCount} 项待处理` : ''}`}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      style={({ pressed }) => [
        styles.segment,
        props.selected && styles.segmentSelected,
        pressed && styles.segmentPressed
      ]}
    >
      <View style={[styles.healthDot, { backgroundColor: dotColor }]} />
      <Text
        style={[styles.segmentLabel, props.selected && styles.segmentLabelSelected]}
        numberOfLines={1}
      >
        {props.label}
      </Text>
      {attentionCount > 0 ? (
        <View style={styles.attentionBadge}>
          <Text style={styles.attentionBadgeText}>
            {attentionCount > 99 ? '99+' : attentionCount}
          </Text>
        </View>
      ) : null}
      {props.count > 0 ? (
        <View style={[styles.countPill, props.selected && styles.countPillSelected]}>
          <Text style={[styles.countText, props.selected && styles.countTextSelected]}>
            {props.count}
          </Text>
        </View>
      ) : null}
    </Pressable>
  )
})
