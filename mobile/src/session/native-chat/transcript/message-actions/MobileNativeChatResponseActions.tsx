import { useContext } from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { Ellipsis, Undo2 } from 'lucide-react-native'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import {
  chatActionButton,
  chatActionEnd,
  chatActionIcon,
  chatActionStart,
  MobileSourceCopyButton
} from '../../../../components/code-presentation/MobileSourceCopyButton'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { MobileNativeChatBotIdentityContext } from '../../mobile-native-chat-bot-identity'
import { MobileNativeChatRowOverlaysContext } from './mobile-native-chat-row-overlays'
import { MobileNativeChatSessionIdContext } from './MobileNativeChatSessionContext'
import {
  returnMobileChatReplyToDispatchGemini,
  useMobileDispatchBindingForChat
} from '../../../../home/dispatch/mobile-dispatch-return-bridge'
import { useIsReturnedToGemini } from '../../../../../../src/shared/dispatch/dispatch-sent-marks'

/** Copy, Return to Gemini (when Dispatch has a task), then ⋯ under an agent's reply. */
export function MobileNativeChatResponseActions({
  message,
  copyText
}: {
  message: NativeChatMessage
  copyText: string
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { openActions } = useContext(MobileNativeChatRowOverlaysContext)
  const sessionId = useContext(MobileNativeChatSessionIdContext)
  const botIdentity = useContext(MobileNativeChatBotIdentityContext)
  const binding = useMobileDispatchBindingForChat({
    sessionId,
    botId: botIdentity?.botId,
    allowActiveFallback: true
  })
  const alreadyReturned = useIsReturnedToGemini(copyText, message.id)
  return (
    <>
      {copyText.length > 0 ? (
        <MobileSourceCopyButton
          key={message.id}
          text={copyText}
          chatAction
          accessibilityLabel={t('chat.message.copyMessage', 'Copy message')}
        />
      ) : null}
      {binding && copyText.length > 0 ? (
        <Pressable
          style={({ pressed }) => [styles.returnBtn, pressed && pressedStyle]}
          accessibilityRole="button"
          accessibilityLabel={t('dispatch.sendReplyBackToGeminiShort', 'Send back to Gemini')}
          onPress={() =>
            returnMobileChatReplyToDispatchGemini(sessionId, copyText, undefined, {
              botId: botIdentity?.botId,
              allowActiveFallback: true,
              messageId: message.id
            })
          }
        >
          <Undo2 size={13} color={alreadyReturned ? colors.agentDone : colors.textSecondary} />
          <Text style={[styles.returnText, alreadyReturned && { color: colors.agentDone }]}>
            {alreadyReturned ? '✓ 已发回 Gemini' : '回传 Gemini'}
          </Text>
        </Pressable>
      ) : null}
      <Pressable
        style={({ pressed }) => [
          chatActionButton,
          copyText.length === 0 && chatActionStart,
          chatActionEnd,
          pressed && pressedStyle
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('chat.message.moreActions', 'More actions')}
        onPress={() => openActions(message, 'press')}
      >
        <Ellipsis {...chatActionIcon} color={colors.textMuted} />
      </Pressable>
    </>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  returnBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.translucentFill
  },
  returnText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: colors.textSecondary
  }
}))
