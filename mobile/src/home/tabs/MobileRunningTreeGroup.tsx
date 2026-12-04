import { ChevronDown, ChevronRight, Laptop, Monitor, Server } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileRunningStyles } from './mobile-running-styles'
import {
  formatRunningWindowAge,
  type MobileRunningWindowItem,
  type MobileRunningWindowTree
} from './mobile-running-windows'

const KIND_LABELS = { project: '项目', bot: 'Bot', team: '团队' } as const

function StatusChip({ item, now }: { item: MobileRunningWindowItem; now: number }) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileRunningStyles)
  const chipStyle =
    item.status === 'attention'
      ? styles.statusChipAttention
      : item.status === 'working'
        ? styles.statusChipWorking
        : styles.statusChipIdle
  const textStyle =
    item.status === 'attention'
      ? styles.statusTextAttention
      : item.status === 'working'
        ? styles.statusTextWorking
        : styles.statusTextIdle
  const dotColor =
    item.status === 'attention'
      ? colors.statusRed
      : item.status === 'working'
        ? colors.statusAmber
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
  onToggleCollapse?: () => void
  onPress: (item: MobileRunningWindowItem) => void
  onLongPress: (item: MobileRunningWindowItem) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileRunningStyles)
  const { item } = props
  const DeviceIcon =
    item.platform === 'win' ? Monitor : item.platform === 'mac' ? Laptop : Server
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
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={`${item.deviceName}，${item.title}`}
      onPress={() => props.onPress(item)}
      onLongPress={() => props.onLongPress(item)}
      style={({ pressed }) => [
        styles.card,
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
                  ? `Win · ${item.deviceName}`
                  : item.platform === 'mac'
                    ? `Mac · ${item.deviceName}`
                    : item.deviceName}
              </Text>
            </View>
          ) : null}
          <View style={styles.kindBadge}>
            <Text style={styles.kindBadgeText}>{KIND_LABELS[item.kind]}</Text>
          </View>
          {props.branchCount > 0 && props.onToggleCollapse ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.collapsed ? '展开子分支' : '折叠子分支'}
              hitSlop={6}
              onPress={(e) => {
                e.stopPropagation()
                props.onToggleCollapse?.()
              }}
              style={[styles.branchCountPill, branchActive && styles.branchCountPillActive]}
            >
              <Chevron
                size={11}
                color={branchActive ? colors.statusAmber : colors.textMuted}
              />
              <Text style={branchActive ? styles.branchCountTextActive : styles.branchCountText}>
                {props.branchCount} 子标签{branchActive ? ` · ${props.activeBranchCount} 运行` : ''}
              </Text>
            </Pressable>
          ) : null}
        </View>
        <StatusChip item={item} now={props.now} />
      </View>

      <Text style={styles.cardTitle} numberOfLines={1}>
        {item.title}
      </Text>
      {item.subtitle && item.subtitle !== item.title ? (
        <Text style={styles.cardSubtitle} numberOfLines={1}>
          {item.subtitle}
        </Text>
      ) : null}
    </Pressable>
  )
})

const MobileRunningBranchRow = memo(function MobileRunningBranchRow(props: {
  item: MobileRunningWindowItem
  now: number
  selected: boolean
  onPress: (item: MobileRunningWindowItem) => void
  onLongPress: (item: MobileRunningWindowItem) => void
}) {
  const styles = useThemedStyles(mobileRunningStyles)
  const { item } = props
  return (
    <View style={styles.branchRowWrap}>
      <View style={styles.branchElbow} pointerEvents="none" />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={`${item.title}，${item.kind === 'bot' ? '子标签' : '同工作区标签'}`}
        onPress={() => props.onPress(item)}
        onLongPress={() => props.onLongPress(item)}
        style={({ pressed }) => [
          styles.branchRow,
          props.selected && styles.branchRowSelected,
          pressed && styles.cardPressed
        ]}
      >
        <View style={styles.branchMain}>
          <Text style={styles.branchTitle} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={styles.branchMeta} numberOfLines={1}>
            {item.kind === 'bot' ? '子标签' : '同工作区标签'}
          </Text>
        </View>
        <StatusChip item={item} now={props.now} />
      </Pressable>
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
  onPress: (item: MobileRunningWindowItem) => void
  onLongPress: (item: MobileRunningWindowItem) => void
}) {
  const styles = useThemedStyles(mobileRunningStyles)
  const { tree } = props
  const hasChildren = tree.children.length > 0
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
        onToggleCollapse={hasChildren ? () => props.onToggleCollapse(tree.groupKey) : undefined}
        onPress={props.onPress}
        onLongPress={props.onLongPress}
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
              onPress={props.onPress}
              onLongPress={props.onLongPress}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
})
