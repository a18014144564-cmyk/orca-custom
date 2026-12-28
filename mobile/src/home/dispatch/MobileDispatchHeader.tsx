import {
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  PanelRight,
  Plus,
  Sparkles,
  Undo2,
  X
} from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import {
  resolveDispatchTaskStatus,
  type DispatchTask,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileDispatchTabStyles as stylesSheet } from './mobile-dispatch-tab-styles'
import { mobileDispatchStatusDotColor } from './MobileDispatchTaskList'

export function MobileDispatchHeader(props: {
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  activeWindowLabel: string
  activeWindowShortLabel: string
  taskCount: number
  unreadCount: number
  sourceLabel: string
  sourceLoggedIn: boolean
  wideLayout?: boolean
  rightOpen?: boolean
  phonePane?: 'gemini' | 'chat'
  onSelectPhonePane?: (pane: 'gemini' | 'chat') => void
  notice: { tone: 'ok' | 'warn'; text: string } | null
  onOpenTaskDrawer: () => void
  onOpenSourcePicker: () => void
  onOpenTargetPicker: () => void
  onNewTask: () => void
  onToggleRightPane?: () => void
  onReturnToGemini: () => void
  onFocusWindow: () => void
  onDismissNotice: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const statusColor = mobileDispatchStatusDotColor(props.activeWindow?.status ?? 'idle', colors)
  const taskStatusColor = mobileDispatchStatusDotColor(
    props.activeTask ? resolveDispatchTaskStatus(props.activeTask) : 'idle',
    colors
  )
  const showPhoneSwitcher = !props.wideLayout && Boolean(props.onSelectPhonePane)

  return (
    <>
      <View style={styles.header}>
        {props.wideLayout ? (
          <View style={styles.headerRow}>
            <Pressable
              style={[styles.taskPill, { flex: 0, maxWidth: 165 }]}
              onPress={props.onOpenTaskDrawer}
            >
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: props.unreadCount > 0 ? colors.agentQuestion : taskStatusColor
                  }
                ]}
              />
              <Text style={styles.taskPillTitle} numberOfLines={1}>
                {props.activeTask ? props.activeTask.title : t('dispatch.title', 'Dispatch')}
              </Text>
              <Text style={styles.taskPillCount}>{props.taskCount}</Text>
              <ChevronDown size={13} color={colors.textMuted} />
            </Pressable>
            <Pressable style={styles.sourcePill} onPress={props.onOpenSourcePicker}>
              <View
                style={[
                  styles.dot,
                  { backgroundColor: props.sourceLoggedIn ? colors.agentDone : colors.textMuted }
                ]}
              />
              <Text style={styles.sourceText} numberOfLines={1}>
                {props.sourceLabel}
              </Text>
              <ChevronDown size={12} color={colors.textMuted} />
            </Pressable>
            <Pressable
              style={styles.newBtn}
              accessibilityLabel={t('dispatch.newTask', 'New')}
              onPress={props.onNewTask}
            >
              <Plus size={14} color={colors.bgBase} />
            </Pressable>
            {props.activeTask ? (
              <>
                <Pressable style={styles.targetPill} onPress={props.onOpenTargetPicker}>
                  <View style={[styles.dot, { backgroundColor: statusColor }]} />
                  <Text style={styles.targetPillText} numberOfLines={1}>
                    {props.activeWindowLabel}
                  </Text>
                  <ChevronDown size={12} color={colors.textMuted} />
                </Pressable>
                {props.onToggleRightPane ? (
                  <Pressable
                    style={styles.compactIconBtn}
                    accessibilityLabel={
                      props.rightOpen
                        ? t('dispatch.collapseSplitShort', 'Hide split')
                        : t('dispatch.expandSplitShort', 'Split pane')
                    }
                    onPress={props.onToggleRightPane}
                  >
                    <PanelRight
                      size={14}
                      color={props.rightOpen ? colors.textPrimary : colors.textMuted}
                    />
                  </Pressable>
                ) : null}
                <Pressable
                  disabled={!props.activeWindow}
                  style={[styles.compactIconBtn, !props.activeWindow && styles.ghostBtnDisabled]}
                  accessibilityLabel={t('dispatch.returnToGeminiShort', 'Fill result')}
                  onPress={props.onReturnToGemini}
                >
                  <Undo2 size={13} color={colors.textPrimary} />
                </Pressable>
                <Pressable
                  disabled={!props.activeWindow}
                  style={[styles.compactIconBtn, !props.activeWindow && styles.ghostBtnDisabled]}
                  accessibilityLabel={t('dispatch.viewWindow', 'Open window')}
                  onPress={props.onFocusWindow}
                >
                  <ArrowUpRight size={14} color={colors.textPrimary} />
                </Pressable>
              </>
            ) : null}
          </View>
        ) : (
          <>
            <View style={styles.headerRow}>
              <Pressable style={styles.taskPill} onPress={props.onOpenTaskDrawer}>
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor:
                        props.unreadCount > 0 ? colors.agentQuestion : taskStatusColor
                    }
                  ]}
                />
                <Text style={styles.taskPillTitle} numberOfLines={1}>
                  {props.activeTask ? props.activeTask.title : t('dispatch.title', 'Dispatch')}
                </Text>
                <Text style={styles.taskPillCount}>{props.taskCount}</Text>
                <ChevronDown size={13} color={colors.textMuted} />
              </Pressable>
              <Pressable style={styles.sourcePill} onPress={props.onOpenSourcePicker}>
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: props.sourceLoggedIn ? colors.agentDone : colors.textMuted }
                  ]}
                />
                <Text style={styles.sourceText} numberOfLines={1}>
                  {props.sourceLabel}
                </Text>
                <ChevronDown size={12} color={colors.textMuted} />
              </Pressable>
              <Pressable
                style={styles.newBtn}
                accessibilityLabel={t('dispatch.newTask', 'New')}
                onPress={props.onNewTask}
              >
                <Plus size={14} color={colors.bgBase} />
              </Pressable>
            </View>
            {props.activeTask && showPhoneSwitcher ? (
              <View style={styles.headerRow}>
                <View style={styles.segmentWrap}>
                  <Pressable
                    style={[
                      styles.segmentBtn,
                      props.phonePane !== 'chat' && styles.segmentBtnActive
                    ]}
                    onPress={() => props.onSelectPhonePane?.('gemini')}
                  >
                    {props.activeTask.geminiGenerating ? (
                      <View style={[styles.dot, { backgroundColor: colors.agentWorking }]} />
                    ) : (
                      <Sparkles
                        size={12}
                        color={props.phonePane !== 'chat' ? colors.textPrimary : colors.textMuted}
                      />
                    )}
                    <Text
                      style={[
                        styles.segmentText,
                        props.phonePane !== 'chat' && styles.segmentTextActive
                      ]}
                      numberOfLines={1}
                    >
                      Gemini
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.segmentBtn,
                      props.phonePane === 'chat' && styles.segmentBtnActive
                    ]}
                    onPress={() => props.onSelectPhonePane?.('chat')}
                  >
                    <View style={[styles.dot, { backgroundColor: statusColor }]} />
                    <Text
                      style={[
                        styles.segmentText,
                        props.phonePane === 'chat' && styles.segmentTextActive
                      ]}
                      numberOfLines={1}
                    >
                      {props.activeWindowShortLabel}
                    </Text>
                  </Pressable>
                </View>
                <Pressable
                  style={styles.compactIconBtn}
                  accessibilityLabel={t('dispatch.boundWindow', 'Bound window')}
                  onPress={props.onOpenTargetPicker}
                >
                  <ArrowLeftRight size={13} color={colors.textPrimary} />
                </Pressable>
                {props.phonePane === 'chat' ? (
                  <Pressable
                    disabled={!props.activeWindow}
                    style={[styles.compactIconBtn, !props.activeWindow && styles.ghostBtnDisabled]}
                    accessibilityLabel={t('dispatch.viewWindow', 'Open window')}
                    onPress={props.onFocusWindow}
                  >
                    <ArrowUpRight size={14} color={colors.textPrimary} />
                  </Pressable>
                ) : (
                  <Pressable
                    disabled={!props.activeWindow}
                    style={[styles.compactIconBtn, !props.activeWindow && styles.ghostBtnDisabled]}
                    accessibilityLabel={t('dispatch.returnToGeminiShort', 'Fill result')}
                    onPress={props.onReturnToGemini}
                  >
                    <Undo2 size={13} color={colors.textPrimary} />
                  </Pressable>
                )}
              </View>
            ) : null}
          </>
        )}
      </View>

      {props.notice ? (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText} numberOfLines={1}>
            {props.notice.text}
          </Text>
          <Pressable hitSlop={8} onPress={props.onDismissNotice}>
            <X size={13} color={colors.textMuted} />
          </Pressable>
        </View>
      ) : null}
    </>
  )
}
