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
            <Text style={styles.title}>已自动消失窗口 ({expiredItems.length})</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭已自动消失窗口"
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && runningStyles.clearBtnPressed]}
          >
            <X size={18} color={colors.textPrimary} />
          </Pressable>
        </View>
        <Text style={styles.subtitle}>
          {idleHideMs === null
            ? '当前设为「常驻」，空闲窗口不会自动消失。'
            : `按最新消失时间从上到下排序（空闲超 ${timeoutLabel} 自动移出）`}
        </Text>
        {expiredItems.length === 0 ? (
          <View style={styles.emptyWrap}>
            <History size={30} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>暂无已自动消失的窗口</Text>
            <Text style={styles.emptyMsg}>
              {idleHideMs === null
                ? '切换为 15m / 30m 等自动消失档位后，超时隐藏的窗口会按时间倒序出现在这里。'
                : '当空闲窗口超过自动消失时间从「运行中」隐藏后，会按最新消失排在最上方。'}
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
              const kindLabel =
                item.kind === 'team' ? '团队' : item.kind === 'bot' ? 'Bot' : '项目'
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
