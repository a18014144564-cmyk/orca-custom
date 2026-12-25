import * as Clipboard from 'expo-clipboard'
import { ArrowLeft, BookmarkPlus, ExternalLink, RotateCw, Server } from 'lucide-react-native'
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
  buildRescanGeminiNotebooksScript,
  isAllowedGoogleUrl,
  isGeminiOriginUrl,
  parseDispatchBridgePayload,
  parseDispatchFillResult,
  parseDispatchNotebookSyncPayload
} from '../../../../src/shared/dispatch/dispatch-gemini-scripts'
import {
  applyScannedMobileDispatchNotebooks,
  getMobileDispatchState
} from './mobile-dispatch-store'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

export type MobileDispatchGeminiHandle = {
  fillInput: (text: string) => Promise<{ ok: boolean; usedClipboard: boolean }>
  rescanNotebooks: () => void
  activateNotebook: (name: string) => void
  getCurrent: () => { url: string; title: string }
}

type Props = {
  targetUrl: string
  notebookLabel: string | null
  visible: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (url: string, title: string) => void
  onBookmarkCurrent: (url: string, title: string) => void
  onSwitchToRemote?: () => void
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
    {
      targetUrl,
      notebookLabel,
      visible,
      onActionFromGemini,
      onConversationUrlChange,
      onBookmarkCurrent,
      onSwitchToRemote
    },
    ref
  ) {
    const t = useMobileTranslation()
    const colors = useMobileColors()
    const styles = useThemedStyles(stylesSheet)
    const webviewRef = useRef<WebView | null>(null)
    const tokenRef = useRef('')
    if (!tokenRef.current) {
      tokenRef.current = createNonSecureContextUuid()
    }
    const currentUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const currentTitleRef = useRef('Google Gemini')
    const pendingFillsRef = useRef(new Map<string, (ok: boolean) => void>())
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

    const injectScript = useCallback(() => {
      if (!isGeminiOriginUrl(currentUrlRef.current)) {
        return
      }
      webviewRef.current?.injectJavaScript(
        `${buildDispatchInjectScript(tokenRef.current, 'rn-webview')}; true;`
      )
      if (getMobileDispatchState().notebooks.length === 0) {
        setTimeout(() => {
          webviewRef.current?.injectJavaScript(`${buildRescanGeminiNotebooksScript(true)}; true;`)
        }, 1500)
      }
    }, [])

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
        rescanNotebooks: () => {
          webviewRef.current?.injectJavaScript(`${buildRescanGeminiNotebooksScript(true)}; true;`)
        },
        activateNotebook: (name: string) => {
          webviewRef.current?.injectJavaScript(`${buildActivateGeminiNotebookScript(name)}; true;`)
        },
        getCurrent: () => ({ url: currentUrlRef.current, title: currentTitleRef.current })
      }),
      []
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

    let shortUrl = 'gemini.google.com'
    try {
      const parsed = new URL(displayUrl)
      shortUrl = `${parsed.hostname}${parsed.pathname}`
    } catch {
      shortUrl = displayUrl
    }

    return (
      <View style={[styles.container, !visible && styles.hidden]}>
        <View style={styles.toolbar}>
          <Pressable style={styles.iconBtn} onPress={() => webviewRef.current?.goBack()}>
            <ArrowLeft size={16} color={colors.textMuted} />
          </Pressable>
          <Pressable style={styles.iconBtn} onPress={() => webviewRef.current?.reload()}>
            <RotateCw size={15} color={colors.textMuted} />
          </Pressable>
          <View style={styles.urlBox}>
            {notebookLabel ? (
              <Text style={styles.nbBadge} numberOfLines={1}>
                {notebookLabel}
              </Text>
            ) : null}
            <Text style={styles.urlText} numberOfLines={1}>
              {shortUrl}
            </Text>
          </View>
          <Pressable
            style={styles.iconBtn}
            onPress={() => onBookmarkCurrent(currentUrlRef.current, currentTitleRef.current)}
          >
            <BookmarkPlus size={16} color={colors.textPrimary} />
          </Pressable>
          {onSwitchToRemote ? (
            <Pressable style={styles.iconBtn} onPress={onSwitchToRemote}>
              <Server size={15} color={colors.textMuted} />
            </Pressable>
          ) : null}
          <Pressable
            style={styles.iconBtn}
            onPress={() => void Linking.openURL(currentUrlRef.current).catch(() => undefined)}
          >
            <ExternalLink size={15} color={colors.textMuted} />
          </Pressable>
        </View>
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
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center'
  },
  urlBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  nbBadge: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.textPrimary,
    backgroundColor: colors.translucentFill,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
    maxWidth: 96
  },
  urlText: { flex: 1, fontSize: 11, color: colors.textMuted },
  webview: { flex: 1, backgroundColor: colors.bgBase }
}))
