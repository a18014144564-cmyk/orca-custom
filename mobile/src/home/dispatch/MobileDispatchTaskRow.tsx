import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  Trash2,
  X
} from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  toggleDispatchTaskCollapsed,
  useIsDispatchTaskCollapsed
} from '../../../../src/shared/dispatch/dispatch-collapsed-tasks'
import {
  dispatchStatusLabel,
  formatGeminiShortLabel,
  resolveDispatchTaskStatus,
  sortDispatchWindowsForDisplay,
  type DispatchTask,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { extractDispatchWindowShortTitle } from './mobile-dispatch-picker-options'

function cleanSubtitle(task: DispatchTask): string | null {
  const geminiLabel = formatGeminiShortLabel(task)
  const raw =
    geminiLabel !== task.title
      ? geminiLabel
      : task.geminiTitle && task.geminiTitle !== 'Google Gemini' && task.geminiTitle !== task.title
        ? task.geminiTitle
        : null
  if (!raw) {
    return null
  }
  const cleaned = raw.replace(/\s*[-|·]\s*Google Gemini$/i, '').trim()
  return cleaned && cleaned !== task.title ? cleaned : null
}

export function MobileDispatchTaskRow({
  task,
  activeTaskId,
  resolveWindowLabel,
  dotColor,
  onSelectTask,
  onSelectWindow,
  onOpenWindow,
  onRemoveWindow,
  onRenameTask,
  onRemoveTask
}: {
  task: DispatchTask
  activeTaskId: string | null
  resolveWindowLabel: (task: DispatchTask) => string
  dotColor: (status: DispatchWindowStatus) => string
  onSelectTask: (taskId: string) => void
  onSelectWindow?: (taskId: string, windowIndex: number) => void
  onOpenWindow?: (taskId: string, windowIndex: number, win: DispatchWindowRef) => void
  onRemoveWindow?: (taskId: string, windowId: string) => void
  onRenameTask?: (taskId: string, nextTitle: string) => void
  onRemoveTask: (taskId: string) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(task.title)
  const status = resolveDispatchTaskStatus(task)
  const selected = task.id === activeTaskId
  const subtitle = cleanSubtitle(task)
  const hasWindows = task.windows.length > 0
  const isCollapsed = useIsDispatchTaskCollapsed(task.id)

  const commit = () => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed && trimmed !== task.title) {
      onRenameTask?.(task.id, trimmed)
    }
  }

  return (
    <View style={[styles.row, selected && styles.rowSelected]}>
      <Pressable style={styles.rowHeader} onPress={() => !editing && onSelectTask(task.id)}>
        <View style={styles.rowTop}>
          <View style={styles.titleRow}>
            {hasWindows ? (
              <Pressable
                hitSlop={8}
                style={styles.collapseBtn}
                onPress={(e) => {
                  e.stopPropagation()
                  toggleDispatchTaskCollapsed(task.id)
                }}
              >
                {isCollapsed ? (
                  <ChevronRight size={14} color={colors.textMuted} />
                ) : (
                  <ChevronDown size={14} color={colors.textMuted} />
                )}
              </Pressable>
            ) : null}
            <View style={[styles.statusDot, { backgroundColor: dotColor(status) }]} />
            {editing ? (
              <TextInput
                autoFocus
                value={draft}
                onChangeText={setDraft}
                returnKeyType="done"
                onSubmitEditing={commit}
                style={styles.renameInput}
              />
            ) : (
              <Text style={styles.title} numberOfLines={1}>
                {task.title}
              </Text>
            )}
            {hasWindows && isCollapsed && !editing ? (
              <Pressable
                hitSlop={6}
                style={styles.collapsedCountBadge}
                onPress={(e) => {
                  e.stopPropagation()
                  toggleDispatchTaskCollapsed(task.id)
                }}
              >
                <Text style={styles.collapsedCountText}>{task.windows.length}</Text>
              </Pressable>
            ) : null}
            {task.unread && !editing ? (
              <View style={[styles.unreadDot, { backgroundColor: colors.agentQuestion }]} />
            ) : null}
          </View>
          {editing ? (
            <View style={styles.rowActions}>
              <Pressable hitSlop={8} onPress={commit}>
                <Check size={15} color={colors.textPrimary} />
              </Pressable>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setEditing(false)
                  setDraft(task.title)
                }}
              >
                <X size={15} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : (
            <View style={styles.rowActions}>
              {onRenameTask ? (
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    setDraft(task.title)
                    setEditing(true)
                  }}
                >
                  <Pencil size={13} color={colors.textMuted} />
                </Pressable>
              ) : null}
              <Pressable hitSlop={8} onPress={() => onRemoveTask(task.id)}>
                <Trash2 size={14} color={colors.textMuted} />
              </Pressable>
            </View>
          )}
        </View>
        {subtitle || task.geminiGenerating || task.geminiReplyReady ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {subtitle ? (
              <Text style={[styles.metaText, { flexShrink: 1 }]} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
            {task.geminiGenerating ? (
              <Text style={[styles.metaText, { color: colors.agentWorking, fontWeight: '600' }]}>
                Gemini 思考中…
              </Text>
            ) : task.geminiReplyReady ? (
              <Text style={[styles.metaText, { color: colors.agentDone, fontWeight: '600' }]}>
                Gemini 已回复
              </Text>
            ) : null}
          </View>
        ) : null}
        {task.windows.length === 0 ? (
          <Text style={styles.metaText} numberOfLines={1}>
            {resolveWindowLabel(task)}
          </Text>
        ) : null}
      </Pressable>
      {hasWindows && !isCollapsed ? (
        <View style={styles.windowList}>
          {sortDispatchWindowsForDisplay(task.windows).map(({ win, index: idx }) => {
            const isActiveWin = selected && idx === task.activeWindowIndex
            const winTitle = extractDispatchWindowShortTitle(win)
            const winPlace = [win.hostLabel, win.repoName || win.worktreeName || win.botName]
              .filter(Boolean)
              .join(' · ')
            const statusText = win.closed ? '已关闭' : dispatchStatusLabel(win.status)
            return (
              <View
                key={win.id}
                style={[
                  styles.windowRow,
                  win.closed && styles.windowRowClosed,
                  isActiveWin && styles.windowRowActive
                ]}
              >
                <Pressable
                  style={styles.windowMain}
                  onPress={() =>
                    onSelectWindow ? onSelectWindow(task.id, idx) : onSelectTask(task.id)
                  }
                >
                  <View
                    style={[
                      styles.winDot,
                      { backgroundColor: dotColor(win.closed ? 'idle' : win.status) }
                    ]}
                  />
                  <View style={styles.windowTexts}>
                    <Text
                      style={[styles.windowTitle, win.closed && styles.windowTitleClosed]}
                      numberOfLines={1}
                    >
                      {winTitle}
                    </Text>
                    <Text style={styles.windowPlace} numberOfLines={1}>
                      {`${winPlace} · ${statusText}`}
                    </Text>
                  </View>
                </Pressable>
                {!win.closed && onOpenWindow ? (
                  <Pressable
                    hitSlop={6}
                    style={styles.openWinBtn}
                    onPress={() => onOpenWindow(task.id, idx, win)}
                  >
                    <ArrowUpRight size={14} color={colors.textMuted} />
                  </Pressable>
                ) : null}
                {onRemoveWindow ? (
                  <Pressable
                    hitSlop={6}
                    style={styles.openWinBtn}
                    onPress={() => onRemoveWindow(task.id, win.id)}
                  >
                    <X size={13} color={colors.textMuted} />
                  </Pressable>
                ) : null}
              </View>
            )
          })}
        </View>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent'
  },
  rowSelected: { backgroundColor: colors.translucentFill, borderColor: colors.borderSubtle },
  rowHeader: { gap: 3 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  titleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  collapseBtn: {
    marginLeft: -2,
    padding: 2,
    borderRadius: 4
  },
  collapsedCountBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: colors.translucentFill
  },
  collapsedCountText: { fontSize: 10, fontWeight: '600', color: colors.textMuted },
  renameInput: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    backgroundColor: colors.bgBase,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  windowList: {
    marginLeft: 5,
    paddingLeft: 9,
    borderLeftWidth: 1,
    borderLeftColor: colors.borderSubtle,
    gap: 4
  },
  windowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 6,
    gap: 6,
    backgroundColor: colors.bgBase
  },
  windowRowActive: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.textMuted },
  windowRowClosed: { opacity: 0.55 },
  windowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 0 },
  winDot: { width: 6, height: 6, borderRadius: 3 },
  windowTexts: { flex: 1, minWidth: 0, gap: 1 },
  windowTitle: { fontSize: 12, fontWeight: '500', color: colors.textPrimary },
  windowTitleClosed: { textDecorationLine: 'line-through' },
  windowPlace: { fontSize: 11, color: colors.textMuted },
  openWinBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: colors.translucentFill
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  unreadDot: { width: 6, height: 6, borderRadius: 3 },
  title: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  metaText: { fontSize: 11, color: colors.textMuted, paddingLeft: 12 }
}))
