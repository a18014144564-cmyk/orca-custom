import Constants from 'expo-constants'
import { Pressable, Text } from 'react-native'
import { parseCustomBuildTag, type CustomBuildInfo } from '../../../src/shared/custom-build-info'
import { pressedStyle, radii, typography } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'

export function getMobileCustomBuildInfo(): CustomBuildInfo | null {
  const fromEnv =
    typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_ORCA_CUSTOM_BUILD_TAG : undefined
  const extra = Constants.expoConfig?.extra as { customBuildTag?: unknown } | undefined
  const fromExtra = typeof extra?.customBuildTag === 'string' ? extra.customBuildTag : undefined
  const fromVersion = Constants.expoConfig?.version
  return (
    parseCustomBuildTag(fromEnv) ??
    parseCustomBuildTag(fromExtra) ??
    parseCustomBuildTag(fromVersion)
  )
}

export function MobileCustomBuildBadge(props: { onPress?: () => void }) {
  const info = getMobileCustomBuildInfo()
  const styles = useThemedStyles(stylesSheet)
  if (!info) {
    return null
  }
  return (
    <Pressable
      accessibilityRole={props.onPress ? 'button' : 'text'}
      accessibilityLabel={info.fullLabel}
      disabled={!props.onPress}
      hitSlop={8}
      onPress={props.onPress}
      style={({ pressed }) => [styles.pill, pressed && props.onPress && pressedStyle]}
    >
      <Text numberOfLines={1} style={styles.text}>
        {info.shortTag}
      </Text>
    </Pressable>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised,
    alignItems: 'center',
    justifyContent: 'center'
  },
  text: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: typography.monoFamily,
    color: colors.textMuted
  }
}))
