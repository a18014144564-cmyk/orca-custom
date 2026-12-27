import { Text, View } from 'react-native'
import { AlertTriangle } from 'lucide-react-native'
import { botItemActivityAt, type BotItem } from '../../../../src/shared/bots/bot-items'
import { LIST_ROW_PADDING } from '../../components/list/ListRow'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { formatTimeAgo } from '../../worktree/agent-lineage/agent-row-display'

export function MobileBotItemIdleWorkingBanner({
  item,
  now
}: {
  item: Pick<BotItem, 'lastActivityAt' | 'snoozedUntil'>
  now: number
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  return (
    <View style={styles.banner}>
      <View style={styles.head}>
        <AlertTriangle size={14} strokeWidth={2} color={colors.statusAmberText} />
        <Text style={styles.title}>
          {t('bots.items.idleWorking.title', 'No active task linked')}
        </Text>
      </View>
      <Text style={styles.body}>
        {t(
          'bots.items.idleWorking.body',
          'No activity for {{duration}}, with no running worker or wake-up linked. This may have been interrupted.',
          { duration: formatTimeAgo(botItemActivityAt(item, now), now, t) }
        )}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  banner: {
    paddingHorizontal: LIST_ROW_PADDING,
    paddingVertical: spacing.md,
    borderRadius: radii.surface,
    backgroundColor: colors.statusAmberTint,
    gap: 4
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  title: { ...type.footnote, fontWeight: '600', color: colors.statusAmberText },
  body: { ...type.footnote, color: colors.textPrimary }
}))
