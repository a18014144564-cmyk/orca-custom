import { MobileRunningRecent } from './MobileRunningRecent'
import { MobileRunningCleanupBar } from './MobileRunningCleanupBar'
import { useFocusEffect } from 'expo-router'
import {
  AudioLines,
  BrushCleaning,
  ChevronLeft,
  ChevronRight,
  Clock,
  Ellipsis,
  History,
  MessageCircleMore,
  Moon,
  Settings,
  SlidersHorizontal,
  Sun
} from 'lucide-react-native'
import { useCallback, useImperativeHandle, useMemo, useState } from 'react'
import { BackHandler, Pressable, ScrollView, Text, View } from 'react-native'
import { NavBarButton, NavBarButtonOnSheetContext } from '../../components/nav-bar/NavBarButton'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { setMobileAppearancePreference } from '../../theme/mobile-appearance'
import { pressedStyle } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors, useMobileColorScheme } from '../../theme/use-mobile-color-scheme'
import { RunningDevice } from './MobileRunningBranch'
import { RunningLayoutSwitch } from './MobileRunningHeader'
import type { RunningViewProps } from './MobileHomeRunningTab'
import { runningDeviceId } from './mobile-running-display'
import { runningDeviceStyles } from './mobile-running-device-styles'
import {
  buildMobileRunningTrees,
  type MobileRunningWindowItem as Item
} from './mobile-running-tree'

function bucketDevices(items: readonly Item[]) {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const id = runningDeviceId(item)
    const group = groups.get(id)
    if (group) {
      group.push(item)
    } else {
      groups.set(id, [item])
    }
  }
  const rank = { win: 0, mac: 1, other: 2 }
  return Array.from(groups, ([id, rows]) => ({
    rank: rank[rows[0]!.platform],
    id,
    name: rows[0]!.deviceName,
    trees: buildMobileRunningTrees(rows)
  })).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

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
  const [recentOpen, setRecentOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState<'working' | 'attention' | null>(null)
  useImperativeHandle(
    props.runningHomeRef,
    () => () => {
      setRecentOpen(false)
      setStatusFilter(null)
    },
    []
  )
  const groups = useMemo(() => {
    const rows = statusFilter
      ? model.items.filter((item) => item.status === statusFilter)
      : model.items
    return bucketDevices(rows)
  }, [model.items, statusFilter])
  const items = device ? model.items.filter((i) => runningDeviceId(i) === device) : model.items
  const shown = groups.filter((group) => !device || group.id === device)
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
  const counts = { working: 0, attention: 0, idle: 0 }
  for (const item of items) {
    counts[item.status] +=
      item.status === 'attention' && item.botRow?.kind === 'bot'
        ? item.botRow.pendingItemCount || 1
        : 1
  }
  counts.idle = recent.length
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
                {metrics[2].label}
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
                id === 'idle' && s.historyMetric,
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
              <Icon size={16} color={color} />
              <Text style={s.metricCount}>{counts[id]}</Text>
              <Text style={s.metricLabel} numberOfLines={1} adjustsFontSizeToFit>
                {label}
              </Text>
              {id === 'idle' && <ChevronRight size={14} color={c.textMuted} />}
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
        {shown.map((group) => (
          <RunningDevice key={group.id} trees={group.trees} actions={props} />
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
    </View>
  )
}
