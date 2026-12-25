import { useEffect, useRef, useState } from 'react'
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
import { MobileOtaUpdateModal } from './MobileOtaUpdateModal'

export { getMobileCustomBuildInfo }

export function MobileCustomBuildBadge(props: { onPress?: () => void }) {
  const t = useMobileTranslation()
  const info = getMobileCustomBuildInfo()
  const ota = useMobileOtaState()
  const styles = useThemedStyles(stylesSheet)
  const [modalOpen, setModalOpen] = useState(false)
  const autoShownTagRef = useRef<string | null>(null)

  useEffect(() => {
    startMobileOtaLifecycle()
  }, [])

  useEffect(() => {
    if (
      ota.phase === 'ready' &&
      ota.readyBuildTag &&
      autoShownTagRef.current !== ota.readyBuildTag
    ) {
      autoShownTagRef.current = ota.readyBuildTag
      setModalOpen(true)
    }
  }, [ota.phase, ota.readyBuildTag])

  const shortTag = ota.activeShortTag || info?.shortTag
  if (!shortTag) {
    return null
  }

  const isReady = Boolean(ota.readyShortTag)
  const isDownloading = ota.phase === 'downloading' || ota.phase === 'extracting'
  const isBaseUpgrade = !isReady && Boolean(ota.baseUpgradeShortTag)

  const label = isReady
    ? t('ota.readyTapApply', 'OTA {{tag}} · Tap to apply', { tag: ota.readyShortTag ?? '' })
    : isDownloading
      ? t('ota.downloadingShort', 'Downloading {{pct}}%', { pct: ota.progressPercent })
      : isBaseUpgrade
        ? t('ota.baseUpgrade', 'New base {{tag}}', { tag: ota.baseUpgradeShortTag ?? '' })
        : ota.phase === 'checking'
          ? t('ota.checking', 'Checking…')
          : shortTag

  const handlePress = () => {
    if (props.onPress && !isReady && !isDownloading && !isBaseUpgrade) {
      props.onPress()
      return
    }
    setModalOpen(true)
    if (!isReady && !isDownloading && !isBaseUpgrade && ota.phase !== 'checking') {
      void checkMobileOtaUpdate(true)
    }
  }

  const handleClose = () => {
    setModalOpen(false)
    if (ota.readyBuildTag) {
      autoShownTagRef.current = ota.readyBuildTag
    }
  }

  const handleApply = () => {
    const res = applyMobileOtaUpdate()
    if (!res.reloaded) {
      setModalOpen(false)
      Alert.alert(
        t('ota.restartNeededTitle', 'Update ready'),
        t('ota.restartNeededBody', 'Close and reopen Orca to load {{tag}}.', {
          tag: ota.readyShortTag ?? ''
        })
      )
    }
  }

  return (
    <>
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

      <MobileOtaUpdateModal
        visible={modalOpen}
        ota={ota}
        shortTag={shortTag}
        fullLabel={info?.fullLabel ?? shortTag}
        onClose={handleClose}
        onCheck={() => void checkMobileOtaUpdate(true)}
        onApply={handleApply}
        onDownloadBase={openMobileBaseInstaller}
      />
    </>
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
