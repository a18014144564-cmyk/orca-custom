import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useSerializedStoredState } from '../../storage/use-serialized-stored-state'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

const key = 'orca.custom.runningLayout.v1'
const load = async () => (await AsyncStorage.getItem(key).catch(() => null)) === 'classic'
const save = (classic: boolean) => AsyncStorage.setItem(key, classic ? 'classic' : 'tree')

export function useRunningLayout() {
  const { value: classic, refresh, persist, setValue } = useSerializedStoredState(false, load, save)
  useEffect(refresh, [refresh])
  return {
    classic,
    onSwitch: () => {
      setValue(!classic)
      persist(!classic)
    }
  }
}
export function RunningLayoutSwitch({
  classic,
  compact = false,
  onSwitch
}: {
  classic: boolean
  compact?: boolean
  onSwitch: () => void
}) {
  const s = useThemedStyles(styles)
  const t = useMobileTranslation()
  return (
    <View style={[s.track, compact && s.trackCompact]}>
      {[t('runningPanel.classic', 'Classic'), t('runningPanel.tree', 'New')].map((name, i) => {
        const selected = classic === (i === 0)
        return (
          <Pressable
            key={name}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={selected ? undefined : onSwitch}
            hitSlop={{ top: 6, bottom: 6 }}
            style={({ pressed }) => [s.option, selected && s.selected, pressed && pressedStyle]}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit style={[s.label, selected && s.active]}>
              {name}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
const styles = themedStyleSheet((c, scheme) => ({
  track: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radii.control,
    width: 88,
    backgroundColor: c.cardPillFill
  },
  trackCompact: {
    width: 72,
    padding: 2
  },
  option: {
    flex: 1,
    minHeight: 28,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radii.tile,
    paddingHorizontal: spacing.xxs
  },
  selected: { backgroundColor: scheme === 'light' ? c.bgBase : c.bgRaised },
  label: { ...type.footnote, color: c.textSecondary },
  active: { color: c.textPrimary, fontWeight: '600' }
}))
