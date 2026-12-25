import {
  Activity,
  Bot,
  Columns2,
  FolderGit2,
  Gauge,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Settings,
  type LucideIcon
} from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  buildFiveSlotMobileTabs,
  type FiveSlotHomeTabId,
  type FourZoneHomeTabId,
  type HomeTabId
} from '../tabs/home-tabs'
import { mobileFoldableStyles } from './mobile-foldable-styles'

const RAIL_ICONS: Record<FiveSlotHomeTabId, LucideIcon> = {
  bots: Bot,
  dispatch: Rocket,
  running: Activity,
  projects: FolderGit2,
  usage: Gauge
}

/** Simplified 54dp left AppRail for unfolded tablets/foldables: Bot · Dispatch · Running · Projects · Usage. */
export function MobileFoldableRail(props: {
  tabs: readonly FourZoneHomeTabId[]
  active: HomeTabId
  midCollapsed: boolean
  splitActive: boolean
  botsBadge: number
  dispatchBadge: number
  projectsBadge: number
  runningBadge: number
  onSelect: (tab: FiveSlotHomeTabId) => void
  onLongPressTab: (tab: FourZoneHomeTabId) => void
  onToggleSplit: () => void
  onToggleMidCollapsed: () => void
  onOpenSettings: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(mobileFoldableStyles)
  const orderedSlots = buildFiveSlotMobileTabs(props.tabs)
  const labels: Record<FiveSlotHomeTabId, string> = {
    bots: t('fourZone.bot', 'Bot'),
    dispatch: t('fourZone.dispatch', 'Dispatch'),
    running: t('fourZone.running', 'Running'),
    projects: t('fourZone.projects', 'Projects'),
    usage: t('home.tabs.usage', 'Usage')
  }
  const badges: Record<FiveSlotHomeTabId, number> = {
    bots: props.botsBadge,
    dispatch: props.dispatchBadge,
    running: props.runningBadge,
    projects: props.projectsBadge,
    usage: 0
  }

  return (
    <View style={styles.rail} accessibilityRole="tablist">
      <View style={styles.railGroup}>
        {orderedSlots.map((id) => {
          const Icon = RAIL_ICONS[id]
          const active = props.active === id
          const badge = badges[id]
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityLabel={labels[id]}
              accessibilityState={{ selected: active }}
              onPress={() => props.onSelect(id)}
              onLongPress={id === 'running' ? undefined : () => props.onLongPressTab(id)}
              style={({ pressed }) => [
                styles.railButton,
                active && styles.railButtonActive,
                pressed && styles.railButtonPressed
              ]}
            >
              <Icon
                size={21}
                strokeWidth={active ? 2.2 : 1.8}
                color={active ? colors.textPrimary : colors.textMuted}
              />
              {badge > 0 ? (
                <View style={styles.railBadge} pointerEvents="none">
                  <Text style={styles.railBadgeText}>{badge > 99 ? '99+' : badge}</Text>
                </View>
              ) : null}
            </Pressable>
          )
        })}
      </View>

      <View style={styles.railGroup}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            props.splitActive
              ? t('fourZone.exitSplitView', 'Exit split view')
              : t('fourZone.enterSplitView', 'Enter split view')
          }
          accessibilityState={{ selected: props.splitActive }}
          onPress={props.onToggleSplit}
          style={({ pressed }) => [
            styles.railButton,
            props.splitActive && styles.railSplitActive,
            pressed && styles.railButtonPressed
          ]}
        >
          <Columns2 size={19} color={props.splitActive ? colors.onAccent : colors.textSecondary} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            props.midCollapsed
              ? t('fourZone.expandListPanel', 'Expand list panel')
              : t('fourZone.collapseListPanel', 'Collapse list panel')
          }
          onPress={props.onToggleMidCollapsed}
          style={({ pressed }) => [styles.railButton, pressed && styles.railButtonPressed]}
        >
          {props.midCollapsed ? (
            <PanelLeftOpen size={18} color={colors.textMuted} />
          ) : (
            <PanelLeftClose size={18} color={colors.textMuted} />
          )}
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('fourZone.settings', 'Settings')}
          onPress={props.onOpenSettings}
          style={({ pressed }) => [styles.railButton, pressed && styles.railButtonPressed]}
        >
          <Settings size={18} color={colors.textMuted} />
        </Pressable>
      </View>
    </View>
  )
}
