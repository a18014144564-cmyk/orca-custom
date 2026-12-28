import { ChevronRight, Forward, MessageSquarePlus, Undo2 } from 'lucide-react-native'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  summarizeDispatchCollapsedText,
  unmarkReturnedToGemini
} from '../../../../src/shared/dispatch/dispatch-sent-marks'
import { splitTaskGoalSegments } from '../../../../src/shared/dispatch/dispatch-task-goal-highlight'
import type { DispatchChatMessageItem } from '../../../../src/shared/dispatch/dispatch-chat-read'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileRightChatPaneStyles as chatStyles } from './mobile-dispatch-tab-styles'
import { mobileRemoteGeminiStyles as remoteStyles } from './mobile-remote-gemini-styles'

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.agentDone,
    backgroundColor: colors.bgPanel
  },
  rowMuted: { borderColor: colors.borderSubtle },
  badge: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.agentDone,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.translucentFill
  },
  badgeMuted: { color: colors.textMuted },
  preview: { flex: 1, fontSize: 12, color: colors.textMuted },
  toggle: { fontSize: 11, fontWeight: '600', color: colors.agentDone },
  toggleMuted: { color: colors.textMuted }
}))

export function MobileCollapsedSentRow(props: {
  badge: string
  text: string
  muted?: boolean
  onExpand: () => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  return (
    <Pressable style={[styles.row, props.muted && styles.rowMuted]} onPress={props.onExpand}>
      <ChevronRight size={13} color={props.muted ? colors.textMuted : colors.agentDone} />
      <Text style={[styles.badge, props.muted && styles.badgeMuted]}>{props.badge}</Text>
      <Text style={styles.preview} numberOfLines={1}>
        {summarizeDispatchCollapsedText(props.text) || props.badge}
      </Text>
      <Text style={[styles.toggle, props.muted && styles.toggleMuted]}>展开</Text>
    </Pressable>
  )
}

export function MobileRightChatMessageCard(props: {
  msg: DispatchChatMessageItem
  sessionId: string | null
  isReturned: boolean
  isArchived?: boolean
  isExpanded: boolean
  returnLabel: string
  onToggleExpand: (next: boolean) => void
  onReturn: () => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(chatStyles)
  const { msg } = props
  const shouldFold = props.isReturned || Boolean(props.isArchived)
  if (shouldFold && !props.isExpanded) {
    return (
      <MobileCollapsedSentRow
        badge={props.isReturned ? '✓ 已发回 Gemini' : msg.role === 'user' ? '已派指令' : '历史回复'}
        muted={!props.isReturned}
        text={msg.text}
        onExpand={() => props.onToggleExpand(true)}
      />
    )
  }
  return (
    <View style={[styles.bubble, msg.role === 'user' ? styles.userBubble : styles.agentBubble]}>
      {msg.role === 'user' ? (
        <>
          {splitTaskGoalSegments(msg.text).map((seg, idx) => (
            <Text
              key={idx}
              selectable
              style={
                seg.kind === 'goal'
                  ? [styles.msgText, { color: colors.statusAmberText, fontWeight: '700' }]
                  : styles.msgText
              }
            >
              {seg.text}
            </Text>
          ))}
          {props.isArchived ? (
            <Pressable
              style={{ alignSelf: 'flex-end' }}
              onPress={() => props.onToggleExpand(false)}
            >
              <Text style={[styles.sentBadge, { color: colors.textMuted }]}>收起 ▴</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <Text selectable style={styles.msgText}>
          {msg.text}
        </Text>
      )}
      {msg.role === 'assistant' && props.sessionId ? (
        <View style={styles.actionRow}>
          <Pressable
            style={styles.iconBtn}
            accessibilityLabel={props.returnLabel}
            onPress={props.onReturn}
          >
            <Undo2 size={14} color={colors.textMuted} />
          </Pressable>
          {props.isReturned ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Pressable onPress={() => props.onToggleExpand(false)}>
                <Text style={styles.sentBadge}>✓ 已发回 Gemini · 收起 ▴</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  unmarkReturnedToGemini(msg.text)
                  props.onToggleExpand(false)
                }}
              >
                <Text style={[styles.sentBadge, { color: colors.textMuted }]}>撤销</Text>
              </Pressable>
            </View>
          ) : props.isArchived ? (
            <Pressable onPress={() => props.onToggleExpand(false)}>
              <Text style={[styles.sentBadge, { color: colors.textMuted }]}>历史回复 · 收起 ▴</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

export function MobileRemoteGeminiMessageCard(props: {
  role: 'user' | 'model'
  text: string
  isSent: boolean
  isArchived?: boolean
  isExpanded: boolean
  sendLabel: string
  newTabLabel: string
  onToggleExpand: (next: boolean) => void
  onAction: (action: 'send-bound' | 'new-tab', text: string) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(remoteStyles)
  const shouldFold = props.isSent || Boolean(props.isArchived)
  if (shouldFold && !props.isExpanded) {
    return (
      <MobileCollapsedSentRow
        badge={props.isSent ? '✓ 已发 Orca' : props.role === 'user' ? '已发提问' : '历史回复'}
        muted={!props.isSent}
        text={props.text}
        onExpand={() => props.onToggleExpand(true)}
      />
    )
  }
  return (
    <View style={[styles.bubble, props.role === 'user' ? styles.userBubble : styles.modelBubble]}>
      <Text selectable style={styles.msgText}>
        {props.text}
      </Text>
      {props.role === 'model' ? (
        <View style={styles.msgIconRow}>
          <Pressable
            style={styles.msgIconBtn}
            accessibilityLabel={props.sendLabel}
            onPress={() => props.onAction('send-bound', props.text)}
          >
            <Forward size={15} color={colors.textMuted} />
          </Pressable>
          <Pressable
            style={styles.msgIconBtn}
            accessibilityLabel={props.newTabLabel}
            onPress={() => props.onAction('new-tab', props.text)}
          >
            <MessageSquarePlus size={15} color={colors.textMuted} />
          </Pressable>
          {props.isSent ? (
            <Pressable style={{ marginLeft: 'auto' }} onPress={() => props.onToggleExpand(false)}>
              <Text style={styles.sentBadge}>✓ 已发 Orca · 收起 ▴</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}
