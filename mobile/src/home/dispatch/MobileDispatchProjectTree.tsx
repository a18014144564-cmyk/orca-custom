import { useState } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderGit2, FolderOpen } from 'lucide-react-native'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type {
  MobileDispatchTargetHost,
  MobileDispatchTargetProject
} from './use-mobile-dispatch-targets'

function projectMatchesQuery(project: MobileDispatchTargetProject, needle: string): boolean {
  if (!needle) {
    return true
  }
  if (project.repoName.toLowerCase().includes(needle)) {
    return true
  }
  return project.worktrees.some(
    (wt) =>
      wt.name.toLowerCase().includes(needle) ||
      (wt.branch ? wt.branch.toLowerCase().includes(needle) : false)
  )
}

export function MobileDispatchProjectTree(props: {
  host: MobileDispatchTargetHost
  query: string
  onSelectProject: (project: MobileDispatchTargetProject) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const needle = props.query.trim().toLowerCase()

  const filteredGroups = props.host.projectGroups
    .map((group) => ({
      ...group,
      projects: group.projects.filter((project) => projectMatchesQuery(project, needle))
    }))
    .filter((group) => group.projects.length > 0)

  const filteredUngrouped = props.host.ungroupedProjects.filter((project) =>
    projectMatchesQuery(project, needle)
  )

  if (filteredGroups.length === 0 && filteredUngrouped.length === 0) {
    return <Text style={styles.empty}>{t('dispatch.noProjects', 'No projects mounted')}</Text>
  }

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) {
        next.delete(groupId)
      } else {
        next.add(groupId)
      }
      return next
    })
  }

  const renderProjectRow = (project: MobileDispatchTargetProject, nested: boolean) => {
    const cleanBranch = project.primaryWorktree.branch
    const metaParts: string[] = []
    if (project.openWindowCount > 0) {
      metaParts.push(
        t('dispatch.openWindowsCount', '{{count}} open window(s)', {
          count: project.openWindowCount
        })
      )
    } else if (cleanBranch) {
      metaParts.push(cleanBranch)
    }
    if (project.worktrees.length > 1) {
      metaParts.push(
        t('dispatch.branchesCount', '{{count}} branches', {
          count: project.worktrees.length
        })
      )
    }
    return (
      <Pressable
        key={project.key}
        style={[styles.projectRow, nested && styles.projectRowNested]}
        onPress={() => props.onSelectProject(project)}
      >
        <FolderGit2 size={15} color={colors.textMuted} />
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {project.repoName}
          </Text>
          {metaParts.length > 0 ? (
            <Text style={styles.rowSub} numberOfLines={1}>
              {metaParts.join(' · ')}
            </Text>
          ) : null}
        </View>
      </Pressable>
    )
  }

  return (
    <View style={styles.container}>
      {filteredGroups.map((group) => {
        const expanded = needle.length > 0 || expandedGroups.has(group.id)
        return (
          <View key={group.id} style={styles.groupBlock}>
            <Pressable style={styles.groupRow} onPress={() => toggleGroup(group.id)}>
              {expanded ? (
                <ChevronDown size={14} color={colors.textMuted} />
              ) : (
                <ChevronRight size={14} color={colors.textMuted} />
              )}
              {expanded ? (
                <FolderOpen size={15} color={colors.textMuted} />
              ) : (
                <Folder size={15} color={colors.textMuted} />
              )}
              <Text style={styles.groupName} numberOfLines={1}>
                {group.name}
              </Text>
              <Text style={styles.groupCount}>{group.projects.length}</Text>
            </Pressable>
            {expanded ? (
              <View style={styles.groupChildren}>
                {group.projects.map((project) => renderProjectRow(project, true))}
              </View>
            ) : null}
          </View>
        )
      })}
      {filteredUngrouped.map((project) => renderProjectRow(project, false))}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: { gap: 4 },
  groupBlock: { gap: 4 },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.translucentFill
  },
  groupName: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  groupCount: { fontSize: 11, fontWeight: '600', color: colors.textMuted },
  groupChildren: { gap: 4, paddingLeft: 14 },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.bgPanel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  projectRowNested: { paddingVertical: 9 },
  rowText: { flex: 1, gap: 1 },
  rowTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  rowSub: { fontSize: 11, color: colors.textMuted },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 12, color: colors.textMuted }
}))
