import { CheckCircle2, Download, RefreshCw } from 'lucide-react-native'
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { radii, typography } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { MobileOtaState } from './mobile-ota-updater'

function formatMb(bytes: number): string {
  return (Math.max(0, bytes) / 1024 / 1024).toFixed(1)
}

export function MobileOtaUpdateModal(props: {
  visible: boolean
  ota: MobileOtaState
  shortTag: string
  fullLabel: string
  onClose: () => void
  onCheck: () => void
  onApply: () => void
  onDownloadBase: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { ota, shortTag, fullLabel } = props

  const isReady = ota.phase === 'ready' && Boolean(ota.readyShortTag)
  const isDownloading = ota.phase === 'downloading' || ota.phase === 'extracting'
  const isChecking = ota.phase === 'checking'
  const isBaseUpgrade = !isReady && Boolean(ota.baseUpgradeShortTag)
  const isError = ota.phase === 'error'
  const pct = Math.max(0, Math.min(100, ota.progressPercent))
  const targetTag = ota.targetShortTag || ota.readyShortTag || ''

  const title = isReady
    ? t('ota.readyTitle', 'Update {{tag}} ready', { tag: ota.readyShortTag ?? '' })
    : ota.phase === 'extracting'
      ? t('ota.extractingTitle', 'Verifying {{tag}}…', { tag: targetTag })
      : isDownloading
        ? t('ota.downloadingTitle', 'Downloading update {{tag}}', { tag: targetTag })
        : isChecking
          ? t('ota.checkingTitle', 'Checking for updates…')
          : isBaseUpgrade
            ? t('ota.baseUpgradeTitle', 'New base installer {{tag}}', {
                tag: ota.baseUpgradeShortTag ?? ''
              })
            : isError
              ? t('ota.errorTitle', 'Update check failed')
              : t('ota.upToDateTitle', 'Up to date')

  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onClose}>
      <Pressable style={styles.backdrop} onPress={props.onClose}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <View style={styles.titleRow}>
            {isChecking || isDownloading ? (
              <ActivityIndicator size="small" color={colors.textMuted} />
            ) : isReady ? (
              <CheckCircle2 size={18} color={colors.agentDone} />
            ) : (
              <Download size={18} color={colors.textMuted} />
            )}
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
          </View>

          <Text style={styles.desc}>
            {isReady
              ? t('ota.readyDesc', 'No reinstall needed. Restart now to switch (about 1–2s).')
              : isBaseUpgrade
                ? t(
                    'ota.baseUpgradeDesc',
                    'A new native base build is available. Download and install it once.'
                  )
                : t('ota.currentVersion', 'Current version: {{tag}}', {
                    tag: ota.activeShortTag || shortTag
                  })}
          </Text>

          {ota.targetNotes && (isDownloading || isReady) ? (
            <View style={styles.box}>
              <Text style={styles.boxText}>{ota.targetNotes}</Text>
            </View>
          ) : null}

          {isDownloading ? (
            <View style={styles.progressWrap}>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${pct}%` }]} />
              </View>
              <View style={styles.progressMeta}>
                <Text style={styles.monoText}>{pct}%</Text>
                <Text style={styles.monoText}>
                  {t('ota.downloadProgressSize', '{{downloaded}} / {{total}} MB', {
                    downloaded: formatMb(ota.downloadedBytes),
                    total: formatMb(ota.totalBytes)
                  })}
                </Text>
              </View>
            </View>
          ) : null}

          {isError ? (
            <View style={styles.box}>
              <Text style={styles.boxText}>
                {t('ota.checkFailedBody', 'OTA check failed: {{error}}', {
                  error: ota.lastError ?? 'unknown'
                })}
              </Text>
            </View>
          ) : null}

          {!isReady && !isDownloading && !isChecking && !isBaseUpgrade && !isError ? (
            <View style={styles.box}>
              <Text style={styles.monoText}>{fullLabel}</Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            {isReady ? (
              <>
                <Pressable style={styles.ghostBtn} onPress={props.onClose}>
                  <Text style={styles.ghostText}>{t('ota.laterRestart', 'Later')}</Text>
                </Pressable>
                <Pressable style={styles.primaryBtn} onPress={props.onApply}>
                  <Text style={styles.primaryText}>{t('ota.restartNow', 'Restart to apply')}</Text>
                </Pressable>
              </>
            ) : isDownloading ? (
              <Pressable style={styles.outlineBtn} onPress={props.onClose}>
                <Text style={styles.outlineText}>
                  {t('ota.downloadInBackground', 'Continue in background')}
                </Text>
              </Pressable>
            ) : isBaseUpgrade ? (
              <>
                <Pressable style={styles.ghostBtn} onPress={props.onClose}>
                  <Text style={styles.ghostText}>{t('common.close', 'Close')}</Text>
                </Pressable>
                <Pressable style={styles.primaryBtn} onPress={props.onDownloadBase}>
                  <Text style={styles.primaryText}>
                    {t('ota.downloadInstaller', 'Download installer')}
                  </Text>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable style={styles.ghostBtn} onPress={props.onClose}>
                  <Text style={styles.ghostText}>{t('common.close', 'Close')}</Text>
                </Pressable>
                <Pressable disabled={isChecking} style={styles.outlineBtn} onPress={props.onCheck}>
                  <RefreshCw size={13} color={colors.textPrimary} />
                  <Text style={styles.outlineText}>{t('ota.recheck', 'Check again')}</Text>
                </Pressable>
              </>
            )}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    padding: 16,
    gap: 12
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  desc: { fontSize: 12, lineHeight: 18, color: colors.textMuted },
  box: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    paddingHorizontal: 10,
    paddingVertical: 8
  },
  boxText: { fontSize: 12, lineHeight: 17, color: colors.textMuted },
  progressWrap: { gap: 6 },
  track: {
    height: 8,
    width: '100%',
    borderRadius: radii.pill,
    backgroundColor: colors.translucentFill,
    overflow: 'hidden'
  },
  fill: { height: '100%', backgroundColor: colors.textPrimary },
  progressMeta: { flexDirection: 'row', justifyContent: 'space-between' },
  monoText: { fontSize: 11, fontFamily: typography.monoFamily, color: colors.textMuted },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingTop: 2 },
  ghostBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  ghostText: { fontSize: 12, fontWeight: '500', color: colors.textMuted },
  outlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  outlineText: { fontSize: 12, fontWeight: '500', color: colors.textPrimary },
  primaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: colors.textPrimary
  },
  primaryText: { fontSize: 12, fontWeight: '600', color: colors.bgBase }
}))
