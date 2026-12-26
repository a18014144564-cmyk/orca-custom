import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useBrowserPageWebviewPartition } from '@/components/browser-pane/host-guest/lifecycle/use-browser-page-webview-partition'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  applyScannedDispatchNotebooks,
  DEFAULT_GEMINI_URL,
  getDispatchState,
  isGeminiSpecificUrl
} from './dispatch-model'
import { useDispatchGeminiSwitch } from './use-dispatch-gemini-switch'
import {
  buildActivateGeminiNotebookScript,
  buildDispatchInjectScript,
  buildFillGeminiInputScript,
  buildRescanGeminiNotebooksScript,
  DISPATCH_CONSOLE_PREFIX,
  isAllowedGoogleUrl,
  isGeminiOriginUrl,
  parseDispatchBridgePayload,
  parseDispatchNotebookSyncPayload,
  toScannedNotebookList as toScannedList
} from './dispatch-gemini-scripts'

export type DispatchGeminiPaneHandle = {
  fillInput: (text: string) => Promise<{ ok: boolean; usedClipboard: boolean }>
  navigate: (url: string) => void
  goBack: () => void
  reload: () => void
  rescanNotebooks: () => Promise<{ count: number }>
  activateNotebook: (name: string) => void
  openLoginModal: () => void
  getCurrent: () => { url: string; title: string }
}

type Props = {
  taskId: string | null
  targetUrl: string
  notebookName?: string | null
  hasDuplicateUrl?: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (taskId: string, url: string, title: string) => void
  onUrlStateChange?: (url: string) => void
}

const DISPATCH_BROWSER_PAGE_ID = 'dispatch-gemini-pane'

export const DispatchGeminiPane = React.forwardRef<DispatchGeminiPaneHandle, Props>(
  function DispatchGeminiPane(
    {
      taskId,
      targetUrl,
      notebookName = null,
      hasDuplicateUrl = false,
      onActionFromGemini,
      onConversationUrlChange,
      onUrlStateChange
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
    const callbacksRef = useRef({ onActionFromGemini, onConversationUrlChange, onUrlStateChange })

    useEffect(() => {
      callbacksRef.current = { onActionFromGemini, onConversationUrlChange, onUrlStateChange }
    }, [onActionFromGemini, onConversationUrlChange, onUrlStateChange])

    useEffect(() => {
      void callRuntimeRpc(
        { kind: 'local' },
        'dispatch.geminiSetPartition',
        { partition },
        { background: true }
      ).catch(() => undefined)
    }, [partition])

    const injectButtons = useCallback(() => {
      const webview = webviewRef.current
      if (!webview) {
        return
      }
      try {
        if (!isGeminiOriginUrl(webview.getURL())) {
          return
        }
      } catch {
        return
      }
      void webview
        .executeJavaScript(buildDispatchInjectScript(tokenRef.current))
        .catch(() => undefined)
    }, [])

    const rescanNotebooks = useCallback(async (): Promise<{ count: number }> => {
      const webview = webviewRef.current
      if (!webview) {
        return { count: 0 }
      }
      try {
        const resPromise = webview.executeJavaScript(buildRescanGeminiNotebooksScript(true))
        const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500))
        const raw = await Promise.race([resPromise, timeoutPromise])
        const parsed = toScannedList(raw)
        if (parsed.notebooks.length > 0 || parsed.activeNotebook) {
          applyScannedDispatchNotebooks(parsed.notebooks, parsed.activeNotebook)
        }
        return { count: parsed.notebooks.length }
      } catch {
        return { count: 0 }
      }
    }, [])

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
      webview.className = 'h-full w-full flex-1 border-0'
      webviewRef.current = webview

      const syncUrl = (nextUrl: string) => {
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
        injectButtons()
      }

      const onDomReady = () => {
        setLoading(false)
        injectButtons()
        const pendingNb = pendingNotebookOnLoadRef.current
        if (pendingNb && !isGeminiSpecificUrl(currentUrlRef.current)) {
          pendingNotebookOnLoadRef.current = null
          setTimeout(() => {
            if (!disposed) {
              void webview
                .executeJavaScript(buildActivateGeminiNotebookScript(pendingNb))
                .catch(() => undefined)
            }
          }, 350)
        }
        if (getDispatchState().notebooks.length === 0) {
          setTimeout(() => {
            if (!disposed) {
              void rescanNotebooks()
            }
          }, 1500)
        }
      }
      const onDidNavigate = (event: Electron.DidNavigateEvent) => {
        if (!isAllowedGoogleUrl(event.url)) {
          if (event.url !== lastAllowedUrlRef.current) {
            openAppHttpLink(event.url, { destination: 'system' })
          }
          void webview.loadURL(lastAllowedUrlRef.current)
          return
        }
        syncUrl(event.url)
      }
      const onDidNavigateInPage = (event: Electron.DidNavigateInPageEvent) => {
        if (!event.isMainFrame || !isAllowedGoogleUrl(event.url)) {
          return
        }
        syncUrl(event.url)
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
        if (!event.message.startsWith(DISPATCH_CONSOLE_PREFIX)) {
          return
        }
        let currentHostUrl = ''
        try {
          currentHostUrl = webview.getURL()
        } catch {
          return
        }
        const nbSync = parseDispatchNotebookSyncPayload(
          event.message,
          tokenRef.current,
          currentHostUrl
        )
        if (nbSync) {
          applyScannedDispatchNotebooks(nbSync.notebooks, nbSync.activeNotebook)
          return
        }
        const parsed = parseDispatchBridgePayload(event.message, tokenRef.current, currentHostUrl)
        if (parsed) {
          callbacksRef.current.onActionFromGemini(parsed.action, parsed.text)
        }
      }

      webview.addEventListener('dom-ready', onDomReady)
      webview.addEventListener('did-navigate', onDidNavigate)
      webview.addEventListener('did-navigate-in-page', onDidNavigateInPage)
      webview.addEventListener('page-title-updated', onTitleUpdated)
      webview.addEventListener('console-message', onConsoleMessage)

      void (async () => {
        try {
          const marker = await window.api.browser.preparePageAttach({
            browserPageId: DISPATCH_BROWSER_PAGE_ID,
            partition,
            url: initialUrl,
            requested: true
          })
          if (disposed) {
            return
          }
          if (typeof marker !== 'string') {
            const ready = await window.api.browser.waitForPageRestore(marker.pendingRestore)
            if (disposed || !ready) {
              setAttachError(
                t(
                  'dispatch.webviewRestoreFailed',
                  'Failed to restore web view. Reload or open in browser.'
                )
              )
              setLoading(false)
              return
            }
          }
          webview.setAttribute('src', typeof marker === 'string' ? marker : initialUrl)
          container.appendChild(webview)
        } catch (error) {
          if (disposed) {
            return
          }
          setAttachError(
            error instanceof Error
              ? error.message
              : t('dispatch.webviewLoadFailed', 'Failed to load Gemini.')
          )
          setLoading(false)
        }
      })()

      return () => {
        disposed = true
        webview.removeEventListener('dom-ready', onDomReady)
        webview.removeEventListener('did-navigate', onDidNavigate)
        webview.removeEventListener('did-navigate-in-page', onDidNavigateInPage)
        webview.removeEventListener('page-title-updated', onTitleUpdated)
        webview.removeEventListener('console-message', onConsoleMessage)
        webview.remove()
        webviewRef.current = null
        void window.api.browser
          .unregisterGuest({ browserPageId: DISPATCH_BROWSER_PAGE_ID })
          .catch(() => undefined)
      }
    }, [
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
        fillInput: async (text: string) => {
          const webview = webviewRef.current
          if (webview && isGeminiOriginUrl(currentUrlRef.current)) {
            try {
              const ok = await webview.executeJavaScript(buildFillGeminiInputScript(text))
              if (ok) {
                webview.focus()
                return { ok: true, usedClipboard: false }
              }
            } catch {
              // Fall back to clipboard below.
            }
          }
          try {
            await navigator.clipboard.writeText(text)
            return { ok: false, usedClipboard: true }
          } catch {
            return { ok: false, usedClipboard: false }
          }
        },
        navigate: (url: string) => {
          const next = url || DEFAULT_GEMINI_URL
          currentUrlRef.current = next
          setDisplayUrl(next)
          callbacksRef.current.onUrlStateChange?.(next)
          try {
            void webviewRef.current?.loadURL(next)
          } catch {
            // Ignore navigation while initializing.
          }
        },
        goBack: () => webviewRef.current?.goBack(),
        reload: () => {
          setAttachError(null)
          setLoading(true)
          webviewRef.current?.reload()
        },
        rescanNotebooks,
        activateNotebook: activateNotebookImpl,
        openLoginModal: () => undefined,
        getCurrent: () => ({ url: currentUrlRef.current, title: currentTitleRef.current })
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
