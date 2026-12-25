import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ArrowLeft, ArrowRight, BookmarkPlus, ExternalLink, RotateCw, Server } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { useBrowserPageWebviewPartition } from '@/components/browser-pane/host-guest/lifecycle/use-browser-page-webview-partition'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  applyScannedDispatchNotebooks,
  DEFAULT_GEMINI_URL,
  getDispatchState
} from './dispatch-model'
import {
  buildActivateGeminiNotebookScript,
  buildDispatchInjectScript,
  buildFillGeminiInputScript,
  buildRescanGeminiNotebooksScript,
  DISPATCH_CONSOLE_PREFIX,
  isAllowedGoogleUrl,
  isGeminiOriginUrl,
  parseDispatchBridgePayload,
  parseDispatchNotebookSyncPayload
} from './dispatch-gemini-scripts'

export type DispatchGeminiPaneHandle = {
  fillInput: (text: string) => Promise<{ ok: boolean; usedClipboard: boolean }>
  navigate: (url: string) => void
  rescanNotebooks: () => void
  activateNotebook: (name: string) => void
  getCurrent: () => { url: string; title: string }
}

type Props = {
  targetUrl: string
  notebookLabel: string | null
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (url: string, title: string) => void
  onBookmarkCurrent: (url: string, title: string) => void
  onSwitchToRemote?: () => void
}

const DISPATCH_BROWSER_PAGE_ID = 'dispatch-gemini-pane'

export const DispatchGeminiPane = React.forwardRef<DispatchGeminiPaneHandle, Props>(
  function DispatchGeminiPane(
    {
      targetUrl,
      notebookLabel,
      onActionFromGemini,
      onConversationUrlChange,
      onBookmarkCurrent,
      onSwitchToRemote
    },
    ref
  ): React.JSX.Element {
    const t = useTranslate()
    const partition = useBrowserPageWebviewPartition({
      sessionProfileId: 'default',
      sessionPartition: null
    })
    useEffect(() => {
      void callRuntimeRpc(
        { kind: 'local' },
        'dispatch.geminiSetPartition',
        { partition },
        { background: true }
      ).catch(() => undefined)
    }, [partition])
    const containerRef = useRef<HTMLDivElement | null>(null)
    const webviewRef = useRef<Electron.WebviewTag | null>(null)
    const tokenRef = useRef('')
    const currentUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const lastAllowedUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const currentTitleRef = useRef('Google Gemini')
    const [displayUrl, setDisplayUrl] = useState(targetUrl || DEFAULT_GEMINI_URL)
    const [loading, setLoading] = useState(true)
    const [attachError, setAttachError] = useState<string | null>(null)
    const callbacksRef = useRef({ onActionFromGemini, onConversationUrlChange })

    useEffect(() => {
      callbacksRef.current = { onActionFromGemini, onConversationUrlChange }
    }, [onActionFromGemini, onConversationUrlChange])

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

      const onDomReady = () => {
        setLoading(false)
        injectButtons()
        if (getDispatchState().notebooks.length === 0) {
          setTimeout(() => {
            if (!disposed) {
              void webview
                .executeJavaScript(buildRescanGeminiNotebooksScript(true))
                .catch(() => undefined)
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
        lastAllowedUrlRef.current = event.url
        currentUrlRef.current = event.url
        setDisplayUrl(event.url)
        callbacksRef.current.onConversationUrlChange(event.url, currentTitleRef.current)
        injectButtons()
      }
      const onDidNavigateInPage = (event: Electron.DidNavigateInPageEvent) => {
        if (!event.isMainFrame || !isAllowedGoogleUrl(event.url)) {
          return
        }
        lastAllowedUrlRef.current = event.url
        currentUrlRef.current = event.url
        setDisplayUrl(event.url)
        callbacksRef.current.onConversationUrlChange(event.url, currentTitleRef.current)
        injectButtons()
      }
      const onTitleUpdated = (event: Electron.PageTitleUpdatedEvent) => {
        currentTitleRef.current = event.title || 'Google Gemini'
        callbacksRef.current.onConversationUrlChange(currentUrlRef.current, currentTitleRef.current)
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
              setAttachError('网页容器恢复失败，请点右上角刷新或外开浏览器。')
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
          setAttachError(error instanceof Error ? error.message : '加载网页版 Gemini 失败')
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
    }, [injectButtons, partition])

    useEffect(() => {
      const next = targetUrl || DEFAULT_GEMINI_URL
      if (next === currentUrlRef.current) {
        return
      }
      currentUrlRef.current = next
      setDisplayUrl(next)
      try {
        void webviewRef.current?.loadURL(next)
      } catch {
        // Guest may still be initializing.
      }
    }, [targetUrl])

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
          try {
            void webviewRef.current?.loadURL(next)
          } catch {
            // Ignore navigation while initializing.
          }
        },
        rescanNotebooks: () => {
          try {
            void webviewRef.current
              ?.executeJavaScript(buildRescanGeminiNotebooksScript(true))
              .catch(() => undefined)
          } catch {
            // Ignore while guest is initializing.
          }
        },
        activateNotebook: (name: string) => {
          try {
            void webviewRef.current
              ?.executeJavaScript(buildActivateGeminiNotebookScript(name))
              .catch(() => undefined)
          } catch {
            // Ignore while guest is initializing.
          }
        },
        getCurrent: () => ({ url: currentUrlRef.current, title: currentTitleRef.current })
      }),
      []
    )

    let shortHost = 'gemini.google.com'
    try {
      const parsed = new URL(displayUrl)
      shortHost = `${parsed.hostname}${parsed.pathname}`
    } catch {
      shortHost = displayUrl
    }

    return (
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/40 px-2.5">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.geminiBack', 'Back')}
              onClick={() => webviewRef.current?.goBack()}
            >
              <ArrowLeft className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.geminiForward', 'Forward')}
              onClick={() => webviewRef.current?.goForward()}
            >
              <ArrowRight className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.geminiReload', 'Reload')}
              onClick={() => {
                setAttachError(null)
                setLoading(true)
                webviewRef.current?.reload()
              }}
            >
              <RotateCw className="size-3.5" />
            </Button>
          </div>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground">
            {getRendererAppPlatform() === 'win32' ? (
              <span className="flex shrink-0 items-center gap-1 rounded bg-status-success/10 px-1.5 py-0.5 text-[10px] font-medium text-status-success">
                <span className="size-1.5 rounded-full bg-status-success" />
                {t('dispatch.hubLocalSharedBadge', 'Shared to all devices')}
              </span>
            ) : null}
            {notebookLabel ? (
              <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                {notebookLabel}
              </span>
            ) : null}
            <span className="truncate font-mono">{shortHost}</span>
          </div>
          <div className="flex items-center gap-1">
            {onSwitchToRemote ? (
              <Button variant="ghost" size="xs" onClick={onSwitchToRemote}>
                <Server className="size-3.5" />
                <span>{t('dispatch.hubSwitchRemote', 'Remote hub')}</span>
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="xs"
              title={t('dispatch.bookmarkNotebookTitle', 'Save current Gemini notebook')}
              onClick={() => onBookmarkCurrent(currentUrlRef.current, currentTitleRef.current)}
            >
              <BookmarkPlus className="size-3.5" />
              <span>{t('dispatch.bookmark', 'Save')}</span>
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.openInDefaultBrowser', 'Open in default browser')}
              onClick={() => openAppHttpLink(currentUrlRef.current, { destination: 'system' })}
            >
              <ExternalLink className="size-3.5" />
            </Button>
          </div>
        </div>

        <div ref={containerRef} className="relative flex min-h-0 flex-1 flex-col bg-background">
          {attachError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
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
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-primary/60" />
          ) : null}
        </div>
      </div>
    )
  }
)
