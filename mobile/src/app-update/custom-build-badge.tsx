import { useEffect } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, typography } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { getMobileCustomBuildInfo } from './custom-build-badge-info'
import {
  applyMobileOtaUpdate,
  checkMobileOtaUpdate,
  openMobileBaseInstaller,
  startMobileOtaLifecycle,
  useMobileOtaState
} from './mobile-ota-updater'

export { getMobileCustomBuildInfo }

export function MobileCustomBuildBadge(props: { onPress?: () => void }) {
  const t = useMobileTranslation()
  const info = getMobileCustomBuildInfo()
  const ota = useMobileOtaState()
  const styles = useThemedStyles(stylesSheet)

  useEffect(() => {
    startMobileOtaLifecycle()
  }, [])

  const shortTag = ota.activeShortTag || info?.shortTag
  if (!shortTag) {
    return null
  }

  const isReady = Boolean(ota.readyShortTag)
  const isBaseUpgrade = !isReady && Boolean(ota.baseUpgradeShortTag)
  const isChecking = ota.phase === 'checking' || ota.phase === 'downloading'

  const label = isReady
    ? t('ota.readyTapApply', 'OTA {{tag}} · Tap to apply', { tag: ota.readyShortTag ?? '' })
    : isBaseUpgrade
      ? t('ota.baseUpgrade', 'New base {{tag}}', { tag: ota.baseUpgradeShortTag ?? '' })
      : isChecking
        ? t('ota.checking', 'Checking…')
        : shortTag

  const handlePress = () => {
    if (isReady) {
      const res = applyMobileOtaUpdate()
      if (!res.reloaded) {
        Alert.alert(
          t('ota.restartNeededTitle', 'Update ready'),
          t('ota.restartNeededBody', 'Close and reopen Orca to load {{tag}}.', {
            tag: ota.readyShortTag ?? ''
          })
        )
      }
      return
    }
    if (isBaseUpgrade) {
      openMobileBaseInstaller()
      return
    }
    if (props.onPress) {
      props.onPress()
      return
    }
    void checkMobileOtaUpdate(true).then((next) => {
      if (!next.readyShortTag && !next.baseUpgradeShortTag) {
        Alert.alert(
          t('ota.upToDateTitle', 'Up to date'),
          next.lastError
            ? t('ota.checkFailedBody', 'OTA check failed: {{error}}', { error: next.lastError })
            : t('ota.upToDateBody', 'Running latest {{tag}}.', {
                tag: next.activeShortTag || shortTag
              })
        )
      }
    })
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={info?.fullLabel ?? shortTag}
      hitSlop={8}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.pill,
        isReady && styles.pillReady,
        isBaseUpgrade && styles.pillBase,
        pressed && pressedStyle
      ]}
    >
      {isReady ? <View style={styles.dotReady} /> : null}
      <Text
        numberOfLines={1}
        style={[styles.text, isReady && styles.textReady, isBaseUpgrade && styles.textBase]}
      >
        {label}
      </Text>
    </Pressable>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  pill: {
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised,
    alignItems: 'center',
    justifyContent: 'center'
  },
  pillReady: {
    backgroundColor: colors.bgRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.agentDone
  },
  pillBase: {
    backgroundColor: colors.agentQuestionTint
  },
  dotReady: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.agentDone
  },
  text: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: typography.monoFamily,
    color: colors.textMuted
  },
  textReady: {
    color: colors.agentDone
  },
  textBase: {
    color: colors.agentQuestionText
  }
}))
