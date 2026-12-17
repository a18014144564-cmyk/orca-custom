import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { Maximize2, Monitor, Plus, TabletSmartphone } from 'lucide-react-native'
import { useMemo } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { AgentListRow } from '../../agents/agent-list-rows'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { FoldableHostShellPane } from './FoldableHostShellPane'
import {
  buildFoldableStageRoute,
  foldableStageKey,
  type FoldableStageTarget
} from './foldable-stage-types'
import { mobileFoldableStyles } from './mobile-foldable-styles'

/** Honor Magic V6 horizontal half-folded Tabletop Mode: live monitor on top half, ergonomic deck on bottom half. */
export function MobileFoldableTabletopView(props: {
  target: FoldableStageTarget | null
  activeAgents: readonly AgentListRow[]
  hingeCenter: number | null
  screenHeight: number
  hingeGap: number
  onSelectAgent: (row: AgentListRow) => void
  onOpenFullScreen: (target: FoldableStageTarget) => void
  onNewWorkspace: () => void
  onExitTabletop: () => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(mobileFoldableStyles)
  const { target, activeAgents, hingeCenter, screenHeight, hingeGap } = props
  const stageRoute = useMemo(() => (target ? buildFoldableStageRoute(target) : null), [target])
  const topHeight =
    hingeCenter != null && hingeCenter > 160 && hingeCenter < screenHeight - 180
      ? Math.round(hingeCenter - hingeGap / 2)
      : Math.round(screenHeight * 0.54)

  return (
    <View style={styles.tabletopRoot}>
      <View style={[styles.tabletopTop, { height: topHeight }]}>
        {target && stageRoute ? (
          <FoldableHostShellPane
            shellKey={`tt:${foldableStageKey(target)}`}
            hostId={target.hostId}
            route={stageRoute}
            onOpenFullScreen={() => props.onOpenFullScreen(target)}
          />
        ) : (
          <View style={styles.emptyStage}>
            <Monitor size={30} color={colors.textMuted} strokeWidth={1.6} />
            <Text style={styles.emptyStageTitle}>
              {t('fourZone.tabletopMonitor', 'Tabletop monitor')}
            </Text>
            <Text style={styles.emptyStageBody}>
              {t(
                'fourZone.chooseARunningChatBelowToFollowOutput',
                'Choose a running chat below to follow output above and control it below.'
              )}
            </Text>
          </View>
        )}
      </View>

      <View style={[styles.tabletopHinge, { height: Math.max(hingeGap, 12) }]} />

      <View style={styles.tabletopBottom}>
        <View style={styles.tabletopHeader}>
          <Text style={styles.tabletopTitle} numberOfLines={1}>
            {target
              ? t('fourZone.tabletopMonitorValue', 'Tabletop monitor · {{name}}', {
                  name: target.name
                })
              : t('fourZone.tabletopControls', 'Tabletop controls')}
          </Text>
          <Text style={styles.tabletopTileHint}>
            {activeAgents.length > 0
              ? t('fourZone.activeDirectChatsValue', 'Active direct chats: {{value0}}', {
                  value0: activeAgents.length
                })
              : t('fourZone.noActiveDirectChats', 'No active direct chats')}
          </Text>
        </View>

        {activeAgents.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabletopAgentStrip}
          >
            {activeAgents.slice(0, 8).map((row) => {
              const selected =
                target?.kind === 'session' &&
                target.hostId === row.hostId &&
                target.worktreeId === row.entry.worktreeId
              const dotColor =
                row.dotState === 'working' || row.dotState === 'monitoring'
                  ? colors.statusAmber
                  : colors.statusGreen
              return (
                <Pressable
                  key={row.key}
                  accessibilityRole="button"
                  onPress={() => props.onSelectAgent(row)}
                  style={[styles.tabletopAgentChip, selected && styles.tabletopAgentChipActive]}
                >
                  <View style={[styles.statusDotSmall, { backgroundColor: dotColor }]} />
                  <Text style={styles.tabletopAgentText} numberOfLines={1}>
                    {row.title}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        ) : null}

        <View style={styles.tabletopActionsRow}>
          {target ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => props.onOpenFullScreen(target)}
              style={({ pressed }) => [
                styles.tabletopTile,
                styles.tabletopTilePrimary,
                pressed && styles.railButtonPressed
              ]}
            >
              <Maximize2 size={18} color={colors.onAccent} />
              <Text style={[styles.tabletopTileLabel, styles.tabletopTileLabelPrimary]}>
                {t('fourZone.interact', 'Interact')}
              </Text>
              <Text style={[styles.tabletopTileHint, styles.tabletopTileHintPrimary]}>
                {t('fourZone.approveOrDictate', 'Approve or dictate')}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            onPress={props.onNewWorkspace}
            style={({ pressed }) => [styles.tabletopTile, pressed && styles.railButtonPressed]}
          >
            <Plus size={18} color={colors.textPrimary} />
            <Text style={styles.tabletopTileLabel}>{t('fourZone.newChat', 'New chat')}</Text>
            <Text style={styles.tabletopTileHint}>
              {t('fourZone.startOnAConnectedHost', 'Start on a connected host')}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={props.onExitTabletop}
            style={({ pressed }) => [styles.tabletopTile, pressed && styles.railButtonPressed]}
          >
            <TabletSmartphone size={18} color={colors.textPrimary} />
            <Text style={styles.tabletopTileLabel}>
              {t('fourZone.backToWorkspace', 'Back to workspace')}
            </Text>
            <Text style={styles.tabletopTileHint}>
              {t('fourZone.threeColumnView', 'Three-column view')}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  )
}
