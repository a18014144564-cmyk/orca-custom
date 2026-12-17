import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  ArrowDown,
  ArrowUp,
  Bot,
  ChevronDown,
  ChevronRight,
  Laptop,
  Monitor,
  Server
} from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { pressedStyle } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { runningSourceTag, type RunningCardSection } from './mobile-running-display'
import { runningDeviceStyles } from './mobile-running-device-styles'
import { RunningBranch, type RunningBranchActions } from './MobileRunningBranch'

export function RunningDevice({
  section,
  actions,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onLongPressHeader
}: {
  section: RunningCardSection
  actions: RunningBranchActions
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
          <View style={s.orderControls}>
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
                !canMoveUp && s.orderBtnDisabled,
                pressed && pressedStyle
              ]}
            >
              <ArrowUp size={14} color={c.textMuted} />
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
                !canMoveDown && s.orderBtnDisabled,
                pressed && pressedStyle
              ]}
            >
              <ArrowDown size={14} color={c.textMuted} />
            </Pressable>
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !closed }}
          hitSlop={8}
          onPress={() => setClosed((v) => !v)}
          style={s.orderBtn}
        >
          <Arrow size={16} color={c.textMuted} />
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
