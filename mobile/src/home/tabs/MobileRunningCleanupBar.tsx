import { BrushCleaning, Clock, History } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileRunningStyles } from './mobile-running-styles'
import type { RunningViewProps } from './MobileHomeRunningTab'

export function MobileRunningCleanupBar(
  props: Pick<RunningViewProps, 'model' | 'timeoutLabel' | 'onExpired' | 'onTimeout'> & {
    items: RunningViewProps['clearableIdleItems']
    onClear: RunningViewProps['handleClearIdle']
    inset?: boolean
    compact?: boolean
  }
) {
  const { model, timeoutLabel, items: clearableIdleItems, compact = false } = props
  const expiredCount = model.expiredItems.length
  const t = useMobileTranslation()
  const styles = useThemedStyles(mobileRunningStyles)
  const colors = useMobileColors()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const timeoutDisplay =
    props.inset && !compact
      ? `${t('runningPanel.autoHide', 'Hide when idle')} ${timeoutLabel}`
      : timeoutLabel
  return (
    <View
      style={[
        styles.statusBar,
        props.inset && { paddingHorizontal: 0 },
        !compact &&
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
      ]}
    >
      <View style={styles.actionGroup}>
        {!props.inset && (
          <Pressable
            accessibilityRole="button"
            hitSlop={{ top: 5, bottom: 5 }}
            accessibilityLabel={t('runningPanel.hidden', 'Hidden windows') + ' ' + expiredCount}
            onPress={props.onExpired}
            style={({ pressed }) => [
              styles.expiredPill,
              expiredCount > 0 && styles.expiredPillActive,
              pressed && styles.clearBtnPressed
            ]}
          >
            <History
              size={13}
              color={expiredCount > 0 ? colors.textPrimary : colors.textSecondary}
            />
            <Text
              style={[styles.expiredPillText, expiredCount > 0 && styles.expiredPillTextActive]}
              numberOfLines={1}
            >
              {t('runningPanel.hiddenShort', 'Hidden')}
            </Text>
            {expiredCount > 0 ? (
              <View style={styles.expiredCountBadge}>
                <Text style={styles.expiredCountText}>{expiredCount}</Text>
              </View>
            ) : null}
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          hitSlop={{ top: 5, bottom: 5 }}
          accessibilityLabel={t('runningPanel.autoHide', 'Hide when idle') + ' ' + timeoutLabel}
          onPress={props.onTimeout}
          style={({ pressed }) => [styles.timeoutPill, pressed && styles.clearBtnPressed]}
        >
          <Clock size={13} color={colors.textSecondary} />
          <Text style={styles.timeoutPillText} numberOfLines={1} ellipsizeMode="tail">
            {timeoutDisplay}
          </Text>
        </Pressable>
      </View>
      {clearableIdleItems.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={{ top: 5, bottom: 5 }}
          accessibilityLabel={
            t('runningPanel.clear', 'Clear unpinned idle windows') + ' ' + clearableIdleItems.length
          }
          onPress={() => props.onClear(clearableIdleItems)}
          style={({ pressed }) => [styles.clearBtn, pressed && styles.clearBtnPressed]}
        >
          <BrushCleaning size={13} color={colors.textPrimary} />
          <Text style={styles.clearBtnText} numberOfLines={1}>
            {t('runningPanel.remove', 'Clear')} ({clearableIdleItems.length})
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}
