import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useBrowserPageWebviewPartition } from '@/components/browser-pane/host-guest/lifecycle/use-browser-page-webview-partition'
import { ORCA_BROWSER_PAGE_GUEST_WEB_PREFERENCES_ATTRIBUTE } from '../../../../shared/browser/guest-lifecycle/browser-guest-web-preferences'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { DEFAULT_GEMINI_URL, getDispatchState, isGeminiSpecificUrl } from './dispatch-model'
import {
  fillDispatchWebviewInput,
  getDispatchWebviewLiveUrl,
  injectDispatchWebviewButtons,
  navigateDispatchWebview,
  rescanDispatchWebviewNotebooks,
  scrollDispatchWebviewToBottom,
  useDispatchGeminiSwitch
} from './use-dispatch-gemini-switch'
import { buildMarkGeminiSentScript } from '../../../../shared/dispatch/dispatch-sent-marks'
import {
  buildActivateGeminiNotebookScript,
  decideDisallowedDispatchNavigation,
  DISPATCH_CONSOLE_PREFIX,
  handleDispatchWebviewConsoleMessage,
  isAllowedGoogleUrl,
  isGeminiOriginUrl,
  type DispatchGeminiImageAttachment
} from './dispatch-gemini-scripts'

export type DispatchGeminiPaneHandle = {
  fillInput: (
    text: string,
    options?: {
      taskId?: string
      skipClipboardFallback?: boolean
      images?: readonly DispatchGeminiImageAttachment[]
    }
  ) => Promise<{ ok: boolean; usedClipboard: boolean; attachedImages?: number }>
  markSent?: (text: string, taskId?: string) => void
  navigate: (url: string, options?: { force?: boolean; taskId?: string }) => boolean | void
  goBack: () => void
  reload: () => void
  rescanNotebooks: () => Promise<{ count: number }>
  activateNotebook: (name: string) => void
  openLoginModal: () => void
  getCurrent: (taskId?: string) => { url: string; title: string }
}

type Props = {
  browserPageId?: string
  visible?: boolean
  taskId: string | null
  targetUrl: string
  notebookName?: string | null
  hasDuplicateUrl?: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (taskId: string, url: string, title: string) => void
  onUrlStateChange?: (url: string) => void
  onFocus?: () => void
}

const DEFAULT_DISPATCH_BROWSER_PAGE_ID = 'dispatch-gemini-pane'

export const DispatchGeminiPane = React.forwardRef<DispatchGeminiPaneHandle, Props>(
  function DispatchGeminiPane(
    {
      browserPageId = DEFAULT_DISPATCH_BROWSER_PAGE_ID,
      visible = true,
      taskId,
      targetUrl,
      notebookName = null,
      hasDuplicateUrl = false,
      onActionFromGemini,
      onConversationUrlChange,
      onUrlStateChange,
      onFocus
    },
    ref
  ): React.JSX.Element {
    const t = useTranslate()
    const partition = useBrowserPageWebviewPartition({
      sessionProfileId: 'default',
      sessionPartition: null
    })
    const containerRef = useRef<HTMLDivElement | null>(null)
    const webviewRef = useRef<Electron.WebviewTag | null>(null)
    const tokenRef = useRef('')
    const currentUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const lastAllowedUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const currentTitleRef = useRef('Google Gemini')
    const [displayUrl, setDisplayUrl] = useState(targetUrl || DEFAULT_GEMINI_URL)
    const {
      ownerTaskIdRef,
      staleUrlRef,
      switchingUntilRef,
      pendingNotebookOnLoadRef,
      activateNotebookImpl
    } = useDispatchGeminiSwitch({
      visible,
      taskId,
      targetUrl,
      notebookName,
      hasDuplicateUrl,
      webviewRef,
      currentUrlRef,
      setDisplayUrl,
      onUrlStateChange
    })
    const [loading, setLoading] = useState(true)
    const [attachError, setAttachError] = useState<string | null>(null)
    const visibleRef = useRef(visible)
    visibleRef.current = visible
    const callbacksRef = useRef({
      onActionFromGemini,
      onConversationUrlChange,
      onUrlStateChange,
      onFocus
    })
    callbacksRef.current = {
      onActionFromGemini,
      onConversationUrlChange,
      onUrlStateChange,
      onFocus
    }

    useEffect(() => {
      void callRuntimeRpc(
        { kind: 'local' },
        'dispatch.geminiSetPartition',
        { partition },
        { background: true }
      ).catch(() => undefined)
    }, [partition])

    const injectButtons = useCallback(
      () => injectDispatchWebviewButtons(webviewRef.current, tokenRef.current),
      []
    )

    const rescanNotebooks = useCallback(
      () => rescanDispatchWebviewNotebooks(webviewRef.current),
      []
    )

    useEffect(() => {
      const container = containerRef.current
      if (!container) {
        return
      }
      let disposed = false
      const initialUrl = currentUrlRef.current || DEFAULT_GEMINI_URL
      if (isAllowedGoogleUrl(initialUrl)) {
        lastAllowedUrlRef.current = initialUrl
      }
      tokenRef.current = createNonSecureContextUuid()

      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron's <webview> element implements Electron.WebviewTag at runtime.
      const webview = document.createElement('webview') as Electron.WebviewTag
      webview.setAttribute('partition', partition)
      webview.setAttribute('allowpopups', '')
      webview.setAttribute('webpreferences', ORCA_BROWSER_PAGE_GUEST_WEB_PREFERENCES_ATTRIBUTE)
      webview.className = 'h-full w-full flex-1 border-0'
      webviewRef.current = webview

      const syncUrl = (nextUrl: string, shouldInject: boolean) => {
        lastAllowedUrlRef.current = nextUrl
        currentUrlRef.current = nextUrl
        setDisplayUrl(nextUrl)
        callbacksRef.current.onUrlStateChange?.(nextUrl)
        const owner = ownerTaskIdRef.current
        const isStale =
          staleUrlRef.current !== null &&
          nextUrl === staleUrlRef.current &&
          switchingUntilRef.current > Date.now()
        if (!isStale) {
          staleUrlRef.current = null
          switchingUntilRef.current = 0
          if (owner) {
            callbacksRef.current.onConversationUrlChange(owner, nextUrl, currentTitleRef.current)
          }
        }
        if (shouldInject) {
          injectButtons()
        }
        scrollDispatchWebviewToBottom(webview, true)
      }

      const onDomReady = () => {
        setLoading(false)
        injectButtons()
        scrollDispatchWebviewToBottom(webview, true)
        const pendingNb = pendingNotebookOnLoadRef.current
        if (pendingNb && !isGeminiSpecificUrl(currentUrlRef.current)) {
          pendingNotebookOnLoadRef.current = null
          setTimeout(
            () =>
              !disposed &&
              void webview
                .executeJavaScript(buildActivateGeminiNotebookScript(pendingNb))
                .catch(() => undefined),
            350
          )
        }
        if (getDispatchState().notebooks.length === 0) {
          setTimeout(() => !disposed && void rescanNotebooks(), 1500)
        }
      }
      const navGuard = { lastBlockedAt: 0, lastExternalUrl: '', lastExternalAt: 0 }
      const onDidNavigate = (event: Electron.DidNavigateEvent) => {
        if (isAllowedGoogleUrl(event.url)) {
          syncUrl(event.url, true)
          return
        }
        const { openExternal, reloadLastAllowed } = decideDisallowedDispatchNavigation({
          url: event.url,
          lastAllowedUrl: lastAllowedUrlRef.current,
          isVisible: visibleRef.current,
          guard: navGuard
        })
        if (openExternal) {
          openAppHttpLink(event.url, { destination: 'system' })
        }
        if (reloadLastAllowed) {
          void webview.loadURL(lastAllowedUrlRef.current)
        } else {
          setDisplayUrl(event.url)
        }
      }
      const onDidNavigateInPage = (event: Electron.DidNavigateInPageEvent) => {
        if (!event.isMainFrame || !isAllowedGoogleUrl(event.url)) {
          return
        }
        syncUrl(event.url, false)
      }
      const onTitleUpdated = (event: Electron.PageTitleUpdatedEvent) => {
        currentTitleRef.current = event.title || 'Google Gemini'
        const owner = ownerTaskIdRef.current
        if (!owner || switchingUntilRef.current > Date.now() || staleUrlRef.current !== null) {
          return
        }
        callbacksRef.current.onConversationUrlChange(
          owner,
          currentUrlRef.current,
          currentTitleRef.current
        )
      }
      const onConsoleMessage = (event: Electron.ConsoleMessageEvent) => {
        if (event.message.startsWith(DISPATCH_CONSOLE_PREFIX)) {
          handleDispatchWebviewConsoleMessage({
            message: event.message,
            token: tokenRef.current,
            taskId: ownerTaskIdRef.current,
            getUrl: () => webview.getURL(),
            onActionFromGemini: callbacksRef.current.onActionFromGemini
          })
        }
      }

      const onWebviewFocus = () => callbacksRef.current.onFocus?.()
      webview.addEventListener('dom-ready', onDomReady)
      webview.addEventListener('did-navigate', onDidNavigate)
      webview.addEventListener('did-navigate-in-page', onDidNavigateInPage)
      webview.addEventListener('page-title-updated', onTitleUpdated)
      webview.addEventListener('console-message', onConsoleMessage)
      webview.addEventListener('focus', onWebviewFocus)

      void (async () => {
        try {
          const marker = await window.api.browser.preparePageAttach({
            browserPageId,
            partition,
            url: initialUrl,
            requested: true
          })
          if (disposed) {
            return
          }
          if (
            typeof marker !== 'string' &&
            !(await window.api.browser.waitForPageRestore(marker.pendingRestore))
          ) {
            if (!disposed) {
              setAttachError(
                t(
                  'dispatch.webviewRestoreFailed',
                  'Failed to restore web view. Reload or open in browser.'
                )
              )
              setLoading(false)
            }
            return
          }
          if (disposed) {
            return
          }
          webview.setAttribute('src', typeof marker === 'string' ? marker : initialUrl)
          container.appendChild(webview)
        } catch (error) {
          if (!disposed) {
            setAttachError(
              error instanceof Error
                ? error.message
                : t('dispatch.webviewLoadFailed', 'Failed to load Gemini.')
            )
            setLoading(false)
          }
        }
      })()

      return () => {
        disposed = true
        webview.removeEventListener('dom-ready', onDomReady)
        webview.removeEventListener('did-navigate', onDidNavigate)
        webview.removeEventListener('did-navigate-in-page', onDidNavigateInPage)
        webview.removeEventListener('page-title-updated', onTitleUpdated)
        webview.removeEventListener('console-message', onConsoleMessage)
        webview.removeEventListener('focus', onWebviewFocus)
        webview.remove()
        webviewRef.current = null
        void window.api.browser.unregisterGuest({ browserPageId }).catch(() => undefined)
      }
    }, [
      browserPageId,
      injectButtons,
      ownerTaskIdRef,
      partition,
      pendingNotebookOnLoadRef,
      rescanNotebooks,
      staleUrlRef,
      switchingUntilRef,
      t
    ])

    useImperativeHandle(
      ref,
      () => ({
        fillInput: (text: string, options) =>
          fillDispatchWebviewInput(
            webviewRef.current,
            currentUrlRef.current,
            text,
            options?.skipClipboardFallback,
            options?.images
          ),
        markSent: (text: string) => {
          const wv = webviewRef.current
          if (wv && isGeminiOriginUrl(currentUrlRef.current)) {
            void wv.executeJavaScript(buildMarkGeminiSentScript(text)).catch(() => undefined)
          }
        },
        navigate: (url: string, options) =>
          navigateDispatchWebview({
            webview: webviewRef.current,
            currentUrlRef,
            setDisplayUrl,
            onUrlStateChange: callbacksRef.current.onUrlStateChange,
            url,
            force: options?.force
          }),
        goBack: () => webviewRef.current?.goBack(),
        reload: () => {
          setAttachError(null)
          setLoading(true)
          webviewRef.current?.reload()
        },
        rescanNotebooks,
        activateNotebook: activateNotebookImpl,
        openLoginModal: () => undefined,
        getCurrent: () => ({
          url: getDispatchWebviewLiveUrl(webviewRef.current, currentUrlRef.current, true),
          title: currentTitleRef.current
        })
      }),
      [activateNotebookImpl, rescanNotebooks]
    )

    const offGeminiOrigin = !isGeminiOriginUrl(displayUrl)

    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {offGeminiOrigin ? (
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/60 px-3 text-2xs">
            <span className="text-muted-foreground">
              {t('dispatch.offGeminiOrigin', 'Not on Gemini chat page')}
            </span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                currentUrlRef.current = DEFAULT_GEMINI_URL
                setDisplayUrl(DEFAULT_GEMINI_URL)
                void webviewRef.current?.loadURL(DEFAULT_GEMINI_URL)
              }}
            >
              {t('dispatch.backToGemini', 'Back to Gemini')}
            </Button>
          </div>
        ) : null}

        <div ref={containerRef} className="relative flex min-h-0 flex-1 flex-col bg-background">
          {attachError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted-foreground">
              <p>{attachError}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openAppHttpLink(currentUrlRef.current, { destination: 'system' })}
              >
                {t('dispatch.openGeminiExternal', 'Open Gemini in browser')}
              </Button>
            </div>
          ) : loading ? (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-foreground/30" />
          ) : null}
        </div>
      </div>
    )
  }
)
