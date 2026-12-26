import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  decideDispatchGeminiUrlAutoBind,
  isGeminiChatConversationUrl
} from '../../../../src/shared/dispatch/dispatch-session-binding'
import type { DispatchTask } from '../../../../src/shared/dispatch/dispatch-model'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

export function MobileDispatchBindingBar({
  tasks,
  activeTask,
  liveUrl,
  onBindCurrent,
  onReturnToBound,
  onSelectTask
}: {
  tasks: readonly DispatchTask[]
  activeTask: DispatchTask | null
  liveUrl: string
  onBindCurrent: () => void
  onReturnToBound: () => void
  onSelectTask: (taskId: string) => void
}) {
  const styles = useThemedStyles(stylesSheet)
  if (!activeTask || !liveUrl || liveUrl === activeTask.geminiUrl) {
    return null
  }
  const decision = decideDispatchGeminiUrlAutoBind({ tasks, task: activeTask, url: liveUrl })
  const ownedOther = decision.kind === 'owned-by-other' ? decision.ownerTask : null
  const showBind = isGeminiChatConversationUrl(liveUrl)
  const showReturn = isGeminiChatConversationUrl(activeTask.geminiUrl)
  if (!ownedOther && !showBind && !showReturn) {
    return null
  }
  return (
    <View style={styles.bar}>
      <Text style={styles.text} numberOfLines={1}>
        {ownedOther ? `已绑定「${ownedOther.title}」` : `与「${activeTask.title}」绑定对话不一致`}
      </Text>
      <View style={styles.actions}>
        {ownedOther ? (
          <Pressable style={styles.btn} onPress={() => onSelectTask(ownedOther.id)}>
            <Text style={styles.btnText}>切过去</Text>
          </Pressable>
        ) : null}
        {showBind ? (
          <Pressable style={[styles.btn, styles.btnPrimary]} onPress={onBindCurrent}>
            <Text style={[styles.btnText, styles.btnPrimaryText]}>绑定此对话</Text>
          </Pressable>
        ) : null}
        {showReturn ? (
          <Pressable style={styles.btn} onPress={onReturnToBound}>
            <Text style={styles.btnText}>回绑定页</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  text: { flex: 1, fontSize: 11, color: colors.textMuted },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  btn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  btnPrimary: { backgroundColor: colors.textPrimary, borderColor: colors.textPrimary },
  btnText: { fontSize: 11, fontWeight: '500', color: colors.textPrimary },
  btnPrimaryText: { color: colors.bgBase }
}))
