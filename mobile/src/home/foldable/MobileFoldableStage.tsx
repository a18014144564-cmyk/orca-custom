import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  Columns2,
  FolderOpen,
  GitCompareArrows,
  Globe,
  MessageSquare,
  PanelLeft,
  PlusSquare,
  RefreshCw,
  SquareTerminal
} from 'lucide-react-native'
import { memo, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { FoldableBrowserPane } from './FoldableBrowserPane'
import { FoldableHostShellPane } from './FoldableHostShellPane'
import { FoldableSecondaryPicker } from './FoldableSecondaryPicker'
import {
  buildFoldableAuxRoute,
  buildFoldableStageRoute,
  foldableStageBadge,
  foldableStageKey,
  type FoldableAuxMode,
  type FoldableStageTarget
} from './foldable-stage-types'
import { mobileFoldableStyles } from './mobile-foldable-styles'

const AUX_TABS: readonly {
  id: FoldableAuxMode
  label: (t: Translate) => string
  icon: typeof Globe
}[] = [
  {
    id: 'browser',
    label(t) {
      return t('fourZone.browser', 'Browser')
    },
    icon: Globe
  },
  {
    id: 'terminal',
    label(t) {
      return t('fourZone.terminal', 'Terminal')
    },
    icon: SquareTerminal
  },
  {
    id: 'files',
    label(t) {
      return t('fourZone.files', 'Files')
    },
    icon: FolderOpen
  },
  {
    id: 'diff',
    label(t) {
      return t('fourZone.diff', 'Diff')
    },
    icon: GitCompareArrows
  },
  {
    id: 'pick',
    label(t) {
      return t('fourZone.secondWindow', 'Second window')
    },
    icon: PlusSquare
  }
]

/** Unfolded Magic V6 stage: ANY chat (Team / Bot / Project) on the left + Browser / Terminal / Files / Diff / Second Chat on the right. */
export const MobileFoldableStage = memo(function MobileFoldableStage(props: {
  target: FoldableStageTarget | null
  secondaryCandidates: readonly FoldableStageTarget[]
  midCollapsed: boolean
  splitActive: boolean
  hingeGap: number
  onToggleMidCollapsed: () => void
  onToggleSplit: () => void
  onOpenFullScreen: (target: FoldableStageTarget) => void
}) {
  const t = useMobileTranslation()

  const colors = useMobileColors()
  const styles = useThemedStyles(mobileFoldableStyles)
  const { target, splitActive, hingeGap } = props
  const [auxMode, setAuxMode] = useState<FoldableAuxMode>('browser')
  const [browserMounted, setBrowserMounted] = useState(true)
  const [secondaryTarget, setSecondaryTarget] = useState<FoldableStageTarget | null>(null)

  const stageRoute = useMemo(() => (target ? buildFoldableStageRoute(target) : null), [target])

  // Right-side Orca route for terminal / files / diff (works for Projects, Bots, AND Bot Teams via folderWorkspaceId).
  const auxRoute = useMemo(() => {
    if (!target || !splitActive) {
      return null
    }
    if (auxMode === 'terminal' || auxMode === 'files' || auxMode === 'diff') {
      return buildFoldableAuxRoute(target, auxMode)
    }
    if (auxMode === 'pick' && secondaryTarget) {
      return buildFoldableStageRoute(secondaryTarget)
    }
    return null
  }, [auxMode, secondaryTarget, splitActive, target])

  if (!target || !stageRoute) {
    return (
      <View style={styles.stageRoot}>
        <View style={styles.emptyStage}>
          <MessageSquare size={32} color={colors.textMuted} strokeWidth={1.6} />
          <Text style={styles.emptyStageTitle}>
            {t(
              'fourZone.selectATeamBotOrProjectOnThe',
              'Select a team, bot or project on the left to start.'
            )}
          </Text>
          <Text style={styles.emptyStageBody}>
            {t(
              'fourZone.tapSplitViewAtTheTopRightTo',
              'Tap Split view at the top right to open a browser, terminal, files or a second window alongside your chat.'
            )}
          </Text>
        </View>
      </View>
    )
  }

  const stageKey = foldableStageKey(target)
  const badge = foldableStageBadge(target)

  const renderNonBrowserAuxPane = () => {
    if (auxMode === 'browser') {
      return null
    }
    if (auxMode === 'pick') {
      if (!secondaryTarget || !auxRoute) {
        return (
          <FoldableSecondaryPicker
            candidates={props.secondaryCandidates}
            selected={secondaryTarget}
            onPick={setSecondaryTarget}
          />
        )
      }
      return (
        <View style={styles.stagePane}>
          <View style={styles.secondaryHeader}>
            <Text style={styles.secondaryTitle} numberOfLines={1}>
              {secondaryTarget.name}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setSecondaryTarget(null)}
              style={styles.secondarySwitchBtn}
            >
              <RefreshCw size={12} color={colors.textSecondary} />
              <Text style={styles.secondarySwitchText}>
                {t('fourZone.switchWindow', 'Switch window')}
              </Text>
            </Pressable>
          </View>
          <FoldableHostShellPane
            shellKey={`aux:pick:${foldableStageKey(secondaryTarget)}`}
            hostId={secondaryTarget.hostId}
            route={auxRoute}
            onOpenFullScreen={() => props.onOpenFullScreen(secondaryTarget)}
          />
        </View>
      )
    }
    if (!auxRoute) {
      return (
        <View style={styles.emptyStage}>
          <Text style={styles.emptyStageTitle}>
            {t('fourZone.noWorkspaceLinkedToThisWindow', 'No workspace linked to this window')}
          </Text>
          <Text style={styles.emptyStageBody}>
            {t(
              'fourZone.useBrowserDirectlyOrSelectSecondWindowTo',
              'Use Browser directly or select Second window to open a project terminal on the right.'
            )}
          </Text>
        </View>
      )
    }
    return (
      <FoldableHostShellPane
        shellKey={`${stageKey}:aux:${auxMode}`}
        hostId={target.hostId}
        route={auxRoute}
        onOpenFullScreen={() => props.onOpenFullScreen(target)}
      />
    )
  }

  return (
    <View style={styles.stageRoot}>
      <View style={styles.stageBar}>
        <View style={styles.stageTitleWrap}>
          <View style={styles.stageKindBadge}>
            <Text style={styles.stageKindBadgeText}>{badge}</Text>
          </View>
          <Text style={styles.stageTitle} numberOfLines={1}>
            {target.name}
          </Text>
        </View>

        <View style={styles.stageActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              props.midCollapsed
                ? t('fourZone.expandList', 'Expand list')
                : t('fourZone.collapseList', 'Collapse list')
            }
            onPress={props.onToggleMidCollapsed}
            style={({ pressed }) => [styles.stageChip, pressed && styles.railButtonPressed]}
          >
            <PanelLeft size={13} color={colors.textSecondary} />
            <Text style={styles.stageChipText}>
              {props.midCollapsed ? t('fourZone.list', 'List') : t('fourZone.collapse', 'Collapse')}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              splitActive
                ? t('fourZone.exitSplitView', 'Exit split view')
                : t('fourZone.enterSplitView', 'Enter split view')
            }
            onPress={props.onToggleSplit}
            style={({ pressed }) => [
              styles.splitCta,
              splitActive && styles.splitCtaActive,
              pressed && styles.railButtonPressed
            ]}
          >
            <Columns2 size={14} color={splitActive ? colors.onAccent : colors.accentBlue} />
            <Text style={[styles.splitCtaText, splitActive && styles.splitCtaTextActive]}>
              {splitActive
                ? t('fourZone.leaveSplitView', 'Leave split view')
                : t('fourZone.splitView', 'Split view')}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.stageBody}>
        <View style={styles.stagePane}>
          <FoldableHostShellPane
            shellKey={stageKey}
            hostId={target.hostId}
            route={stageRoute}
            onOpenFullScreen={() => props.onOpenFullScreen(target)}
          />
        </View>

        {splitActive ? (
          <>
            <View style={[styles.hingeDividerV, { width: Math.max(hingeGap, 12) }]}>
              <View style={styles.hingeHairlineV} />
            </View>
            <View style={styles.stagePane}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.auxTabBarScroll}
                contentContainerStyle={styles.auxTabBar}
              >
                {AUX_TABS.map((tab) => {
                  const Icon = tab.icon
                  const active = auxMode === tab.id
                  return (
                    <Pressable
                      key={tab.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        setAuxMode(tab.id)
                        if (tab.id === 'browser' && !browserMounted) {
                          setBrowserMounted(true)
                        }
                      }}
                      style={[styles.auxTab, active && styles.auxTabActive]}
                    >
                      <Icon size={13} color={active ? colors.textPrimary : colors.textMuted} />
                      <Text
                        style={[styles.auxTabText, active && styles.auxTabTextActive]}
                        numberOfLines={1}
                      >
                        {tab.label(t)}
                      </Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
              <View style={styles.stagePane}>
                {browserMounted ? (
                  <View style={auxMode === 'browser' ? styles.fill : styles.hidden}>
                    <FoldableBrowserPane />
                  </View>
                ) : null}
                {auxMode !== 'browser' ? renderNonBrowserAuxPane() : null}
              </View>
            </View>
          </>
        ) : null}
      </View>
    </View>
  )
})
