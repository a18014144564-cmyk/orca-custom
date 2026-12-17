import { MobileRunningRecent } from './MobileRunningRecent'
import { MobileRunningCleanupBar } from './MobileRunningCleanupBar'
import { useFocusEffect } from 'expo-router'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  AudioLines,
  BrushCleaning,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Ellipsis,
  History,
  MessageCircleMore,
  Moon,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sun
} from 'lucide-react-native'
import { useCallback, useImperativeHandle, useMemo, useState } from 'react'
import { BackHandler, Pressable, ScrollView, Text, View } from 'react-native'
import { NavBarButton, NavBarButtonOnSheetContext } from '../../components/nav-bar/NavBarButton'
import { MobileCustomBuildBadge } from '../../app-update/custom-build-badge'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { triggerSelection } from '../../platform/haptics/haptics'
import { setMobileAppearancePreference } from '../../theme/mobile-appearance'
import { pressedStyle } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors, useMobileColorScheme } from '../../theme/use-mobile-color-scheme'
import { RunningDevice } from './MobileRunningDeviceSection'
import { RunningLayoutSwitch } from './MobileRunningHeader'
import type { RunningViewProps } from './MobileHomeRunningTab'
import {
  bucketRunningSections,
  isCompleted,
  isDefaultRunningSectionOrder,
  runningDeviceCounts,
  runningDeviceId,
  type RunningCardSectionKind
} from './mobile-running-display'
import {
  moveMobileRunningSection,
  moveMobileRunningSectionToTop,
  resetMobileRunningSectionOrder
} from './mobile-running-prefs'
import { runningDeviceStyles } from './mobile-running-device-styles'

export function MobileRunningDeviceTree(props: RunningViewProps) {
  const { model } = props
  const t = useMobileTranslation()
  const c = useMobileColors()
  const dark = useMobileColorScheme() === 'dark'
  const s = useThemedStyles(runningDeviceStyles)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const wide = isWideLayout
    ? { width: '100%' as const, maxWidth: contentMaxWidth, alignSelf: 'center' as const }
    : undefined
  const [device, setDevice] = useState<string | null>(null)
  const [sheet, setSheet] = useState<'manage' | 'device' | null>(null)
  const [reorderSection, setReorderSection] = useState<{
    kind: RunningCardSectionKind
    title: string
  } | null>(null)
  const [recentOpen, setRecentOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState<'working' | 'attention' | 'completed' | null>(
    null
  )
  useImperativeHandle(
    props.runningHomeRef,
    () => () => {
      setRecentOpen(false)
      setStatusFilter(null)
    },
    []
  )
  const items = device ? model.items.filter((i) => runningDeviceId(i) === device) : model.items
  const shown = useMemo(() => {
    const rows =
      statusFilter === 'completed'
        ? items.filter(isCompleted)
        : statusFilter
          ? items.filter((item) => item.status === statusFilter)
          : items
    return bucketRunningSections(rows, props.prefs.sectionOrder, t)
  }, [items, props.prefs.sectionOrder, statusFilter, t])
  const visibleSectionKinds = useMemo(() => shown.map((section) => section.kind), [shown])
  const handleMoveSection = useCallback(
    (kind: RunningCardSectionKind, delta: -1 | 1) => {
      triggerSelection()
      moveMobileRunningSection(kind, delta, visibleSectionKinds)
    },
    [visibleSectionKinds]
  )
  const recent = device
    ? model.recentItems.filter((i) => runningDeviceId(i) === device)
    : model.recentItems
  const devices = new Map(
    [...model.items, ...model.recentItems].map(
      (item) => [runningDeviceId(item), item.deviceName] as const
    )
  )
  const clearable = device
    ? props.clearableIdleItems.filter((item) => runningDeviceId(item) === device)
    : props.clearableIdleItems
  const counts = runningDeviceCounts(items, recent.length)
  const metrics = [
    {
      id: 'working',
      label: t('runningPanel.executing', 'Working'),
      icon: AudioLines,
      color: c.statusGreen
    },
    {
      id: 'attention',
      label: t('runningPanel.replyDue', 'Reply'),
      icon: MessageCircleMore,
      color: c.agentQuestionText
    },
    {
      id: 'completed',
      label: t('fourZone.recentlyCompleted', 'Recently completed'),
      icon: CircleCheck,
      color: c.statusGreen
    },
    {
      id: 'idle',
      label: t('runningPanel.recent', 'Recently active'),
      icon: History,
      color: c.textMuted
    }
  ] as const
  const back = useCallback(() => setRecentOpen(false), [])
  useFocusEffect(
    useCallback(() => {
      if (!recentOpen) {
        return
      }
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        back()
        return true
      })
      return () => sub.remove()
    }, [back, recentOpen])
  )
  const close = () => setSheet(null)
  return (
    <View style={s.screen}>
      <NavBarButtonOnSheetContext value>
        <View style={[s.header, wide]}>
          {recentOpen ? (
            <>
              <NavBarButton
                icon={ChevronLeft}
                accessibilityLabel={t('common.back', 'Back')}
                onPress={back}
              />
              <Text accessibilityRole="header" style={s.heading} numberOfLines={1}>
                {metrics[3].label}
              </Text>
            </>
          ) : (
            <>
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                adjustsFontSizeToFit
                style={s.title}
              >
                {t('chat.eventRow.running', 'Running')}
              </Text>
              <MobileCustomBuildBadge onPress={props.onOpenSettings} />
              <RunningLayoutSwitch classic={false} onSwitch={props.onSwitch} />
            </>
          )}
          <NavBarButton
            icon={SlidersHorizontal}
            active={device !== null}
            accessibilityLabel={t('runningPanel.deviceFilter', 'Filter by device')}
            onPress={() => setSheet('device')}
          />
          <NavBarButton
            icon={Ellipsis}
            accessibilityLabel={t('runningPanel.manage', 'Manage tasks')}
            onPress={() => setSheet('manage')}
          />
        </View>
      </NavBarButtonOnSheetContext>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        style={recentOpen ? { display: 'none' } : s.flex}
        contentContainerStyle={[s.content, { paddingBottom: props.bottomInset }, wide]}
      >
        <View style={s.metrics}>
          {metrics.map(({ id, label, icon: Icon, color }) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ selected: statusFilter === id }}
              accessibilityLabel={label + ' ' + counts[id]}
              style={({ pressed }) => [
                s.metric,
                statusFilter === id && s.selected,
                pressed && pressedStyle
              ]}
              onPress={() => {
                if (id === 'idle') {
                  setRecentOpen(true)
                } else {
                  setStatusFilter((current) => (current === id ? null : id))
                }
              }}
            >
              <View style={s.metricTop}>
                <Icon size={15} color={color} />
                <Text style={s.metricCount}>{counts[id]}</Text>
                {id === 'idle' && <ChevronRight size={13} color={c.textMuted} />}
              </View>
              <Text style={s.metricLabel} numberOfLines={1} adjustsFontSizeToFit>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
        <MobileRunningCleanupBar
          inset
          model={model}
          timeoutLabel={props.timeoutLabel}
          onExpired={props.onExpired}
          onTimeout={props.onTimeout}
          onClear={props.handleClearIdle}
          items={statusFilter ? [] : clearable}
        />
        {shown.map((section, index) => (
          <RunningDevice
            key={section.id}
            section={section}
            actions={props}
            canMoveUp={index > 0}
            canMoveDown={index < shown.length - 1}
            onMoveUp={shown.length > 1 ? () => handleMoveSection(section.kind, -1) : undefined}
            onMoveDown={shown.length > 1 ? () => handleMoveSection(section.kind, 1) : undefined}
            onLongPressHeader={
              shown.length > 1
                ? () => {
                    triggerSelection()
                    setReorderSection({ kind: section.kind, title: section.title })
                  }
                : undefined
            }
          />
        ))}
        {shown.length === 0 && (
          <Text style={s.empty}>
            {statusFilter
              ? t('runningPanel.noMatches', 'No matching sessions')
              : device
                ? t('runningPanel.unavailable', 'No tasks on this device')
                : t('runningPanel.none', 'No tasks in progress')}
          </Text>
        )}
      </ScrollView>
      {recentOpen && <MobileRunningRecent items={recent} actions={props} />}
      <ActionSheetModal
        visible={sheet === 'device'}
        title={t('runningPanel.deviceFilter', 'Filter by device')}
        onClose={close}
        actions={[
          {
            label: t('runningPanel.devices', 'All devices'),
            checked: !device,
            onPress: () => setDevice(null)
          },
          ...Array.from(devices, ([id, label]) => ({
            id,
            label,
            checked: device === id,
            onPress: () => setDevice(id)
          }))
        ]}
      />
      <ActionSheetModal
        visible={sheet === 'manage'}
        title={t('runningPanel.manage', 'Manage tasks')}
        onClose={close}
        actions={[
          {
            label: t('runningPanel.autoHide', 'Hide when idle'),
            icon: Clock,
            status: props.timeoutLabel,
            closeBeforePress: true,
            onPress: props.onTimeout
          },
          ...(!isDefaultRunningSectionOrder(props.prefs.sectionOrder)
            ? [
                {
                  label: t('fourZone.resetCardOrder', 'Reset card order'),
                  icon: RotateCcw,
                  onPress: () => {
                    triggerSelection()
                    resetMobileRunningSectionOrder()
                  }
                }
              ]
            : []),
          ...(recentOpen || statusFilter
            ? []
            : [
                {
                  label: t('runningPanel.clear', 'Clear unpinned idle windows'),
                  icon: BrushCleaning,
                  status: String(clearable.length),
                  disabled: !clearable.length,
                  onPress: () => props.handleClearIdle(clearable)
                }
              ]),
          {
            label: dark
              ? t('runningPanel.light', 'Switch to light mode')
              : t('runningPanel.dark', 'Switch to dark mode'),
            icon: dark ? Sun : Moon,
            onPress: () =>
              void setMobileAppearancePreference(dark ? 'light' : 'dark').catch(() => {})
          },
          {
            label: t('common.settings', 'Settings'),
            icon: Settings,
            closeBeforePress: true,
            onPress: props.onOpenSettings
          }
        ]}
      />
      <ActionSheetModal
        visible={reorderSection !== null}
        title={
          reorderSection
            ? t('fourZone.reorderTheValueCard', 'Reorder the {{title}} card', {
                title: reorderSection.title
              })
            : undefined
        }
        onClose={() => setReorderSection(null)}
        actions={
          reorderSection
            ? (() => {
                const idx = visibleSectionKinds.indexOf(reorderSection.kind)
                const acts: { label: string; icon?: typeof ArrowUp; onPress: () => void }[] = []
                if (idx > 0) {
                  acts.push({
                    label: t('fourZone.moveToTop', 'Move to top'),
                    icon: ArrowUpDown,
                    onPress: () => {
                      triggerSelection()
                      moveMobileRunningSectionToTop(reorderSection.kind)
                    }
                  })
                  acts.push({
                    label: t('fourZone.moveUpOnePosition', 'Move up one position'),
                    icon: ArrowUp,
                    onPress: () => handleMoveSection(reorderSection.kind, -1)
                  })
                }
                if (idx !== -1 && idx < visibleSectionKinds.length - 1) {
                  acts.push({
                    label: t('fourZone.moveDownOnePosition', 'Move down one position'),
                    icon: ArrowDown,
                    onPress: () => handleMoveSection(reorderSection.kind, 1)
                  })
                }
                if (!isDefaultRunningSectionOrder(props.prefs.sectionOrder)) {
                  acts.push({
                    label: t(
                      'fourZone.restoreDefaultOrderWinBotMac',
                      'Restore default order (Win → Bot → Mac)'
                    ),
                    icon: RotateCcw,
                    onPress: () => {
                      triggerSelection()
                      resetMobileRunningSectionOrder()
                    }
                  })
                }
                return acts
              })()
            : []
        }
      />
    </View>
  )
}
