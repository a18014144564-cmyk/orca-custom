import {
  Activity,
  BrushCleaning,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  Layers,
  Settings
} from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { AgentListRow } from '../../agents/agent-list-rows'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { triggerMediumImpact } from '../../platform/haptics/haptics'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { FoldableStageTarget } from '../foldable/foldable-stage-types'
import type { MobileHomeData } from '../use-mobile-home-data'
import { collectBotHomeWorktreeIds } from './mobile-four-zone'
import { mobileRunningStyles } from './mobile-running-styles'
import {
  buildMobileRunningWindows,
  dismissMobileRunningWindows,
  formatIdleHideShortLabel,
  isMobileRunningItemSelected,
  markMobileRunningWindowSeen,
  restoreMobileRunningWindows,
  toggleMobileRunningGroupByDevice,
  toggleMobileRunningWindowPinned,
  toggleRunningSetItem,
  useMobileRunningWindowsPrefs,
  useTrackMobileRunningCompletion,
  type MobileRunningSectionBucket,
  type MobileRunningWindowItem
} from './mobile-running-windows'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'
import { MobileHomeTabHeader, MobileHomeTabHeaderButton } from './MobileHomeTabHeader'
import { MobileRunningSheets } from './MobileRunningSheets'
import { MobileRunningTreeGroup } from './MobileRunningTreeGroup'

/** Center "运行中" live windows hub across all Win / Mac / remote devices with auto-hide and 1-tap clear. */
export function MobileHomeRunningTab(props: {
  data: MobileHomeData
  winHosts: readonly HostCatalogEntry[]
  macHosts: readonly HostCatalogEntry[]
  bottomInset: number
  selectedTarget?: FoldableStageTarget | null
  onOpenAgent: (row: AgentListRow) => void
  onOpenBot: (row: HomeBotRow) => void
  onOpenSettings: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileRunningStyles)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const prefs = useMobileRunningWindowsPrefs()
  const [now, setNow] = useState(() => Date.now())
  const [expiredModalOpen, setExpiredModalOpen] = useState(false)
  const [timeoutSheetOpen, setTimeoutSheetOpen] = useState(false)
  const [menuTarget, setMenuTarget] = useState<{
    primary: MobileRunningWindowItem
    dismissItems: readonly MobileRunningWindowItem[]
  } | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [collapsedSections, setCollapsedSections] = useState<
    ReadonlySet<MobileRunningSectionBucket>
  >(() => new Set())

  const toggleGroupCollapsed = useCallback(
    (groupKey: string) => setCollapsedGroups((prev) => toggleRunningSetItem(prev, groupKey)),
    []
  )
  const toggleSectionCollapsed = useCallback(
    (bucket: MobileRunningSectionBucket) =>
      setCollapsedSections((prev) => toggleRunningSetItem(prev, bucket)),
    []
  )

  const isSelected = useCallback(
    (item: MobileRunningWindowItem) => isMobileRunningItemSelected(item, props.selectedTarget),
    [props.selectedTarget]
  )

  const winHostIds = useMemo(() => new Set(props.winHosts.map((h) => h.id)), [props.winHosts])
  const macHostIds = useMemo(() => new Set(props.macHosts.map((h) => h.id)), [props.macHosts])
  const botHomeWorktreeIds = useMemo(
    () => collectBotHomeWorktreeIds(props.data.bots.rows),
    [props.data.bots.rows]
  )

  const model = useMemo(
    () =>
      buildMobileRunningWindows({
        hosts: props.data.sortedHostCatalog,
        winHostIds,
        macHostIds,
        hostStates: props.data.hostStates,
        worktreeInfo: props.data.worktreeInfo,
        botRows: props.data.bots.rows,
        botHomeWorktreeIds,
        prefs,
        now
      }),
    [
      botHomeWorktreeIds,
      macHostIds,
      now,
      prefs,
      props.data.bots.rows,
      props.data.hostStates,
      props.data.sortedHostCatalog,
      props.data.worktreeInfo,
      winHostIds
    ]
  )

  // Refresh every 15s while idle windows exist so auto-hide timeouts and relative ages stay accurate.
  useEffect(() => {
    if (model.idleCount === 0) {
      return undefined
    }
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [model.idleCount])

  // Keep windows that resume running in the Running list even if their upstream timestamp lags behind idleHideMs.
  useEffect(() => {
    if (prefs.idleHideMs === null || prefs.idleHideMs <= 0) {
      return
    }
    const staleActiveKeys: string[] = []
    for (const item of model.items) {
      if (item.status !== 'working' && item.status !== 'attention') {
        continue
      }
      if (now - item.lastActivityAt >= prefs.idleHideMs) {
        staleActiveKeys.push(item.key)
      }
    }
    if (staleActiveKeys.length > 0) {
      restoreMobileRunningWindows(staleActiveKeys, Date.now())
    }
  }, [model.items, now, prefs.idleHideMs])

  useTrackMobileRunningCompletion(model.items)

  const handleOpenItem = useCallback(
    (item: MobileRunningWindowItem) => {
      markMobileRunningWindowSeen(item)
      if (item.agentRow) {
        props.onOpenAgent(item.agentRow)
      } else if (item.botRow) {
        props.onOpenBot(item.botRow)
      }
    },
    [props]
  )

  const handleOpenExpiredItem = useCallback(
    (item: MobileRunningWindowItem) => {
      const ts = Date.now()
      restoreMobileRunningWindows([item.key], ts)
      setNow(ts)
      handleOpenItem(item)
    },
    [handleOpenItem]
  )

  const handleTogglePin = useCallback((item: MobileRunningWindowItem) => {
    triggerMediumImpact()
    toggleMobileRunningWindowPinned(item.key)
  }, [])

  const handleLongPressItems = useCallback(
    (primary: MobileRunningWindowItem, dismissItems: readonly MobileRunningWindowItem[]) => {
      triggerMediumImpact()
      setMenuTarget({ primary, dismissItems })
    },
    []
  )

  const handleDismissItems = useCallback((items: readonly MobileRunningWindowItem[]) => {
    if (items.length > 0) {
      dismissMobileRunningWindows(items)
    }
  }, [])

  const clearableIdleItems = useMemo(
    () => model.items.filter((item) => item.status === 'idle' && !item.pinned),
    [model.items]
  )

  const handleClearIdle = useCallback(() => {
    if (clearableIdleItems.length === 0) {
      return
    }
    triggerMediumImpact()
    dismissMobileRunningWindows(clearableIdleItems)
  }, [clearableIdleItems])

  const timeoutLabel = formatIdleHideShortLabel(prefs.idleHideMs)
  const expiredCount = model.expiredItems.length
  const summaryText =
    model.activeCount > 0 && model.idleCount > 0
      ? `${model.activeCount} 运行中 · ${model.idleCount} 最近活跃`
      : model.activeCount > 0
        ? `${model.activeCount} 个窗口运行中`
        : model.idleCount > 0
          ? `${model.idleCount} 个最近活跃`
          : '全部设备当前均空闲'

  return (
    <View style={styles.screen}>
      <MobileHomeTabHeader
        title="运行中"
        subtitle={summaryText}
        trailing={
          <>
            <MobileHomeTabHeaderButton
              icon={Layers}
              active={prefs.groupByDevice}
              accessibilityLabel={
                prefs.groupByDevice ? '切换为按活跃混排' : '切换为按 Bot / Win / Mac 分组'
              }
              onPress={toggleMobileRunningGroupByDevice}
            />
            <MobileHomeTabHeaderButton
              icon={Settings}
              accessibilityLabel={t('common.settings', 'Settings')}
              onPress={props.onOpenSettings}
            />
          </>
        }
      />

      <View
        style={[
          styles.statusBar,
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
      >
        <View style={styles.actionGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`已自动消失窗口（${expiredCount}）`}
            onPress={() => setExpiredModalOpen(true)}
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
              已消失
            </Text>
            {expiredCount > 0 ? (
              <View style={styles.expiredCountBadge}>
                <Text style={styles.expiredCountText}>{expiredCount}</Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`空闲消失时间：${timeoutLabel}`}
            onPress={() => setTimeoutSheetOpen(true)}
            style={({ pressed }) => [styles.timeoutPill, pressed && styles.clearBtnPressed]}
          >
            <Clock size={13} color={colors.textSecondary} />
            <Text style={styles.timeoutPillText} numberOfLines={1}>
              {timeoutLabel}
            </Text>
          </Pressable>
        </View>
        {clearableIdleItems.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`一键清理 ${clearableIdleItems.length} 个不聊的窗口`}
            onPress={handleClearIdle}
            style={({ pressed }) => [styles.clearBtn, pressed && styles.clearBtnPressed]}
          >
            <BrushCleaning size={13} color={colors.textPrimary} />
            <Text style={styles.clearBtnText} numberOfLines={1}>
              清理 ({clearableIdleItems.length})
            </Text>
          </Pressable>
        ) : null}
      </View>

      {model.items.length === 0 ? (
        <View style={styles.emptyWrap}>
          <MobileHomeTabEmpty
            icon={Activity}
            title="当前没有在运行的窗口"
            message="任意已连接电脑（Win / Mac）上的项目、Bot 或团队一旦开始跑任务或产生新对话，都会自动出现在这里。"
          />
        </View>
      ) : (
        <ScrollView
          removeClippedSubviews
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            { paddingBottom: props.bottomInset },
            isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
          ]}
        >
          {prefs.groupByDevice
            ? model.groupedByDevice.map((group) => {
                const sectionCollapsed = collapsedSections.has(group.bucket)
                const SectionChevron = sectionCollapsed ? ChevronRight : ChevronDown
                return (
                  <View key={group.bucket} style={styles.deviceSection}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: !sectionCollapsed }}
                      accessibilityLabel={`${group.label}，${sectionCollapsed ? '展开' : '收起'}`}
                      onPress={() => toggleSectionCollapsed(group.bucket)}
                      style={({ pressed }) => [
                        styles.deviceSectionHeader,
                        pressed && styles.clearBtnPressed
                      ]}
                    >
                      <View style={styles.deviceSectionTitleRow}>
                        <SectionChevron size={14} color={colors.textMuted} />
                        <Text
                          style={[
                            styles.deviceSectionTitle,
                            group.bucket === 'active' && styles.deviceSectionTitleActive,
                            group.bucket === 'pinned' && styles.deviceSectionTitlePinned
                          ]}
                        >
                          {group.label}
                        </Text>
                      </View>
                      <Text style={styles.deviceSectionCount}>
                        {group.activeCount > 0 && group.bucket !== 'active'
                          ? `${group.activeCount}/${group.items.length}`
                          : group.items.length}
                      </Text>
                    </Pressable>
                    {!sectionCollapsed
                      ? group.trees.map((tree) => (
                          <MobileRunningTreeGroup
                            key={tree.groupKey}
                            tree={tree}
                            now={now}
                            showDeviceBadge={
                              group.bucket === 'active' ||
                              group.bucket === 'pinned' ||
                              group.bucket === 'bot' ||
                              group.distinctDeviceCount > 1
                            }
                            collapsed={collapsedGroups.has(tree.groupKey)}
                            isSelected={isSelected}
                            onToggleCollapse={toggleGroupCollapsed}
                            onTogglePin={handleTogglePin}
                            onPress={handleOpenItem}
                            onLongPressItems={handleLongPressItems}
                            onDismissItems={handleDismissItems}
                          />
                        ))
                      : null}
                  </View>
                )
              })
            : model.trees.map((tree) => (
                <MobileRunningTreeGroup
                  key={tree.groupKey}
                  tree={tree}
                  now={now}
                  showDeviceBadge
                  collapsed={collapsedGroups.has(tree.groupKey)}
                  isSelected={isSelected}
                  onToggleCollapse={toggleGroupCollapsed}
                  onTogglePin={handleTogglePin}
                  onPress={handleOpenItem}
                  onLongPressItems={handleLongPressItems}
                  onDismissItems={handleDismissItems}
                />
              ))}
        </ScrollView>
      )}

      <MobileRunningSheets
        expiredModalOpen={expiredModalOpen}
        expiredItems={model.expiredItems}
        idleHideMs={prefs.idleHideMs}
        timeoutLabel={timeoutLabel}
        now={now}
        timeoutSheetOpen={timeoutSheetOpen}
        menuTarget={menuTarget}
        onCloseExpired={() => setExpiredModalOpen(false)}
        onOpenExpiredItem={handleOpenExpiredItem}
        onCloseTimeout={() => setTimeoutSheetOpen(false)}
        onCloseMenu={() => setMenuTarget(null)}
      />
    </View>
  )
}
