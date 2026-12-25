import * as Clipboard from 'expo-clipboard'
import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import { ConfirmModal } from '../../components/sheets/ConfirmModal'
import { DEFAULT_GEMINI_URL } from '../../../../src/shared/dispatch/dispatch-model'
import {
  buildActivateGeminiNotebookScript,
  buildDispatchInjectScript,
  buildFillGeminiInputScript,
  buildRescanGeminiNotebooksBridgeScript,
  isAllowedGoogleUrl,
  isGeminiOriginUrl,
  parseDispatchBridgePayload,
  parseDispatchFillResult,
  parseDispatchNotebookSyncPayload,
  parseDispatchRescanResult
} from '../../../../src/shared/dispatch/dispatch-gemini-scripts'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import {
  applyScannedMobileDispatchNotebooks,
  getMobileDispatchState
} from './mobile-dispatch-store'

export type MobileDispatchGeminiHandle = {
  fillInput: (text: string) => Promise<{ ok: boolean; usedClipboard: boolean }>
  rescanNotebooks: () => Promise<{ count: number }>
  activateNotebook: (name: string) => void
  goBack: () => void
  reload: () => void
  openLoginModal: () => void
  getCurrent: () => { url: string; title: string }
}

type Props = {
  targetUrl: string
  visible: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (url: string, title: string) => void
}

const EXTERNAL_PROMPT_COOLDOWN_MS = 3000
const MAX_DISPLAY_HOSTNAME_LENGTH = 64

function parseSafeExternalUrl(rawUrl: string): { url: string; hostname: string } | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    const hostname =
      parsed.hostname.length > MAX_DISPLAY_HOSTNAME_LENGTH
        ? `${parsed.hostname.slice(0, MAX_DISPLAY_HOSTNAME_LENGTH)}…`
        : parsed.hostname
    return { url: parsed.toString(), hostname }
  } catch {
    return null
  }
}

export const MobileDispatchGeminiPane = React.forwardRef<MobileDispatchGeminiHandle, Props>(
  function MobileDispatchGeminiPane(
    { targetUrl, visible, onActionFromGemini, onConversationUrlChange },
    ref
  ) {
    const t = useMobileTranslation()
    const styles = useThemedStyles(stylesSheet)
    const webviewRef = useRef<WebView | null>(null)
    const tokenRef = useRef('')
    if (!tokenRef.current) {
      tokenRef.current = createNonSecureContextUuid()
    }
    const currentUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const currentTitleRef = useRef('Google Gemini')
    const pendingFillsRef = useRef(new Map<string, (ok: boolean) => void>())
    const pendingScansRef = useRef(new Map<string, (count: number) => void>())
    const pendingActivateRef = useRef<string | null>(null)
    const pendingExternalRef = useRef(false)
    const lastPromptedAtRef = useRef(new Map<string, number>())
    const [pendingExternal, setPendingExternal] = useState<{
      url: string
      hostname: string
    } | null>(null)
    const [sourceUrl, setSourceUrl] = useState(targetUrl || DEFAULT_GEMINI_URL)
    const [displayUrl, setDisplayUrl] = useState(targetUrl || DEFAULT_GEMINI_URL)

    useEffect(() => {
      const next = targetUrl || DEFAULT_GEMINI_URL
      if (next !== currentUrlRef.current) {
        currentUrlRef.current = next
        setDisplayUrl(next)
        setSourceUrl(next)
      }
    }, [targetUrl])

    const rescanNotebooks = useCallback(async (): Promise<{ count: number }> => {
      if (!webviewRef.current || !isGeminiOriginUrl(currentUrlRef.current)) {
        return { count: 0 }
      }
      const replyId = createNonSecureContextUuid()
      const count = await new Promise<number>((resolve) => {
        const timer = setTimeout(() => {
          pendingScansRef.current.delete(replyId)
          resolve(0)
        }, 4500)
        pendingScansRef.current.set(replyId, (found) => {
          clearTimeout(timer)
          resolve(found)
        })
        webviewRef.current?.injectJavaScript(
          `${buildRescanGeminiNotebooksBridgeScript(tokenRef.current, replyId, true)}; true;`
        )
      })
      return { count }
    }, [])

    const injectScript = useCallback(() => {
      if (!isGeminiOriginUrl(currentUrlRef.current)) {
        return
      }
      webviewRef.current?.injectJavaScript(
        `${buildDispatchInjectScript(tokenRef.current, 'rn-webview')}; true;`
      )
      if (pendingActivateRef.current) {
        const name = pendingActivateRef.current
        pendingActivateRef.current = null
        setTimeout(() => {
          webviewRef.current?.injectJavaScript(`${buildActivateGeminiNotebookScript(name)}; true;`)
        }, 350)
      }
      if (getMobileDispatchState().notebooks.length === 0) {
        setTimeout(() => {
          void rescanNotebooks()
        }, 1500)
      }
    }, [rescanNotebooks])

    useImperativeHandle(
      ref,
      () => ({
        fillInput: async (text: string) => {
          if (webviewRef.current && isGeminiOriginUrl(currentUrlRef.current)) {
            const replyId = createNonSecureContextUuid()
            const ok = await new Promise<boolean>((resolve) => {
              const timer = setTimeout(() => {
                pendingFillsRef.current.delete(replyId)
                resolve(false)
              }, 800)
              pendingFillsRef.current.set(replyId, (success) => {
                clearTimeout(timer)
                resolve(success)
              })
              webviewRef.current?.injectJavaScript(
                `${buildFillGeminiInputScript(text, { token: tokenRef.current, replyId })}; true;`
              )
            })
            if (ok) {
              return { ok: true, usedClipboard: false }
            }
          }
          try {
            await Clipboard.setStringAsync(text)
            return { ok: false, usedClipboard: true }
          } catch {
            return { ok: false, usedClipboard: false }
          }
        },
        rescanNotebooks,
        activateNotebook: (name: string) => {
          if (!isGeminiOriginUrl(currentUrlRef.current)) {
            pendingActivateRef.current = name
            currentUrlRef.current = DEFAULT_GEMINI_URL
            setDisplayUrl(DEFAULT_GEMINI_URL)
            setSourceUrl(DEFAULT_GEMINI_URL)
            return
          }
          webviewRef.current?.injectJavaScript(`${buildActivateGeminiNotebookScript(name)}; true;`)
        },
        goBack: () => webviewRef.current?.goBack(),
        reload: () => webviewRef.current?.reload(),
        openLoginModal: () => undefined,
        getCurrent: () => ({ url: currentUrlRef.current, title: currentTitleRef.current })
      }),
      [rescanNotebooks]
    )

    const handleShouldStartLoad = useCallback((req: ShouldStartLoadRequest): boolean => {
      if (req.isTopFrame === false) {
        return true
      }
      if (!req.url || req.url === 'about:blank' || isAllowedGoogleUrl(req.url)) {
        return true
      }
      const safe = parseSafeExternalUrl(req.url)
      if (!safe) {
        return false
      }
      if (Platform.OS === 'android') {
        const now = Date.now()
        const lastAt = lastPromptedAtRef.current.get(safe.url) ?? 0
        if (pendingExternalRef.current || now - lastAt < EXTERNAL_PROMPT_COOLDOWN_MS) {
          return false
        }
        lastPromptedAtRef.current.set(safe.url, now)
        pendingExternalRef.current = true
        setPendingExternal(safe)
        return false
      }
      if (req.navigationType === 'click') {
        void Linking.openURL(safe.url).catch(() => undefined)
      }
      return false
    }, [])

    const closeExternalConfirm = useCallback(() => {
      pendingExternalRef.current = false
      setPendingExternal(null)
    }, [])

    const handleMessage = useCallback(
      (event: WebViewMessageEvent) => {
        const scanRes = parseDispatchRescanResult(
          event.nativeEvent.data,
          tokenRef.current,
          currentUrlRef.current
        )
        if (scanRes) {
          if (scanRes.notebooks.length > 0 || scanRes.activeNotebook) {
            applyScannedMobileDispatchNotebooks(scanRes.notebooks, scanRes.activeNotebook)
          }
          const resolve = pendingScansRef.current.get(scanRes.replyId)
          if (resolve) {
            pendingScansRef.current.delete(scanRes.replyId)
            resolve(scanRes.notebooks.length)
          }
          return
        }
        const fillResult = parseDispatchFillResult(
          event.nativeEvent.data,
          tokenRef.current,
          currentUrlRef.current
        )
        if (fillResult) {
          const resolve = pendingFillsRef.current.get(fillResult.replyId)
          if (resolve) {
            pendingFillsRef.current.delete(fillResult.replyId)
            resolve(fillResult.ok)
          }
          return
        }
        const nbSync = parseDispatchNotebookSyncPayload(
          event.nativeEvent.data,
          tokenRef.current,
          currentUrlRef.current
        )
        if (nbSync) {
          applyScannedMobileDispatchNotebooks(nbSync.notebooks, nbSync.activeNotebook)
          return
        }
        const parsed = parseDispatchBridgePayload(
          event.nativeEvent.data,
          tokenRef.current,
          currentUrlRef.current
        )
        if (parsed) {
          onActionFromGemini(parsed.action, parsed.text)
        }
      },
      [onActionFromGemini]
    )

    const offGeminiOrigin = !isGeminiOriginUrl(displayUrl)

    return (
      <View style={[styles.container, !visible && styles.hidden]}>
        {offGeminiOrigin ? (
          <View style={styles.offOriginBar}>
            <Text style={styles.offOriginText} numberOfLines={1}>
              {t('dispatch.offGeminiOrigin', 'Not on Gemini chat page')}
            </Text>
            <Pressable
              style={styles.offOriginBtn}
              onPress={() => {
                currentUrlRef.current = DEFAULT_GEMINI_URL
                setDisplayUrl(DEFAULT_GEMINI_URL)
                setSourceUrl(DEFAULT_GEMINI_URL)
              }}
            >
              <Text style={styles.offOriginBtnText}>
                {t('dispatch.backToGemini', 'Back to Gemini')}
              </Text>
            </Pressable>
          </View>
        ) : null}
        <WebView
          ref={webviewRef}
          source={{ uri: sourceUrl }}
          style={styles.webview}
          sharedCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          injectedJavaScript={buildDispatchInjectScript(tokenRef.current, 'rn-webview')}
          onShouldStartLoadWithRequest={handleShouldStartLoad}
          onMessage={handleMessage}
          onLoadEnd={injectScript}
          onNavigationStateChange={(nav) => {
            if (nav.url && isAllowedGoogleUrl(nav.url)) {
              currentUrlRef.current = nav.url
              setDisplayUrl(nav.url)
              if (nav.title) {
                currentTitleRef.current = nav.title
              }
              onConversationUrlChange(nav.url, nav.title || currentTitleRef.current)
            }
          }}
        />
        <ConfirmModal
          visible={pendingExternal !== null}
          title={t('dispatch.openExternalTitle', 'Open in browser?')}
          message={pendingExternal?.hostname}
          cancelLabel={t('common.cancel', 'Cancel')}
          confirmLabel={t('dispatch.openExternalConfirm', 'Open')}
          onCancel={closeExternalConfirm}
          onConfirm={() => {
            const target = pendingExternal?.url
            closeExternalConfirm()
            if (target) {
              void Linking.openURL(target).catch(() => undefined)
            }
          }}
        />
      </View>
    )
  }
)

const stylesSheet = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.bgBase },
  hidden: { display: 'none' },
  offOriginBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  offOriginText: { flex: 1, fontSize: 12, color: colors.textMuted },
  offOriginBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  offOriginBtnText: { fontSize: 12, fontWeight: '500', color: colors.textPrimary },
  webview: { flex: 1, backgroundColor: colors.bgBase }
}))
