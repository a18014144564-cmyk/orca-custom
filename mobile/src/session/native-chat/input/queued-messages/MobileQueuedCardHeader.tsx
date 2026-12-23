import { useContext, type ComponentProps, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronDown, ChevronUp, Send } from 'lucide-react-native'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { MobilePendingButton } from '../../../../components/controls/MobilePendingButton'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useLargeSystemText } from '../../../../theme/use-large-system-text'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { MobileNativeChatQueueAbovePromptContext } from '../../lower-region/mobile-native-chat-lower-region-context'
import {
  QUEUE_ICON_SIZE,
  queuedMessageStylesSheet
} from './mobile-native-chat-queued-message-styles'

export function MobileQueuedCardHeader({
  cards,
  unsent,
  paused,
  open,
  foldable,
  attention,
  actions,
  sendAll,
  onToggle
}: {
  cards: readonly { submittedToTurn?: boolean }[]
  unsent?: boolean
  paused: boolean
  open: boolean
  /** An inline editor, or an empty paused queue, keeps the card as it is. */
  foldable: boolean
  /** A message needs attention, which a folded card says aloud. */
  attention: boolean
  actions: ReactNode
  sendAll?: Pick<
    ComponentProps<typeof MobilePendingButton>,
    'style' | 'pending' | 'disabled' | 'onPress' | 'accessibilityHint'
  >
  onToggle: () => void
}): React.JSX.Element {
  const styles = useThemedStyles(queuedMessageStylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const largeText = useLargeSystemText()
  const abovePrompt = useContext(MobileNativeChatQueueAbovePromptContext)
  // Above a prompt card, keep the header to one line by omitting a blocked Send all and its reason.
  const shownSendAll = abovePrompt && sendAll?.accessibilityHint ? undefined : sendAll
  const controls = shownSendAll ? (
    <>
      <MobilePendingButton
        {...shownSendAll}
        label={t('chat.queuedMessages.sendAll', 'Send all')}
        icon={paused && <Send size={12} color={colors.textPrimary} strokeWidth={2} />}
        labelStyle={styles.actionLabel}
        spinnerColor={colors.textPrimary}
      />
      {actions}
    </>
  ) : (
    actions
  )
  const stateStyle = [styles.headerLabel, paused && styles.headerLabelPaused, { flexShrink: 1 }]
  const reason = shownSendAll?.accessibilityHint
  const submitted = unsent || paused ? 0 : cards.filter((card) => card.submittedToTurn).length
  const waiting = cards.length - submitted
  const submittedLabel = t('chat.queuedMessages.submittedToTurn', 'Submitted · {{count}}', {
    count: submitted
  })
  const state = unsent
    ? t('chat.offlineQueue.unsent', 'Unsent')
    : paused
      ? t('chat.queuedMessages.pausedState', 'Paused')
      : submitted === 0
        ? t('chat.queuedMessages.queuedState', 'Queued')
        : waiting === 0
          ? submittedLabel
          : submittedLabel + '   ' + t('chat.queuedMessages.queuedState', 'Queued')
  const countLabel =
    submitted > 0 && waiting === 0
      ? submittedLabel
      : waiting === 1
        ? t('chat.queuedMessages.queuedCount_one', '{{count}} queued message', { count: waiting })
        : t('chat.queuedMessages.queuedCount_other', '{{count}} queued messages', {
            count: waiting
          })
  const summary = `${paused ? `${state}, ` : ''}${
    !open && attention
      ? t('chat.queuedMessages.foldNeedsAttention', '{{more}}, a message needs attention', {
          more: countLabel
        })
      : countLabel
  }`
  return (
    <>
      <View testID="queued-header" style={[styles.header, paused && styles.headerPaused]}>
        {/* A polite region, as the app's other notices: React Native has no status role. */}
        <Pressable
          testID="queued-fold-toggle"
          disabled={!foldable}
          accessibilityRole={foldable ? 'button' : undefined}
          accessibilityLabel={
            unsent
              ? `${state}, ${cards.length}`
              : submitted && waiting
                ? submittedLabel + ', ' + summary
                : summary
          }
          accessibilityState={foldable ? { expanded: open } : undefined}
          // react-native-web maps aria-expanded but not accessibilityState.expanded.
          aria-expanded={foldable ? open : undefined}
          accessibilityLiveRegion="polite"
          style={({ pressed }) => [styles.headerFold, pressed && foldable && pressedStyle]}
          onPress={onToggle}
        >
          <Text numberOfLines={1} style={stateStyle}>
            {state}
          </Text>
          {waiting > 0 ? (
            <>
              <Text style={styles.headerCount}>·</Text>
              <Text style={styles.headerCount}>{waiting}</Text>
            </>
          ) : null}
        </Pressable>
        {largeText ? null : controls}
        {foldable ? (
          // The label is the fold's one accessible control; this is its larger target.
          <Pressable
            testID="queued-fold-chevron"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            aria-hidden
            style={({ pressed }) => [styles.foldChevron, pressed && pressedStyle]}
            onPress={onToggle}
          >
            {open ? (
              <ChevronDown size={QUEUE_ICON_SIZE} color={colors.textMuted} strokeWidth={2} />
            ) : (
              <ChevronUp size={QUEUE_ICON_SIZE} color={colors.textMuted} strokeWidth={2} />
            )}
          </Pressable>
        ) : null}
      </View>
      {largeText && controls ? (
        <View style={[styles.headerActionsLine, paused && styles.headerPaused]}>{controls}</View>
      ) : null}
      {reason && (
        <Text style={styles.headerNotice} accessibilityLiveRegion="polite">
          {reason}
        </Text>
      )}
    </>
  )
}
