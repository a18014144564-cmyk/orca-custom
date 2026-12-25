import { Plus, Trash2 } from 'lucide-react-native'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  filterDispatchTasks,
  formatGeminiShortLabel,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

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
  onRemoveTask: (taskId: string) => void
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
  onRemoveTask
}: Props) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const visible = filterDispatchTasks(tasks, filter)

  return (
    <View style={styles.root}>
      <View style={styles.filterBar}>
        <View style={styles.filterChips}>
          {(
            [
              ['all', t('dispatch.filterAll', 'All')],
              ['attention', t('dispatch.filterAttention', 'Needs you')],
              ['working', t('dispatch.filterWorking', 'Working')]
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
        contentContainerStyle={[styles.listContent, { paddingBottom: bottomInset + 20 }]}
      >
        {visible.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {t(
                'dispatch.emptyTasks',
                'No tasks yet. Click New to bind a Gemini notebook and a work window.'
              )}
            </Text>
          </View>
        ) : (
          visible.map((task) => {
            const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
            const status = win?.status ?? 'idle'
            const selected = task.id === activeTaskId
            return (
              <Pressable
                key={task.id}
                style={[styles.row, selected && styles.rowSelected]}
                onPress={() => onSelectTask(task.id)}
              >
                <View style={styles.rowTop}>
                  <View style={styles.titleRow}>
                    <View
                      style={[
                        styles.statusDot,
                        { backgroundColor: mobileDispatchStatusDotColor(status, colors) }
                      ]}
                    />
                    <Text style={styles.title} numberOfLines={1}>
                      {task.title}
                    </Text>
                    {task.unread ? (
                      <View style={[styles.unreadDot, { backgroundColor: colors.agentQuestion }]} />
                    ) : null}
                  </View>
                  <Pressable hitSlop={8} onPress={() => onRemoveTask(task.id)}>
                    <Trash2 size={14} color={colors.textMuted} />
                  </Pressable>
                </View>
                <Text style={styles.metaText} numberOfLines={1}>
                  {formatGeminiShortLabel(task)}
                </Text>
                <Text style={styles.metaText} numberOfLines={1}>
                  {resolveWindowLabel(task)}
                </Text>
              </Pressable>
            )
          })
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
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6
  },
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
  empty: {
    paddingVertical: 28,
    paddingHorizontal: 16,
    alignItems: 'center'
  },
  emptyText: { fontSize: 12, color: colors.textMuted, textAlign: 'center', lineHeight: 18 },
  row: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 3
  },
  rowSelected: { backgroundColor: colors.translucentFill },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  titleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  unreadDot: { width: 6, height: 6, borderRadius: 3 },
  title: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  metaText: { fontSize: 11, color: colors.textMuted, paddingLeft: 12 },
  syncErrorBar: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle
  },
  syncErrorText: { fontSize: 11, color: colors.textMuted }
}))
