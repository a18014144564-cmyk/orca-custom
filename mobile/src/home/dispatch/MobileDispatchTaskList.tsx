import { ChevronDown, ChevronRight, Plus } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  filterDispatchTasks,
  isDispatchTaskClosed,
  sortDispatchTasksForDisplay,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileDispatchTaskRow } from './MobileDispatchTaskRow'

type Props = {
  tasks: DispatchTask[]
  activeTaskId: string | null
  filter: DispatchTaskFilter
  bottomInset: number
  syncError: string | null
  resolveWindowLabel: (task: DispatchTask) => string
  onFilterChange: (next: DispatchTaskFilter) => void
  onNewTask: () => void
  onSelectTask: (taskId: string) => void
  onSelectWindow?: (taskId: string, windowIndex: number) => void
  onOpenWindow?: (taskId: string, windowIndex: number, win: DispatchWindowRef) => void
  onRemoveWindow?: (taskId: string, windowId: string) => void
  onRenameTask?: (taskId: string, nextTitle: string) => void
  onRemoveTask: (taskId: string) => void
  onClearClosedTasks?: () => void
}

export function mobileDispatchStatusDotColor(
  status: DispatchWindowStatus,
  colors: ReturnType<typeof useMobileColors>
): string {
  if (status === 'done') {
    return colors.agentDone
  }
  if (status === 'working') {
    return colors.agentWorking
  }
  if (status === 'waiting') {
    return colors.agentQuestion
  }
  return colors.textMuted
}

export function MobileDispatchTaskList({
  tasks,
  activeTaskId,
  filter,
  bottomInset,
  syncError,
  resolveWindowLabel,
  onFilterChange,
  onNewTask,
  onSelectTask,
  onSelectWindow,
  onOpenWindow,
  onRemoveWindow,
  onRenameTask,
  onRemoveTask,
  onClearClosedTasks
}: Props) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [closedExpanded, setClosedExpanded] = useState(false)
  const visible = sortDispatchTasksForDisplay(filterDispatchTasks(tasks, filter))
  const liveVisible = visible.filter((task) => !isDispatchTaskClosed(task))
  const closedVisible = visible.filter((task) => isDispatchTaskClosed(task))
  const attentionCount = filterDispatchTasks(tasks, 'attention').length
  const workingCount = filterDispatchTasks(tasks, 'working').length

  const rowProps = {
    activeTaskId,
    resolveWindowLabel,
    dotColor: (s: DispatchWindowStatus) => mobileDispatchStatusDotColor(s, colors),
    onSelectTask,
    onSelectWindow,
    onOpenWindow,
    onRemoveWindow,
    onRenameTask,
    onRemoveTask
  }

  return (
    <View style={styles.root}>
      <View style={styles.filterBar}>
        <View style={styles.filterChips}>
          {(
            [
              ['all', `${t('dispatch.filterAll', 'All')} (${tasks.length})`],
              [
                'attention',
                attentionCount > 0
                  ? `${t('dispatch.filterAttention', 'Needs you')} (${attentionCount})`
                  : t('dispatch.filterAttention', 'Needs you')
              ],
              [
                'working',
                workingCount > 0
                  ? `${t('dispatch.filterWorking', 'Working')} (${workingCount})`
                  : t('dispatch.filterWorking', 'Working')
              ]
            ] as const
          ).map(([key, label]) => {
            const on = filter === key
            return (
              <Pressable
                key={key}
                style={[styles.chip, on && styles.chipOn]}
                onPress={() => onFilterChange(key)}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
              </Pressable>
            )
          })}
        </View>
        <Pressable style={styles.newBtn} onPress={onNewTask}>
          <Plus size={14} color={colors.bgBase} />
          <Text style={styles.newBtnText}>{t('dispatch.newTask', 'New')}</Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.list}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.listContent, { paddingBottom: bottomInset + 20 }]}
      >
        {liveVisible.length === 0 && closedVisible.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {filter === 'all'
                ? t(
                    'dispatch.emptyTasks',
                    'No tasks yet. Click New to bind a Gemini notebook and a work window.'
                  )
                : t('dispatch.emptyFilteredTasks', 'No matching tasks right now.')}
            </Text>
          </View>
        ) : (
          <>
            {liveVisible.map((task) => (
              <MobileDispatchTaskRow key={task.id} task={task} {...rowProps} />
            ))}
            {closedVisible.length > 0 ? (
              <View style={styles.closedSection}>
                <View style={styles.closedHeader}>
                  <Pressable
                    style={styles.closedToggle}
                    onPress={() => setClosedExpanded((prev) => !prev)}
                  >
                    {closedExpanded ? (
                      <ChevronDown size={13} color={colors.textMuted} />
                    ) : (
                      <ChevronRight size={13} color={colors.textMuted} />
                    )}
                    <Text style={styles.closedHeaderText}>
                      {`已关闭窗口的任务 (${closedVisible.length})`}
                    </Text>
                  </Pressable>
                  {onClearClosedTasks ? (
                    <Pressable style={styles.clearBtn} onPress={onClearClosedTasks}>
                      <Text style={styles.clearBtnText}>清理</Text>
                    </Pressable>
                  ) : null}
                </View>
                {closedExpanded
                  ? closedVisible.map((task) => (
                      <MobileDispatchTaskRow key={task.id} task={task} {...rowProps} />
                    ))
                  : null}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      {syncError ? (
        <View style={styles.syncErrorBar}>
          <Text style={styles.syncErrorText} numberOfLines={1}>
            {t('dispatch.syncErrorBanner', 'Sync paused: {{reason}}', { reason: syncError })}
          </Text>
        </View>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  root: { flex: 1 },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  filterChips: { flexDirection: 'row', gap: 4 },
  chip: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6 },
  chipOn: { backgroundColor: colors.translucentFill },
  chipText: { fontSize: 12, fontWeight: '500', color: colors.textMuted },
  chipTextOn: { color: colors.textPrimary, fontWeight: '600' },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: colors.textPrimary
  },
  newBtnText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  list: { flex: 1 },
  listContent: { padding: 10, gap: 2 },
  empty: { paddingVertical: 28, paddingHorizontal: 16, alignItems: 'center' },
  emptyText: { fontSize: 12, color: colors.textMuted, textAlign: 'center', lineHeight: 18 },
  closedSection: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    gap: 4
  },
  closedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    paddingVertical: 4
  },
  closedToggle: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  closedHeaderText: { fontSize: 12, color: colors.textMuted, fontWeight: '500' },
  clearBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
    backgroundColor: colors.translucentFill
  },
  clearBtnText: { fontSize: 11, color: colors.textPrimary, fontWeight: '500' },
  syncErrorBar: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle
  },
  syncErrorText: { fontSize: 11, color: colors.textMuted }
}))
