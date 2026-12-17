import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { ChevronDown, ChevronRight, Laptop, Monitor, Pin, Server } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { radii } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileRunningStyles } from './mobile-running-styles'
import { getDismissibleRunningTreeItems } from './mobile-running-tree'
import { MobileRunningSwipeClearRow } from './MobileRunningSwipeClearRow'
import {
  formatRunningWindowAge,
  type MobileRunningWindowItem,
  type MobileRunningWindowTree
} from './mobile-running-windows'

const KIND_LABELS = { project: '项目', bot: 'Bot', team: '团队' } as const

function StatusChip({ item, now }: { item: MobileRunningWindowItem; now: number }) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileRunningStyles)
  const completed = item.status === 'idle' && item.completedUnseen === true
  const chipStyle =
    item.status === 'attention'
      ? styles.statusChipAttention
      : item.status === 'working'
        ? styles.statusChipWorking
        : completed
          ? styles.statusChipSuccess
          : styles.statusChipIdle
  const textStyle =
    item.status === 'attention'
      ? styles.statusTextAttention
      : item.status === 'working'
        ? styles.statusTextWorking
        : completed
          ? styles.statusTextSuccess
          : styles.statusTextIdle
  const dotColor =
    item.status === 'attention'
      ? colors.statusRed
      : item.status === 'working'
        ? colors.statusAmber
        : completed
          ? colors.statusGreen
          : colors.textMuted
  return (
    <View style={[styles.statusChip, chipStyle]}>
      <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
      <Text style={textStyle}>{formatRunningWindowAge(item, now)}</Text>
    </View>
  )
}

const MobileRunningParentCard = memo(function MobileRunningParentCard(props: {
  item: MobileRunningWindowItem
  now: number
  showDeviceBadge: boolean
  selected: boolean
  branchCount: number
  activeBranchCount: number
  collapsed: boolean
  swipeClearable: boolean
  onSwipeClear: () => void
  onToggleCollapse?: () => void
  onTogglePin: (item: MobileRunningWindowItem) => void
  onPress: (item: MobileRunningWindowItem) => void
  onLongPress: () => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(mobileRunningStyles)
  const { item } = props
  const DeviceIcon = item.platform === 'win' ? Monitor : item.platform === 'mac' ? Laptop : Server
  const deviceBadgeStyle =
    item.platform === 'win'
      ? styles.deviceBadgeWin
      : item.platform === 'mac'
        ? styles.deviceBadgeMac
        : styles.deviceBadgeOther
  const deviceTextStyle =
    item.platform === 'win'
      ? styles.deviceBadgeTextWin
      : item.platform === 'mac'
        ? styles.deviceBadgeTextMac
        : styles.deviceBadgeTextOther
  const deviceIconColor =
    item.platform === 'win' ? '#60a5fa' : item.platform === 'mac' ? '#c084fc' : '#34d399'
  const Chevron = props.collapsed ? ChevronRight : ChevronDown
  const branchActive = props.activeBranchCount > 0

  return (
    <MobileRunningSwipeClearRow
      enabled={props.swipeClearable}
      borderRadius={radii.surface}
      accessibilityLabel={t('fourZone.clearValue', 'Clear {{title}}', { title: item.title })}
      onClear={props.onSwipeClear}
    >
      {(guardPress) => (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: props.selected }}
          accessibilityLabel={`${item.deviceName}，${item.title}`}
          onPress={guardPress(() => props.onPress(item))}
          onLongPress={props.onLongPress}
          style={({ pressed }) => [
            styles.card,
            item.pinned && styles.cardPinned,
            props.selected && styles.cardSelected,
            pressed && styles.cardPressed
          ]}
        >
          <View style={styles.cardMetaRow}>
            <View style={styles.metaLeft}>
              {props.showDeviceBadge ? (
                <View style={[styles.deviceBadge, deviceBadgeStyle]}>
                  <DeviceIcon size={11} color={deviceIconColor} />
                  <Text style={deviceTextStyle} numberOfLines={1}>
                    {item.platform === 'win'
                      ? t('fourZone.winValue', 'Win · {{deviceName}}', {
                          deviceName: item.deviceName
                        })
                      : item.platform === 'mac'
                        ? t('fourZone.macValue', 'Mac · {{deviceName}}', {
                            deviceName: item.deviceName
                          })
                        : item.deviceName}
                  </Text>
                </View>
              ) : null}
              <View style={styles.kindBadge}>
                <Text style={styles.kindBadgeText}>{KIND_LABELS[item.kind]}</Text>
              </View>
              {item.pinned ? (
                <View style={styles.pinBadge}>
                  <Pin size={10} color="#3b82f6" />
                  <Text style={styles.pinBadgeText}>{t('fourZone.pin', 'Pin')}</Text>
                </View>
              ) : null}
            </View>
            <StatusChip item={item} now={props.now} />
          </View>

          <View style={styles.titleRow}>
            <Text style={[styles.cardTitle, { flex: 1 }]} numberOfLines={1}>
              {item.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                item.pinned
                  ? t('fourZone.unpinValue', 'Unpin {{title}}', { title: item.title })
                  : t('fourZone.pinValue', 'Pin {{title}}', { title: item.title })
              }
              hitSlop={6}
              onPress={(e) => {
                e.stopPropagation()
                props.onTogglePin(item)
              }}
              style={[styles.pinBtn, item.pinned && styles.pinBtnActive]}
            >
              <Pin size={13} color={item.pinned ? '#3b82f6' : colors.textMuted} />
            </Pressable>
          </View>
          {item.subtitle && item.subtitle !== item.title ? (
            <Text style={styles.cardSubtitle} numberOfLines={1}>
              {item.subtitle}
            </Text>
          ) : null}
          {props.branchCount > 0 && props.onToggleCollapse ? (
            <View style={styles.branchFooterRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  props.collapsed
                    ? t('fourZone.expandBranches', 'Expand branches')
                    : t('fourZone.collapseBranches', 'Collapse branches')
                }
                hitSlop={6}
                onPress={(e) => {
                  e.stopPropagation()
                  props.onToggleCollapse?.()
                }}
                style={[styles.branchCountPill, branchActive && styles.branchCountPillActive]}
              >
                <Chevron size={11} color={branchActive ? colors.statusAmber : colors.textMuted} />
                <Text style={branchActive ? styles.branchCountTextActive : styles.branchCountText}>
                  {props.branchCount} {t('fourZone.subtabs', 'subtabs')}
                  {branchActive
                    ? t('fourZone.valueRunning', ' · {{activeBranchCount}} running', {
                        activeBranchCount: props.activeBranchCount
                      })
                    : ''}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </Pressable>
      )}
    </MobileRunningSwipeClearRow>
  )
})

const MobileRunningBranchRow = memo(function MobileRunningBranchRow(props: {
  item: MobileRunningWindowItem
  now: number
  selected: boolean
  onTogglePin: (item: MobileRunningWindowItem) => void
  onPress: (item: MobileRunningWindowItem) => void
  onLongPress: (item: MobileRunningWindowItem) => void
  onSwipeClear: (item: MobileRunningWindowItem) => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(mobileRunningStyles)
  const { item } = props
  return (
    <View style={styles.branchRowWrap}>
      <View style={styles.branchElbow} pointerEvents="none" />
      <MobileRunningSwipeClearRow
        enabled={item.status === 'idle' && !item.pinned}
        borderRadius={radii.surface - 2}
        accessibilityLabel={t('fourZone.clearValue', 'Clear {{title}}', { title: item.title })}
        onClear={() => props.onSwipeClear(item)}
      >
        {(guardPress) => (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: props.selected }}
            accessibilityLabel={`${item.title}，${item.kind === 'bot' ? '子标签' : '同工作区标签'}`}
            onPress={guardPress(() => props.onPress(item))}
            onLongPress={() => props.onLongPress(item)}
            style={({ pressed }) => [
              styles.branchRow,
              item.pinned && styles.cardPinned,
              props.selected && styles.branchRowSelected,
              pressed && styles.cardPressed
            ]}
          >
            <View style={styles.branchMain}>
              <Text style={styles.branchTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.branchMeta} numberOfLines={1}>
                {item.kind === 'bot'
                  ? t('fourZone.subtabs', 'subtabs')
                  : t('fourZone.tabsInThisWorkspace', 'Tabs in this workspace')}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                item.pinned
                  ? t('fourZone.unpinValue', 'Unpin {{title}}', { title: item.title })
                  : t('fourZone.pinValue', 'Pin {{title}}', { title: item.title })
              }
              hitSlop={6}
              onPress={(e) => {
                e.stopPropagation()
                props.onTogglePin(item)
              }}
              style={[styles.pinBtn, item.pinned && styles.pinBtnActive]}
            >
              <Pin size={12} color={item.pinned ? '#3b82f6' : colors.textMuted} />
            </Pressable>
            <StatusChip item={item} now={props.now} />
          </Pressable>
        )}
      </MobileRunningSwipeClearRow>
    </View>
  )
})

export const MobileRunningTreeGroup = memo(function MobileRunningTreeGroup(props: {
  tree: MobileRunningWindowTree
  now: number
  showDeviceBadge: boolean
  collapsed: boolean
  isSelected: (item: MobileRunningWindowItem) => boolean
  onToggleCollapse: (groupKey: string) => void
  onTogglePin: (item: MobileRunningWindowItem) => void
  onPress: (item: MobileRunningWindowItem) => void
  onLongPressItems: (
    primary: MobileRunningWindowItem,
    dismissItems: readonly MobileRunningWindowItem[]
  ) => void
  onDismissItems: (items: readonly MobileRunningWindowItem[]) => void
}) {
  const styles = useThemedStyles(mobileRunningStyles)
  const { tree } = props
  const hasChildren = tree.children.length > 0
  const dismissibleGroupItems = getDismissibleRunningTreeItems(tree)
  return (
    <View style={styles.treeWrap}>
      <MobileRunningParentCard
        item={tree.parent}
        now={props.now}
        showDeviceBadge={props.showDeviceBadge}
        selected={props.isSelected(tree.parent)}
        branchCount={tree.children.length}
        activeBranchCount={tree.activeChildCount}
        collapsed={props.collapsed}
        swipeClearable={dismissibleGroupItems.length > 0}
        onSwipeClear={() => props.onDismissItems(dismissibleGroupItems)}
        onToggleCollapse={hasChildren ? () => props.onToggleCollapse(tree.groupKey) : undefined}
        onTogglePin={props.onTogglePin}
        onPress={props.onPress}
        onLongPress={() => props.onLongPressItems(tree.parent, dismissibleGroupItems)}
      />
      {hasChildren && !props.collapsed ? (
        <View style={styles.childrenList}>
          <View style={styles.trunkLine} pointerEvents="none" />
          {tree.children.map((child) => (
            <MobileRunningBranchRow
              key={child.key}
              item={child}
              now={props.now}
              selected={props.isSelected(child)}
              onTogglePin={props.onTogglePin}
              onPress={props.onPress}
              onLongPress={(item) =>
                props.onLongPressItems(item, item.status === 'idle' && !item.pinned ? [item] : [])
              }
              onSwipeClear={(item) => props.onDismissItems([item])}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
})
