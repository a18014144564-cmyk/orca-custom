import { memo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import {
  contextUsageRingReadout,
  formatContextTokenCount,
  keyContextUsageRows
} from '../../../../../../src/shared/native-chat/native-chat-context-usage-summary'
import { BottomDrawer } from '../../../../components/bottom-drawer/BottomDrawer'
import {
  COMPOSER_CONTROL_HIT_SLOP,
  composerInputStylesSheet as inputStylesSheet
} from '../../../../components/composer-input/composer-input-styles'
import { ListGroup, ListRow, SectionHeader } from '../../../../components/list/ListGroup'
import { SheetHeader } from '../../../../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { triggerSelection } from '../../../../platform/haptics/haptics'
import { radii, spacing, typography, type MobilePalette } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import type { MobileNativeChatContext } from './MobileNativeChatContextUsage'

const RING_SIZE = 28
const RING_STROKE = 2.4
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function ringColor(percentage: number, colors: MobilePalette): string {
  if (percentage >= 90) {
    return colors.statusRed
  }
  if (percentage >= 80) {
    return colors.statusAmber
  }
  return colors.textSecondary
}

/** Circular context-window monitor placed to the left of the composer mic; tapping shows the full breakdown and /compact. */
export const MobileNativeChatContextRingButton = memo(function MobileNativeChatContextRingButton({
  usage,
  onCompact
}: MobileNativeChatContext): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const inputStyles = useThemedStyles(inputStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()

  if (!usage) {
    return null
  }

  const { filled, tokens } = contextUsageRingReadout(usage)
  const tint = ringColor(usage.percentage, colors)
  const percent = Math.max(0, Math.round(usage.percentage))
  const left = Math.max(0, 100 - Math.round(filled))
  const visibleFill = filled > 0 ? Math.max(filled, 4) : 0
  const rows = keyContextUsageRows(usage.rows)
  const counted = rows.filter(({ row }) => !row.deferred)
  const deferred = rows.filter(({ row }) => row.deferred)
  const summaryLabel = tokens ? `${tokens.used} / ${tokens.window}` : `${percent}%`

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(
          'fourZone.contextUsageValueValue',
          'Context usage {{percent}}%{{value1}}',
          { percent, value1: tokens ? `，${tokens.used}/${tokens.window}` : '' }
        )}
        hitSlop={COMPOSER_CONTROL_HIT_SLOP}
        onPress={() => {
          triggerSelection()
          setOpen(true)
        }}
        style={({ pressed }) => [
          inputStyles.controlButton,
          styles.button,
          pressed && inputStyles.pressed
        ]}
        testID="native-chat-context-ring"
      >
        <Svg
          width={RING_SIZE}
          height={RING_SIZE}
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          style={ringStyles.ring}
          pointerEvents="none"
        >
          <Circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            fill="none"
            stroke={tint}
            strokeWidth={RING_STROKE}
            opacity={0.24}
          />
          <Circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            fill="none"
            stroke={tint}
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={RING_CIRCUMFERENCE * (1 - visibleFill / 100)}
          />
        </Svg>
        <Text
          pointerEvents="none"
          numberOfLines={1}
          style={[styles.percentText, { color: tint }, percent >= 100 && styles.percentTextCompact]}
        >
          {percent}
        </Text>
      </Pressable>

      <BottomDrawer visible={open} onClose={() => setOpen(false)}>
        <SheetHeader title={t('chat.contextUsage.title', 'Context')} subtitle={summaryLabel} />
        <View style={styles.sheetBody}>
          <ListGroup>
            <ListRow
              title={t('chat.contextUsage.used', '{{percent}}% used', { percent: String(percent) })}
              value={t('chat.contextUsage.left', '{{percent}}% context left', {
                percent: String(left)
              })}
              detail={
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${filled}%`, backgroundColor: tint }]} />
                </View>
              }
            />
            {onCompact ? (
              <ListRow
                title={t('chat.contextUsage.compact', 'Compact')}
                accent
                onPress={() => {
                  setOpen(false)
                  onCompact()
                }}
              />
            ) : null}
          </ListGroup>

          {counted.length > 0 ? (
            <>
              <SectionHeader title={t('fourZone.windowUsageDetails', 'Window usage details')} />
              <ListGroup>
                {counted.map(({ key, row }) => (
                  <ListRow
                    key={key}
                    title={row.name}
                    value={`${row.percentage}% (${formatContextTokenCount(row.tokens)})`}
                  />
                ))}
              </ListGroup>
            </>
          ) : null}

          {deferred.length > 0 ? (
            <>
              <SectionHeader
                title={t(
                  'fourZone.loadedOnDemandAndExcludedFromCurrentUsage',
                  'Loaded on demand and excluded from current usage'
                )}
              />
              <ListGroup>
                {deferred.map(({ key, row }) => (
                  <ListRow key={key} title={row.name} value={formatContextTokenCount(row.tokens)} />
                ))}
              </ListGroup>
            </>
          ) : null}

          {usage.estimated ? (
            <Text style={styles.note}>
              {t(
                'fourZone.estimatedFromTheMostRecentReply',
                'Estimated from the most recent reply.'
              )}
            </Text>
          ) : null}
        </View>
      </BottomDrawer>
    </>
  )
})

const ringStyles = StyleSheet.create({
  ring: { transform: [{ rotate: '-90deg' }] }
})

const stylesSheet = themedStyleSheet((colors) => ({
  button: {
    position: 'relative'
  },
  percentText: {
    position: 'absolute',
    fontSize: 9.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    textAlign: 'center'
  },
  percentTextCompact: {
    fontSize: 8
  },
  sheetBody: {
    paddingBottom: spacing.lg
  },
  track: {
    height: 5,
    marginTop: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.translucentFill,
    overflow: 'hidden'
  },
  fill: {
    height: '100%',
    borderRadius: radii.pill
  },
  note: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    fontSize: typography.metaSize,
    color: colors.textMuted
  }
}))
