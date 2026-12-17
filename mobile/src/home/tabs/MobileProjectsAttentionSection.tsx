import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { BellRing, ChevronRight } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { AgentListRow } from '../../agents/agent-list-rows'
import { radii, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { formatMobileRelativeTime } from './mobile-codex-projects'

export const MobileProjectsAttentionSection = memo(function MobileProjectsAttentionSection(props: {
  items: readonly AgentListRow[]
  hostNamesById: ReadonlyMap<string, string>
  multiHost: boolean
  onOpenAgent: (row: AgentListRow) => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  if (props.items.length === 0) {
    return null
  }
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <BellRing size={13} color={colors.statusAmber} />
        <Text style={styles.headerTitle}>{t('fourZone.pending', 'Pending')}</Text>
        <View style={styles.headerBadge}>
          <Text style={styles.headerBadgeText}>{props.items.length}</Text>
        </View>
      </View>
      {props.items.map((item, index) => {
        const projectName = item.entry.repo?.trim() || item.entry.workspaceName || '项目'
        const hostName = props.multiHost ? props.hostNamesById.get(item.hostId) : null
        const meta = hostName ? `${projectName} · ${hostName}` : projectName
        const relTime = formatMobileRelativeTime(item.timeAt)
        return (
          <View key={item.key}>
            {index > 0 ? <View style={styles.divider} /> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('fourZone.pendingValueValue', 'Pending: {{meta}}, {{title}}', {
                meta,
                title: item.title
              })}
              onPress={() => props.onOpenAgent(item)}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.dot} />
              <View style={styles.textBlock}>
                <Text style={styles.title} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {relTime ? `${meta} · ${relTime}` : meta}
                </Text>
              </View>
              <ChevronRight size={15} color={colors.statusAmber} />
            </Pressable>
          </View>
        )
      })}
    </View>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  card: {
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
    borderRadius: radii.surface,
    backgroundColor: 'rgba(245, 158, 11, 0.11)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
    overflow: 'hidden'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingTop: 9,
    paddingBottom: 6
  },
  headerTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.statusAmber
  },
  headerBadge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.statusAmber,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#111111',
    fontVariant: ['tabular-nums']
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(245, 158, 11, 0.25)',
    marginLeft: spacing.md + 16
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: 10
  },
  rowPressed: {
    opacity: 0.72
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.statusAmber
  },
  textBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  title: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.textPrimary
  },
  meta: {
    fontSize: 12,
    color: colors.textSecondary
  }
}))
