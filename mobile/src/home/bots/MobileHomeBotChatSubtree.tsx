import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { History } from 'lucide-react-native'
import { memo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { radii, spacing, type MobilePalette } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { formatMobileRelativeTime } from '../tabs/mobile-codex-projects'
import type { MobileHomeBotChatItem, MobileHomeBotChatTone } from './use-mobile-home-bot-chats'

const INITIAL_BOT_CHATS = 3

function botChatDotColor(tone: MobileHomeBotChatTone, colors: MobilePalette): string | null {
  if (tone === 'attention') {
    return colors.statusRed
  }
  if (tone === 'working') {
    return colors.statusAmber
  }
  if (tone === 'active') {
    return colors.statusGreen
  }
  return null
}

export const MobileHomeBotChatSubtree = memo(function MobileHomeBotChatSubtree(props: {
  chats: readonly MobileHomeBotChatItem[]
  onSelectChat: (chat: MobileHomeBotChatItem) => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [showAll, setShowAll] = useState(false)

  if (props.chats.length === 0) {
    return null
  }

  const visible = showAll ? props.chats : props.chats.slice(0, INITIAL_BOT_CHATS)
  const hiddenCount = props.chats.length - visible.length

  return (
    <View style={styles.container}>
      <View style={styles.treeTrack}>
        {visible.map((chat) => {
          const dot = botChatDotColor(chat.statusTone, colors)
          const relTime = formatMobileRelativeTime(chat.timestamp)
          return (
            <Pressable
              key={chat.chatId}
              accessibilityRole="button"
              accessibilityLabel={chat.title}
              onPress={() => props.onSelectChat(chat)}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.dotSlot}>
                {chat.archived ? (
                  <History size={11} color={colors.textMuted} />
                ) : dot ? (
                  <View style={[styles.dot, { backgroundColor: dot }]} />
                ) : null}
              </View>
              <Text
                style={[
                  styles.title,
                  chat.archived && { color: colors.textSecondary },
                  chat.unread && styles.titleUnread
                ]}
                numberOfLines={1}
              >
                {chat.title}
              </Text>
              {chat.statusTone === 'attention' ? (
                <View style={styles.attentionTag}>
                  <Text style={styles.attentionTagText}>{t('fourZone.pending', 'Pending')}</Text>
                </View>
              ) : null}
              {relTime ? (
                <Text style={styles.time} numberOfLines={1}>
                  {relTime}
                </Text>
              ) : null}
            </Pressable>
          )
        })}

        {hiddenCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowAll(true)}
            style={({ pressed }) => [styles.toggleRow, pressed && styles.rowPressed]}
          >
            <Text style={styles.toggleText}>
              {t('fourZone.showAll', 'Show all (')}
              {props.chats.length} {t('fourZone.remaining', '· remaining')} {hiddenCount}{' '}
              {t('fourZone.items', 'items)')}
            </Text>
          </Pressable>
        ) : showAll && props.chats.length > INITIAL_BOT_CHATS ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowAll(false)}
            style={({ pressed }) => [styles.toggleRow, pressed && styles.rowPressed]}
          >
            <Text style={styles.toggleText}>
              {t('fourZone.collapseHistory', 'Collapse history')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  container: {
    paddingLeft: 32,
    paddingRight: spacing.md,
    paddingBottom: spacing.sm
  },
  treeTrack: {
    borderLeftWidth: 1.5,
    borderLeftColor: colors.borderSubtle,
    paddingLeft: spacing.sm,
    gap: 2
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    paddingVertical: 6,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radii.surface - 4
  },
  rowPressed: {
    backgroundColor: colors.bgRaised
  },
  dotSlot: {
    width: 14,
    alignItems: 'center',
    justifyContent: 'center'
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  title: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: '400'
  },
  titleUnread: {
    fontWeight: '600'
  },
  attentionTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: `${colors.statusRed}22`
  },
  attentionTagText: {
    color: colors.statusRed,
    fontSize: 11,
    fontWeight: '600'
  },
  time: {
    color: colors.textMuted,
    fontSize: 12,
    fontVariant: ['tabular-nums']
  },
  toggleRow: {
    paddingVertical: 5,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radii.surface - 4
  },
  toggleText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '500'
  }
}))
