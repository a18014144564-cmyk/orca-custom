import { MessageSquare, Plus, Trash2 } from 'lucide-react-native'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  dispatchStatusLabel,
  filterDispatchTasks,
  formatGeminiShortLabel,
  type DispatchTask,
  type DispatchTaskFilter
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
              ['all', '全部'],
              ['attention', '待处理'],
              ['working', '干活中']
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
                style={[styles.card, selected && styles.cardSelected]}
                onPress={() => onSelectTask(task.id)}
              >
                <View style={styles.cardTop}>
                  <View style={styles.titleRow}>
                    {task.unread ? <View style={styles.unreadDot} /> : null}
                    <Text style={styles.title} numberOfLines={1}>
                      {task.title}
                    </Text>
                  </View>
                  <View style={styles.topRight}>
                    <Text style={styles.statusPill}>{dispatchStatusLabel(status)}</Text>
                    <Pressable hitSlop={8} onPress={() => onRemoveTask(task.id)}>
                      <Trash2 size={14} color={colors.textMuted} />
                    </Pressable>
                  </View>
                </View>
                <View style={styles.metaRow}>
                  <MessageSquare size={12} color={colors.textMuted} />
                  <Text style={styles.metaText} numberOfLines={1}>
                    {formatGeminiShortLabel(task)}
                  </Text>
                </View>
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
            {t('dispatch.syncFailed', 'Sync failed: {{error}}', { error: syncError })}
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
  filterChips: { flexDirection: 'row', gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.translucentFill
  },
  chipOn: { backgroundColor: colors.textPrimary },
  chipText: { fontSize: 12, fontWeight: '500', color: colors.textMuted },
  chipTextOn: { color: colors.bgBase },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.textPrimary
  },
  newBtnText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  list: { flex: 1 },
  listContent: { padding: 14, gap: 10 },
  empty: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderSubtle,
    borderRadius: 12,
    padding: 20,
    alignItems: 'center'
  },
  emptyText: { fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 20 },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    borderRadius: 12,
    padding: 12,
    gap: 5,
    backgroundColor: colors.bgPanel
  },
  cardSelected: { borderColor: colors.textPrimary, borderWidth: 1 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  titleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#f59e0b' },
  title: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusPill: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
    backgroundColor: colors.translucentFill,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999
  },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontSize: 12, color: colors.textMuted },
  syncErrorBar: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#f59e0b'
  },
  syncErrorText: { fontSize: 11, color: '#b45309' }
}))
