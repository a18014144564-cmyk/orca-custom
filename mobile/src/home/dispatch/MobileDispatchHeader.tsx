import { ArrowUpRight, ChevronDown, PanelRight, Plus, X } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import type {
  DispatchTask,
  DispatchWindowRef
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
  taskCount: number
  unreadCount: number
  sourceLabel: string
  sourceLoggedIn: boolean
  wideLayout?: boolean
  rightOpen?: boolean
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

  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <Pressable style={styles.taskPill} onPress={props.onOpenTaskDrawer}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    props.unreadCount > 0
                      ? colors.agentQuestion
                      : mobileDispatchStatusDotColor(props.activeWindow?.status ?? 'idle', colors)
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
          <Pressable style={styles.newBtn} onPress={props.onNewTask}>
            <Plus size={13} color={colors.bgBase} />
            <Text style={styles.newBtnText}>{t('dispatch.newTask', 'New')}</Text>
          </Pressable>
        </View>
        {props.activeTask ? (
          <View style={styles.headerRow}>
            <Pressable style={styles.targetPill} onPress={props.onOpenTargetPicker}>
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: mobileDispatchStatusDotColor(
                      props.activeWindow?.status ?? 'idle',
                      colors
                    )
                  }
                ]}
              />
              <Text style={styles.targetPillText} numberOfLines={1}>
                {props.activeWindowLabel}
              </Text>
              <ChevronDown size={12} color={colors.textMuted} />
            </Pressable>
            {props.wideLayout && props.onToggleRightPane ? (
              <Pressable style={styles.ghostBtn} onPress={props.onToggleRightPane}>
                <PanelRight size={12} color={colors.textMuted} />
                <Text style={styles.ghostBtnText}>
                  {props.rightOpen
                    ? t('dispatch.collapseSplitShort', 'Hide split')
                    : t('dispatch.expandSplitShort', 'Split pane')}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              disabled={!props.activeWindow}
              style={[styles.ghostBtn, !props.activeWindow && styles.ghostBtnDisabled]}
              onPress={props.onReturnToGemini}
            >
              <Text style={styles.ghostBtnText}>
                {t('dispatch.returnToGeminiShort', 'Fill result')}
              </Text>
            </Pressable>
            <Pressable
              disabled={!props.activeWindow}
              style={[styles.ghostBtn, !props.activeWindow && styles.ghostBtnDisabled]}
              onPress={props.onFocusWindow}
            >
              <Text style={styles.ghostBtnText}>{t('dispatch.viewWindow', 'Open window')}</Text>
              <ArrowUpRight size={12} color={colors.textMuted} />
            </Pressable>
          </View>
        ) : null}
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
