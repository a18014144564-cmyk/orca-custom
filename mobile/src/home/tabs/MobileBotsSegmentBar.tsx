import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { layout, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

import { filterHomeBotRowsByKind } from './mobile-four-zone'
import type { HomeBotRow } from '../bots/home-bot-rows'

export function countMergedBotSegments(rows: readonly HomeBotRow[]) {
  return {
    all: filterHomeBotRowsByKind(rows, 'all').length,
    group: filterHomeBotRowsByKind(rows, 'group').length,
    solo: filterHomeBotRowsByKind(rows, 'bot').length
  }
}

export function MobileBotsSegmentBar(props: {
  segment: 'all' | 'group' | 'bot'
  allCount: number
  groupCount: number
  soloCount: number
  onChange: (next: 'all' | 'group' | 'bot') => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const items = [
    ['all', `${t('fourZone.all', 'All')} (${props.allCount})`],
    ['group', `${t('fourZone.teams', 'Teams')} (${props.groupCount})`],
    ['bot', `${t('fourZone.personalBots', 'Personal')} (${props.soloCount})`]
  ] as const
  return (
    <View style={styles.segmentRow}>
      {items.map(([key, label]) => {
        const selected = props.segment === key
        return (
          <Pressable
            key={key}
            style={[styles.segmentBtn, selected && styles.segmentBtnActive]}
            onPress={() => props.onChange(key)}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextActive]}>{label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  segmentRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: layout.screenInset,
    paddingBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  segmentBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.translucentFill
  },
  segmentBtnActive: { backgroundColor: colors.textPrimary },
  segmentText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  segmentTextActive: { color: colors.bgBase }
}))
