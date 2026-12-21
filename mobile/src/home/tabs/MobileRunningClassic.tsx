import { MobileRunningCleanupBar } from './MobileRunningCleanupBar'
import { Activity, ChevronDown, ChevronRight, Layers, Settings } from 'lucide-react-native'
import { useCallback, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { NavBar } from '../../components/nav-bar/NavBar'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileRunningStyles } from './mobile-running-styles'
import {
  toggleMobileRunningGroupByDevice,
  toggleRunningSetItem,
  type MobileRunningSectionBucket
} from './mobile-running-windows'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'
import { MobileHomeTabHeaderButton } from './MobileHomeTabHeader'
import { MobileRunningTreeGroup } from './MobileRunningTreeGroup'
import { RunningLayoutSwitch } from './MobileRunningHeader'
import type { RunningViewProps } from './MobileHomeRunningTab'

export function MobileRunningClassic(props: RunningViewProps) {
  const {
    model,
    prefs,
    now,
    isSelected,
    handleOpenItem,
    handleLongPressItems,
    handleDismissItems,
    handleTogglePin
  } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileRunningStyles)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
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

  const summaryText =
    [
      model.activeCount ? model.activeCount + ' ' + t('chat.eventRow.running', 'Running') : '',
      model.idleCount ? model.idleCount + ' ' + t('runningPanel.recent', 'Recently active') : ''
    ]
      .filter(Boolean)
      .join(' · ') || t('runningPanel.none', 'No tasks in progress')

  return (
    <View style={styles.screen}>
      <NavBar
        grouped
        leading={<RunningLayoutSwitch classic compact={props.compact} onSwitch={props.onSwitch} />}
        title={t('chat.eventRow.running', 'Running')}
        subtitle={summaryText}
        trailing={
          <>
            <MobileHomeTabHeaderButton
              icon={Layers}
              active={prefs.groupByDevice}
              accessibilityLabel={
                prefs.groupByDevice
                  ? t('runningPanel.mixed', 'Sort by activity')
                  : t('runningPanel.byDevice', 'Group by device')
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

      <MobileRunningCleanupBar
        compact={props.compact}
        model={model}
        timeoutLabel={props.timeoutLabel}
        onExpired={props.onExpired}
        onTimeout={props.onTimeout}
        onClear={props.handleClearIdle}
        items={props.clearableIdleItems}
      />

      {model.items.length === 0 ? (
        <View style={styles.emptyWrap}>
          <MobileHomeTabEmpty
            icon={Activity}
            title={t('runningPanel.none', 'No tasks in progress')}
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
                      accessibilityLabel={`${group.label}，${sectionCollapsed ? t('runningPanel.expand', 'Expand') : t('runningPanel.collapse', 'Collapse')}`}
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
                        {group.bucket === 'active' ? group.activeCount : group.items.length}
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
    </View>
  )
}
