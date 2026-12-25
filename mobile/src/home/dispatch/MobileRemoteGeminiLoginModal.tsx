import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Eye, EyeOff, RotateCw, X } from 'lucide-react-native'
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent
} from 'react-native'
import type { GeminiLoginSnapshotResult } from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

type Props = {
  visible: boolean
  hostLabel: string
  client: RpcClient | null
  onLoggedIn: () => void
  onClose: () => void
}

export function MobileRemoteGeminiLoginModal(props: Props) {
  const { visible, hostLabel, client, onLoggedIn, onClose } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const [snapshot, setSnapshot] = useState<GeminiLoginSnapshotResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [inputText, setInputText] = useState('')
  const [manualMask, setManualMask] = useState<boolean | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [tapDot, setTapDot] = useState<{ x: number; y: number } | null>(null)
  const viewSizeRef = useRef<{ width: number; height: number }>({ width: 1, height: 1 })
  const closedRef = useRef(false)
  const inFlightRef = useRef(false)

  const applySnapshot = useCallback(
    (next: GeminiLoginSnapshotResult) => {
      if (closedRef.current) {
        return
      }
      setSnapshot(next)
      if (next.loggedIn) {
        setSuccess(true)
        setInputText('')
        setTimeout(() => {
          if (!closedRef.current) {
            onLoggedIn()
          }
        }, 700)
      }
    },
    [onLoggedIn]
  )

  const fetchSnapshot = useCallback(
    async (openSignIn: boolean) => {
      if (!client || inFlightRef.current || closedRef.current) {
        return
      }
      inFlightRef.current = true
      setErrorText(null)
      try {
        const res = await client.sendRequest(
          'dispatch.geminiLoginSnapshot',
          { openSignIn },
          { timeoutMs: 45_000 }
        )
        if (res.ok && res.result) {
          applySnapshot(res.result as GeminiLoginSnapshotResult)
        } else if (!res.ok) {
          setErrorText(res.error?.message || 'Snapshot failed')
        }
      } catch (err) {
        if (!closedRef.current) {
          setErrorText(err instanceof Error ? err.message : 'Snapshot failed')
        }
      }
      inFlightRef.current = false
    },
    [applySnapshot, client]
  )

  useEffect(() => {
    if (!visible || !client) {
      return
    }
    closedRef.current = false
    setSuccess(false)
    setInputText('')
    setManualMask(null)
    setSnapshot(null)
    setErrorText(null)
    void fetchSnapshot(true)
    const timer = setInterval(() => {
      void fetchSnapshot(false)
    }, 2000)
    return () => {
      closedRef.current = true
      clearInterval(timer)
    }
  }, [client, fetchSnapshot, visible])

  const sendInteract = useCallback(
    async (payload: Record<string, unknown>) => {
      if (!client || busy || closedRef.current) {
        return
      }
      setBusy(true)
      setErrorText(null)
      try {
        const res = await client.sendRequest('dispatch.geminiLoginInteract', payload, {
          timeoutMs: 45_000
        })
        if (res.ok && res.result) {
          applySnapshot(res.result as GeminiLoginSnapshotResult)
        } else if (!res.ok) {
          setErrorText(res.error?.message || 'Action failed')
        }
      } catch (err) {
        if (!closedRef.current) {
          setErrorText(err instanceof Error ? err.message : 'Action failed')
        }
      }
      setBusy(false)
      setTapDot(null)
    },
    [applySnapshot, busy, client]
  )

  const handleLayout = (e: LayoutChangeEvent) => {
    viewSizeRef.current = {
      width: Math.max(1, e.nativeEvent.layout.width),
      height: Math.max(1, e.nativeEvent.layout.height)
    }
  }

  const handleTap = (e: GestureResponderEvent) => {
    const { locationX, locationY } = e.nativeEvent
    const { width, height } = viewSizeRef.current
    const xRatio = Math.min(1, Math.max(0, locationX / width))
    const yRatio = Math.min(1, Math.max(0, locationY / height))
    setTapDot({ x: locationX, y: locationY })
    void sendInteract({ action: 'tap', xRatio, yRatio })
  }

  const handleSubmitText = () => {
    const value = inputText
    if (!value) {
      return
    }
    // Clear password/input immediately from local component state.
    setInputText('')
    void sendInteract({ action: 'text', text: value, submit: true })
  }

  const isPassword = manualMask ?? snapshot?.focusedIsPassword ?? false

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>
            {t('dispatch.remoteLoginTitle', 'Sign in to {{host}} Gemini', { host: hostLabel })}
          </Text>
          <View style={styles.headerActions}>
            <Pressable style={styles.iconBtn} onPress={() => void sendInteract({ action: 'back' })}>
              <ArrowLeft size={16} color={colors.textPrimary} />
            </Pressable>
            <Pressable style={styles.iconBtn} onPress={() => void fetchSnapshot(false)}>
              <RotateCw size={15} color={colors.textPrimary} />
            </Pressable>
            <Pressable style={styles.iconBtn} onPress={onClose}>
              <X size={18} color={colors.textPrimary} />
            </Pressable>
          </View>
        </View>

        {success ? (
          <View style={styles.center}>
            <Text style={styles.successText}>
              {t('dispatch.remoteLoginSuccess', 'Remote Windows signed in successfully!')}
            </Text>
          </View>
        ) : (
          <View style={styles.stageWrap}>
            <Text style={styles.hint}>
              {t(
                'dispatch.remoteLoginTapHint',
                'Tap the screen above to click directly on {{host}}. 2FA notification prompts auto-detect when you return.',
                { host: hostLabel }
              )}
            </Text>
            <Pressable style={styles.screenFrame} onLayout={handleLayout} onPress={handleTap}>
              {snapshot?.imageDataUrl ? (
                <Image
                  source={{ uri: snapshot.imageDataUrl }}
                  style={styles.screenImage}
                  resizeMode="stretch"
                />
              ) : (
                <View style={styles.center}>
                  <ActivityIndicator color={colors.textMuted} />
                  <Text style={styles.loadingText}>
                    {t('dispatch.remoteLoginLoading', 'Loading sign-in screen from {{host}}…', {
                      host: hostLabel
                    })}
                  </Text>
                </View>
              )}
              {tapDot ? (
                <View style={[styles.tapDot, { left: tapDot.x - 10, top: tapDot.y - 10 }]} />
              ) : null}
              {busy ? (
                <View style={styles.busyOverlay}>
                  <ActivityIndicator color={colors.bgBase} />
                </View>
              ) : null}
            </Pressable>
            {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
          </View>
        )}

        <View style={styles.composer}>
          <Pressable style={styles.iconBtn} onPress={() => setManualMask(!isPassword)}>
            {isPassword ? (
              <EyeOff size={16} color={colors.textMuted} />
            ) : (
              <Eye size={16} color={colors.textMuted} />
            )}
          </Pressable>
          <TextInput
            style={styles.input}
            value={inputText}
            onChangeText={setInputText}
            secureTextEntry={isPassword}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={
              isPassword
                ? t(
                    'dispatch.remoteLoginPasswordPlaceholder',
                    'Enter password (sent directly to Win)'
                  )
                : t('dispatch.remoteLoginEmailPlaceholder', 'Enter Google email or phone')
            }
            placeholderTextColor={colors.textMuted}
            onSubmitEditing={handleSubmitText}
            returnKeyType="go"
          />
          <Pressable
            style={[styles.submitBtn, (!inputText || busy) && styles.disabled]}
            disabled={!inputText || busy}
            onPress={handleSubmitText}
          >
            <Text style={styles.submitText}>
              {t('dispatch.remoteLoginFillNext', 'Fill & next')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  root: { flex: 1, backgroundColor: colors.bgBase },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  title: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stageWrap: { flex: 1, padding: 12, alignItems: 'center', gap: 8 },
  hint: { fontSize: 11, color: colors.textMuted, textAlign: 'center', lineHeight: 16 },
  screenFrame: {
    flex: 1,
    aspectRatio: 420 / 700,
    maxWidth: '100%',
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  screenImage: { width: '100%', height: '100%' },
  tapDot: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.accentBlue,
    backgroundColor: colors.translucentFill
  },
  busyOverlay: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 20 },
  loadingText: { fontSize: 12, color: colors.textMuted, textAlign: 'center' },
  successText: { fontSize: 16, fontWeight: '600', color: colors.statusGreen, textAlign: 'center' },
  errorText: { fontSize: 12, color: colors.statusRed, textAlign: 'center' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  input: {
    flex: 1,
    height: 38,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    color: colors.textPrimary,
    fontSize: 13
  },
  submitBtn: {
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.textPrimary
  },
  submitText: { fontSize: 12, fontWeight: '600', color: colors.bgBase },
  disabled: { opacity: 0.45 }
}))
