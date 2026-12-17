import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { History, Laptop, Monitor, Server, X } from 'lucide-react-native'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { radii, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileRunningStyles } from './mobile-running-styles'
import {
  formatMobileDisappearedAgo,
  type MobileExpiredRunningWindowItem,
  type MobileRunningWindowItem
} from './mobile-running-windows'

export function MobileRunningExpiredModal({
  visible,
  expiredItems,
  idleHideMs,
  timeoutLabel,
  now,
  onClose,
  onOpenItem
}: {
  visible: boolean
  expiredItems: readonly MobileExpiredRunningWindowItem[]
  idleHideMs: number | null
  timeoutLabel: string
  now: number
  onClose: () => void
  onOpenItem: (item: MobileRunningWindowItem) => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const runningStyles = useThemedStyles(mobileRunningStyles)
  const styles = useThemedStyles(modalStyles)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <History size={16} color={colors.textPrimary} />
            <Text style={styles.title}>
              {t('fourZone.autoHiddenWindows', 'Auto-hidden windows (')}
              {expiredItems.length})
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('fourZone.closeAutoHiddenWindows', 'Close auto-hidden windows')}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && runningStyles.clearBtnPressed]}
          >
            <X size={18} color={colors.textPrimary} />
          </Pressable>
        </View>
        <Text style={styles.subtitle}>
          {idleHideMs === null
            ? t(
                'fourZone.idleWindowsStayVisibleWithTheCurrentSetting',
                'Idle windows stay visible with the current setting.'
              )
            : t(
                'fourZone.newestFirstWindowsHiddenAfterValueOfInactivity',
                'Newest first. Windows hidden after {{timeoutLabel}} of inactivity return when opened or resumed.',
                { timeoutLabel }
              )}
        </Text>
        {expiredItems.length === 0 ? (
          <View style={styles.emptyWrap}>
            <History size={30} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>
              {t('fourZone.noAutoHiddenWindows', 'No auto-hidden windows')}
            </Text>
            <Text style={styles.emptyMsg}>
              {idleHideMs === null
                ? t(
                    'fourZone.chooseATimeoutSuchAs15Or30',
                    'Choose a timeout such as 15 or 30 minutes to list auto-hidden windows here, newest first.'
                  )
                : t(
                    'fourZone.idleWindowsAppearHereWhenHiddenNewestFirst',
                    'Idle windows appear here when hidden, newest first.'
                  )}
            </Text>
          </View>
        ) : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[
              styles.content,
              isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
            ]}
          >
            {expiredItems.map(({ item, disappearedAt }) => {
              const DeviceIcon =
                item.platform === 'win' ? Monitor : item.platform === 'mac' ? Laptop : Server
              const devicePrefix =
                item.platform === 'win' ? 'Win' : item.platform === 'mac' ? 'Mac' : '远程'
              const badgeStyle =
                item.platform === 'win'
                  ? runningStyles.deviceBadgeWin
                  : item.platform === 'mac'
                    ? runningStyles.deviceBadgeMac
                    : runningStyles.deviceBadgeOther
              const badgeTextStyle =
                item.platform === 'win'
                  ? runningStyles.deviceBadgeTextWin
                  : item.platform === 'mac'
                    ? runningStyles.deviceBadgeTextMac
                    : runningStyles.deviceBadgeTextOther
              const badgeColor =
                item.platform === 'win'
                  ? '#60a5fa'
                  : item.platform === 'mac'
                    ? '#c084fc'
                    : '#34d399'
              const kindLabel = item.kind === 'team' ? '团队' : item.kind === 'bot' ? 'Bot' : '项目'
              return (
                <Pressable
                  key={item.key}
                  onPress={() => {
                    onClose()
                    onOpenItem(item)
                  }}
                  style={({ pressed }) => [
                    runningStyles.card,
                    pressed && runningStyles.cardPressed
                  ]}
                >
                  <View style={runningStyles.cardMetaRow}>
                    <View style={runningStyles.metaLeft}>
                      <View style={[runningStyles.deviceBadge, badgeStyle]}>
                        <DeviceIcon size={11} color={badgeColor} />
                        <Text style={badgeTextStyle} numberOfLines={1}>
                          {devicePrefix} · {item.deviceName}
                        </Text>
                      </View>
                      <View style={runningStyles.kindBadge}>
                        <Text style={runningStyles.kindBadgeText}>{kindLabel}</Text>
                      </View>
                    </View>
                    <View style={[runningStyles.statusChip, runningStyles.statusChipIdle]}>
                      <Text style={runningStyles.statusTextIdle}>
                        {formatMobileDisappearedAgo(disappearedAt, now)}
                      </Text>
                    </View>
                  </View>
                  <Text style={runningStyles.cardTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={runningStyles.cardSubtitle} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  )
}

const modalStyles = themedStyleSheet((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bgBase },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgPanel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  subtitle: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    fontSize: 12,
    color: colors.textMuted
  },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.xs
  },
  emptyTitle: { fontSize: 14.5, fontWeight: '600', color: colors.textPrimary, marginTop: 4 },
  emptyMsg: { fontSize: 12.5, color: colors.textSecondary, textAlign: 'center', lineHeight: 18 }
}))
