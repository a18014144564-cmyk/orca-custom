import * as Clipboard from 'expo-clipboard'
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { Pressable, Text, View, Linking, Platform } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import { ConfirmModal } from '../../components/sheets/ConfirmModal'
import {
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  buildActivateGeminiNotebookScript,
  buildDispatchInjectScript,
  buildFillGeminiInputScript,
  buildRescanGeminiNotebooksBridgeScript,
  buildScrollGeminiToBottomScript,
  isAllowedGoogleUrl,
  isGeminiOriginUrl
} from '../../../../src/shared/dispatch/dispatch-gemini-scripts'
import { handleMobileGeminiBridgeMessage } from './mobile-dispatch-gemini-bridge'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { buildMarkGeminiSentScript } from '../../../../src/shared/dispatch/dispatch-sent-marks'
import {
  isSameGeminiUrl,
  shouldActivateNotebookOnTaskSwitch
} from '../../../../src/shared/dispatch/dispatch-session-binding'
import { useThemedStyles } from '../../theme/themed-styles'
import { mobileDispatchGeminiStyles as stylesSheet } from './mobile-dispatch-gemini-styles'
import { getMobileDispatchState } from './mobile-dispatch-store'
import { parseSafeExternalUrl } from './mobile-dispatch-picker-options'

export type MobileDispatchGeminiHandle = {
  fillInput: (text: string) => Promise<{ ok: boolean; usedClipboard: boolean }>
  markSent?: (text: string) => void
  rescanNotebooks: () => Promise<{ count: number }>
  activateNotebook: (name: string) => void
  navigate?: (url: string) => void
  goBack: () => void
  reload: () => void
  openLoginModal: () => void
  getCurrent: () => { url: string; title: string }
}

import { useMobileTranslation } from '../../i18n/use-mobile-translation'
type Props = {
  taskId: string | null
  targetUrl: string
  notebookName?: string | null
  hasDuplicateUrl?: boolean
  visible: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (taskId: string, url: string, title: string) => void
  onLiveUrlChange?: (url: string) => void
}

const EXTERNAL_PROMPT_COOLDOWN_MS = 3000

export const MobileDispatchGeminiPane = React.forwardRef<MobileDispatchGeminiHandle, Props>(
  function MobileDispatchGeminiPane(
    {
      taskId,
      targetUrl,
      notebookName = null,
      hasDuplicateUrl = false,
      visible,
      onActionFromGemini,
      onConversationUrlChange,
      onLiveUrlChange
    },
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
    const ownerTaskIdRef = useRef<string | null>(taskId)
    const prevTaskIdRef = useRef<string | null>(taskId)
    const staleUrlRef = useRef<string | null>(null)
    const switchingUntilRef = useRef(0)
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
    const wasVisibleRef = useRef(visible)
    const lastScrolledUrlRef = useRef('')
    const scrollToBottom = useCallback((waitForContent: boolean) => {
      if (webviewRef.current && isGeminiOriginUrl(currentUrlRef.current)) {
        webviewRef.current.injectJavaScript(
          `${buildScrollGeminiToBottomScript({ waitForContent })}; true;`
        )
      }
    }, [])
    useEffect(() => {
      if (visible && !wasVisibleRef.current) {
        scrollToBottom(false)
      }
      wasVisibleRef.current = visible
    }, [scrollToBottom, visible])

    const activateNotebookImpl = useCallback((name: string) => {
      if (!isGeminiOriginUrl(currentUrlRef.current)) {
        pendingActivateRef.current = name
        currentUrlRef.current = DEFAULT_GEMINI_URL
        setDisplayUrl(DEFAULT_GEMINI_URL)
        setSourceUrl(DEFAULT_GEMINI_URL)
        return
      }
      if (!webviewRef.current) {
        pendingActivateRef.current = name
        return
      }
      webviewRef.current.injectJavaScript(`${buildActivateGeminiNotebookScript(name)}; true;`)
    }, [])

    useEffect(() => {
      const next = targetUrl || DEFAULT_GEMINI_URL
      const taskChanged = prevTaskIdRef.current !== taskId
      prevTaskIdRef.current = taskId
      if (taskChanged) {
        staleUrlRef.current = currentUrlRef.current
        ownerTaskIdRef.current = taskId
        switchingUntilRef.current = Date.now() + 2500
        if (!taskId) {
          return
        }
        if (
          shouldActivateNotebookOnTaskSwitch(next, notebookName, hasDuplicateUrl) &&
          notebookName
        ) {
          activateNotebookImpl(notebookName)
          return
        }
        pendingActivateRef.current = notebookName ?? null
        if (next !== currentUrlRef.current) {
          currentUrlRef.current = next
          setDisplayUrl(next)
          setSourceUrl(next)
        } else {
          staleUrlRef.current = null
          switchingUntilRef.current = 0
        }
        return
      }
      ownerTaskIdRef.current = taskId
      if (
        !hasDuplicateUrl &&
        next !== currentUrlRef.current &&
        !isGeminiSpecificUrl(currentUrlRef.current) &&
        isGeminiSpecificUrl(next)
      ) {
        currentUrlRef.current = next
        setDisplayUrl(next)
        setSourceUrl(next)
      }
    }, [activateNotebookImpl, hasDuplicateUrl, notebookName, targetUrl, taskId])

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
      lastScrolledUrlRef.current = currentUrlRef.current
      scrollToBottom(true)
      const pendingName = pendingActivateRef.current
      if (pendingName) {
        pendingActivateRef.current = null
        setTimeout(
          () =>
            webviewRef.current?.injectJavaScript(
              `${buildActivateGeminiNotebookScript(pendingName)}; true;`
            ),
          350
        )
      }
      if (getMobileDispatchState().notebooks.length === 0) {
        setTimeout(() => void rescanNotebooks(), 1500)
      }
    }, [rescanNotebooks, scrollToBottom])

    useImperativeHandle(
      ref,
      () => ({
        fillInput: async (text: string) => {
          if (webviewRef.current && isGeminiOriginUrl(currentUrlRef.current)) {
            const replyId = createNonSecureContextUuid()
            const ok = await new Promise<boolean>((resolve) => {
              const timer = setTimeout(
                () => (pendingFillsRef.current.delete(replyId), resolve(false)),
                800
              )
              pendingFillsRef.current.set(
                replyId,
                (success) => (clearTimeout(timer), resolve(success))
              )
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
        markSent: (text: string) => {
          if (webviewRef.current && isGeminiOriginUrl(currentUrlRef.current)) {
            webviewRef.current.injectJavaScript(`${buildMarkGeminiSentScript(text)}; true;`)
          }
        },
        rescanNotebooks,
        activateNotebook: activateNotebookImpl,
        navigate: (url: string) => {
          const next = url || DEFAULT_GEMINI_URL
          if (isSameGeminiUrl(currentUrlRef.current, next)) {
            return
          }
          currentUrlRef.current = next
          setDisplayUrl(next)
          setSourceUrl(next)
          onLiveUrlChange?.(next)
        },
        goBack: () => webviewRef.current?.goBack(),
        reload: () => webviewRef.current?.reload(),
        openLoginModal: () => undefined,
        getCurrent: () => ({ url: currentUrlRef.current, title: currentTitleRef.current })
      }),
      [activateNotebookImpl, rescanNotebooks]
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
      (event: WebViewMessageEvent) =>
        handleMobileGeminiBridgeMessage({
          data: event.nativeEvent.data,
          token: tokenRef.current,
          curUrl: currentUrlRef.current,
          pendingScans: pendingScansRef.current,
          pendingFills: pendingFillsRef.current,
          onActionFromGemini
        }),
      [onActionFromGemini]
    )

    const offGeminiOrigin = !isGeminiOriginUrl(displayUrl)
    const webViewSource = useMemo(() => ({ uri: sourceUrl }), [sourceUrl])
    const initialInjectedScript = useMemo(
      () => buildDispatchInjectScript(tokenRef.current, 'rn-webview'),
      []
    )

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
          source={webViewSource}
          style={styles.webview}
          sharedCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          injectedJavaScript={initialInjectedScript}
          onContentProcessDidTerminate={() => webviewRef.current?.reload()}
          onShouldStartLoadWithRequest={handleShouldStartLoad}
          onMessage={handleMessage}
          onLoadEnd={injectScript}
          onNavigationStateChange={(nav) => {
            if (!nav.url || !isAllowedGoogleUrl(nav.url)) {
              return
            }
            currentUrlRef.current = nav.url
            setDisplayUrl(nav.url)
            onLiveUrlChange?.(nav.url)
            if (
              isGeminiOriginUrl(nav.url) &&
              !isSameGeminiUrl(lastScrolledUrlRef.current, nav.url)
            ) {
              lastScrolledUrlRef.current = nav.url
              scrollToBottom(true)
            }
            if (nav.title) {
              currentTitleRef.current = nav.title
            }
            const owner = ownerTaskIdRef.current
            const isStale =
              staleUrlRef.current !== null &&
              nav.url === staleUrlRef.current &&
              switchingUntilRef.current > Date.now()
            if (!isStale && owner) {
              staleUrlRef.current = null
              switchingUntilRef.current = 0
              onConversationUrlChange(owner, nav.url, nav.title || currentTitleRef.current)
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
