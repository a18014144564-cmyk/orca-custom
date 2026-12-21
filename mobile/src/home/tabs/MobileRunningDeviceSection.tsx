import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bot,
  ChevronDown,
  ChevronRight,
  Laptop,
  Monitor,
  RotateCcw,
  Server
} from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import { triggerSelection } from '../../platform/haptics/haptics'
import { pressedStyle } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  isDefaultRunningSectionOrder,
  runningSourceTag,
  type RunningCardSection,
  type RunningCardSectionKind
} from './mobile-running-display'
import {
  moveMobileRunningSectionToTop,
  resetMobileRunningSectionOrder
} from './mobile-running-prefs'
import { runningDeviceStyles } from './mobile-running-device-styles'
import { RunningBranch, type RunningBranchActions } from './MobileRunningBranch'

export function RunningDevice({
  section,
  actions,
  compact = false,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onLongPressHeader
}: {
  section: RunningCardSection
  actions: RunningBranchActions
  compact?: boolean
  canMoveUp?: boolean
  canMoveDown?: boolean
  onMoveUp?: () => void
  onMoveDown?: () => void
  onLongPressHeader?: () => void
}) {
  const t = useMobileTranslation()

  const [closed, setClosed] = useState(false)
  const s = useThemedStyles(runningDeviceStyles)
  const c = useMobileColors()
  if (section.trees.length === 0) {
    return null
  }
  const Icon =
    section.kind === 'win'
      ? Monitor
      : section.kind === 'bot'
        ? Bot
        : section.kind === 'mac'
          ? Laptop
          : Server
  const iconColor = section.kind === 'bot' ? c.skillToken : c.textSecondary
  const Arrow = closed ? ChevronRight : ChevronDown
  const showOrder = Boolean(onMoveUp || onMoveDown)
  return (
    <View>
      <View style={s.device}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !closed }}
          onPress={() => setClosed((v) => !v)}
          onLongPress={onLongPressHeader}
          style={s.deviceHead}
        >
          <Icon size={17} color={iconColor} />
          <Text style={s.deviceTitle} numberOfLines={1}>
            {section.title}
          </Text>
          <Text style={[s.meta, s.flex]} numberOfLines={1}>
            {section.subtitle}
          </Text>
        </Pressable>
        {showOrder ? (
          <View style={[s.orderControls, compact && s.orderControlsCompact]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('fourZone.moveValueUp', 'Move {{title}} up', {
                title: section.title
              })}
              disabled={!canMoveUp}
              hitSlop={6}
              onPress={onMoveUp}
              style={({ pressed }) => [
                s.orderBtn,
                compact && s.orderBtnCompact,
                !canMoveUp && s.orderBtnDisabled,
                pressed && pressedStyle
              ]}
            >
              <ArrowUp size={compact ? 13 : 14} color={c.textMuted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('fourZone.moveValueDown', 'Move {{title}} down', {
                title: section.title
              })}
              disabled={!canMoveDown}
              hitSlop={6}
              onPress={onMoveDown}
              style={({ pressed }) => [
                s.orderBtn,
                compact && s.orderBtnCompact,
                !canMoveDown && s.orderBtnDisabled,
                pressed && pressedStyle
              ]}
            >
              <ArrowDown size={compact ? 13 : 14} color={c.textMuted} />
            </Pressable>
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !closed }}
          hitSlop={8}
          onPress={() => setClosed((v) => !v)}
          style={[s.orderBtn, compact && s.orderBtnCompact]}
        >
          <Arrow size={compact ? 15 : 16} color={c.textMuted} />
        </Pressable>
      </View>
      <View style={[s.groups, closed && { display: 'none' }]}>
        <View style={s.group}>
          {section.trees.map((tree, index) => (
            <View key={tree.groupKey}>
              {index > 0 && <View style={s.branchDivider} />}
              <RunningBranch
                tree={tree}
                actions={actions}
                compact={compact}
                embedded
                sourceTag={section.showSourceTag ? runningSourceTag(tree.parent) : undefined}
              />
            </View>
          ))}
        </View>
      </View>
    </View>
  )
}

export function RunningSectionReorderSheet(props: {
  target: { kind: RunningCardSectionKind; title: string } | null
  visibleSectionKinds: readonly RunningCardSectionKind[]
  sectionOrder: readonly RunningCardSectionKind[] | undefined
  onMoveSection: (kind: RunningCardSectionKind, delta: -1 | 1) => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const { target, visibleSectionKinds, sectionOrder, onMoveSection, onClose } = props
  const idx = target ? visibleSectionKinds.indexOf(target.kind) : -1
  return (
    <ActionSheetModal
      visible={target !== null}
      title={
        target
          ? t('fourZone.reorderTheValueCard', 'Reorder the {{title}} card', {
              title: target.title
            })
          : undefined
      }
      onClose={onClose}
      actions={
        target
          ? [
              ...(idx > 0
                ? [
                    {
                      label: t('fourZone.moveToTop', 'Move to top'),
                      icon: ArrowUpDown,
                      onPress: () => {
                        triggerSelection()
                        moveMobileRunningSectionToTop(target.kind)
                      }
                    },
                    {
                      label: t('fourZone.moveUpOnePosition', 'Move up one position'),
                      icon: ArrowUp,
                      onPress: () => onMoveSection(target.kind, -1)
                    }
                  ]
                : []),
              ...(idx !== -1 && idx < visibleSectionKinds.length - 1
                ? [
                    {
                      label: t('fourZone.moveDownOnePosition', 'Move down one position'),
                      icon: ArrowDown,
                      onPress: () => onMoveSection(target.kind, 1)
                    }
                  ]
                : []),
              ...(!isDefaultRunningSectionOrder(sectionOrder)
                ? [
                    {
                      label: t(
                        'fourZone.restoreDefaultOrderWinBotMac',
                        'Restore default order (Win → Bot → Mac)'
                      ),
                      icon: RotateCcw,
                      onPress: () => {
                        triggerSelection()
                        resetMobileRunningSectionOrder()
                      }
                    }
                  ]
                : [])
            ]
          : []
      }
    />
  )
}
