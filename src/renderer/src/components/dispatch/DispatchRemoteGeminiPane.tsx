import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Globe, Plus, RefreshCw, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { cn } from '@/lib/class-names'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  GeminiHubConversationResult,
  GeminiHubMessage,
  GeminiHubScanResult,
  GeminiHubSendResult
} from '../../../../shared/dispatch/dispatch-gemini-hub'
import {
  applyScannedDispatchNotebooks,
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl
} from './dispatch-model'
import type { DispatchGeminiPaneHandle } from './DispatchGeminiPane'
import { DispatchRemoteGeminiLoginModal } from './DispatchRemoteGeminiLoginModal'

type Props = {
  hubHost: { environmentId: string; label: string } | null
  targetUrl: string
  notebookLabel: string | null
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (url: string, title: string) => void
  onSwitchToLocal: () => void
  onNotice?: (text: string, tone?: 'ok' | 'warn') => void
}

export const DispatchRemoteGeminiPane = React.forwardRef<DispatchGeminiPaneHandle, Props>(
  function DispatchRemoteGeminiPane(
    {
      hubHost,
      targetUrl,
      notebookLabel,
      onActionFromGemini,
      onConversationUrlChange,
      onSwitchToLocal,
      onNotice
    },
    ref
  ): React.JSX.Element {
    const t = useTranslate()
    const inputRef = useRef<HTMLTextAreaElement | null>(null)
    const scrollRef = useRef<HTMLDivElement | null>(null)
    const currentUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const currentTitleRef = useRef(notebookLabel || 'Google Gemini')
    const [messages, setMessages] = useState<GeminiHubMessage[]>([])
    const [draft, setDraft] = useState('')
    const [loggedIn, setLoggedIn] = useState<boolean | null>(null)
    const [loading, setLoading] = useState(false)
    const [sending, setSending] = useState(false)
    const [errorText, setErrorText] = useState<string | null>(null)
    const [loginModalOpen, setLoginModalOpen] = useState(false)

    const hubEnvId = hubHost?.environmentId ?? null
    const hubLabel = hubHost?.label ?? 'Win'
    const target = useMemo<RuntimeClientTarget | null>(
      () => (hubEnvId ? { kind: 'environment', environmentId: hubEnvId } : null),
      [hubEnvId]
    )

    const loadConversation = useCallback(
      async (urlOverride?: string, nbOverride?: string) => {
        if (!target) {
          return
        }
        setLoading(true)
        setErrorText(null)
        const nextUrl = urlOverride ?? currentUrlRef.current
        const convUrl = isGeminiSpecificUrl(nextUrl) ? nextUrl : undefined
        const nbName = !convUrl ? (nbOverride ?? notebookLabel ?? undefined) : undefined
        try {
          const res = await callRuntimeRpc<GeminiHubConversationResult>(
            target,
            'dispatch.geminiReadConversation',
            { conversationUrl: convUrl, notebookName: nbName }
          )
          setLoggedIn(res.loggedIn)
          setMessages(res.messages)
          if (res.conversationUrl && isGeminiSpecificUrl(res.conversationUrl)) {
            currentUrlRef.current = res.conversationUrl
            currentTitleRef.current = res.title || currentTitleRef.current
          }
          if (!res.available) {
            setErrorText(t('dispatch.hubUnavailable', 'Remote Gemini hub is unavailable.'))
          }
        } catch (err) {
          setErrorText(
            err instanceof Error
              ? err.message
              : t('dispatch.hubLoadFailed', 'Failed to load remote Gemini.')
          )
        }
        setLoading(false)
      },
      [notebookLabel, t, target]
    )

    useEffect(() => {
      if (hubEnvId) {
        currentUrlRef.current = targetUrl || DEFAULT_GEMINI_URL
        void loadConversation(targetUrl, notebookLabel ?? undefined)
      }
    }, [hubEnvId, targetUrl, notebookLabel, loadConversation])

    useEffect(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight
      }
    }, [messages.length])

    const handleSend = useCallback(async () => {
      const text = draft.trim()
      if (!text || !target || sending) {
        return
      }
      setSending(true)
      setErrorText(null)
      setDraft('')
      setMessages((prev) => [...prev, { id: `local_${Date.now()}`, role: 'user', text }])
      const convUrl = isGeminiSpecificUrl(currentUrlRef.current) ? currentUrlRef.current : undefined
      const nbName = !convUrl ? (notebookLabel ?? undefined) : undefined
      try {
        const res = await callRuntimeRpc<GeminiHubSendResult>(
          target,
          'dispatch.geminiSendMessage',
          { text, conversationUrl: convUrl, notebookName: nbName }
        )
        setLoggedIn(res.loggedIn)
        setMessages(res.messages)
        if (res.conversationUrl && isGeminiSpecificUrl(res.conversationUrl)) {
          currentUrlRef.current = res.conversationUrl
          currentTitleRef.current = res.title || currentTitleRef.current
          onConversationUrlChange(res.conversationUrl, currentTitleRef.current)
        }
        if (!res.ok) {
          setDraft(text)
          setErrorText(
            res.reason || t('dispatch.hubSendFailed', 'Failed to send to remote Gemini.')
          )
        }
      } catch (err) {
        setDraft(text)
        setErrorText(
          err instanceof Error
            ? err.message
            : t('dispatch.hubSendFailed', 'Failed to send to remote Gemini.')
        )
      }
      setSending(false)
    }, [draft, notebookLabel, onConversationUrlChange, sending, t, target])

    const rescanNotebooks = useCallback(() => {
      if (!target) {
        return
      }
      void callRuntimeRpc<GeminiHubScanResult>(target, 'dispatch.geminiScanNotebooks', {
        forceOpenMenu: true
      })
        .then((res) => {
          if (res.notebooks.length > 0) {
            applyScannedDispatchNotebooks(res.notebooks)
            onNotice?.(
              t('dispatch.hubNotebooksSynced', 'Synced {{count}} notebook(s) from {{host}}', {
                count: res.notebooks.length,
                host: hubLabel
              })
            )
          } else if (!res.loggedIn) {
            setLoggedIn(false)
          }
        })
        .catch(() => undefined)
    }, [hubLabel, onNotice, t, target])

    useImperativeHandle(
      ref,
      () => ({
        fillInput: async (text: string) => {
          setDraft(text)
          setTimeout(() => inputRef.current?.focus(), 0)
          return { ok: true, usedClipboard: false }
        },
        navigate: (url: string) => {
          currentUrlRef.current = url || DEFAULT_GEMINI_URL
          void loadConversation(url)
        },
        rescanNotebooks,
        activateNotebook: (name: string) => {
          void loadConversation(DEFAULT_GEMINI_URL, name)
        },
        getCurrent: () => ({ url: currentUrlRef.current, title: currentTitleRef.current })
      }),
      [loadConversation, rescanNotebooks]
    )

    return (
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/40 px-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span
              className={cn(
                'size-2 shrink-0 rounded-full',
                hubHost && loggedIn !== false ? 'bg-status-success' : 'bg-muted-foreground/50'
              )}
            />
            <span className="truncate font-medium">
              {hubHost
                ? t('dispatch.hubSharingLabel', 'Using {{host}} Gemini', { host: hubHost.label })
                : t('dispatch.hubWaitingHost', 'Waiting for Windows host…')}
            </span>
            {notebookLabel ? (
              <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                {notebookLabel}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="xs"
              disabled={!hubHost || loading}
              onClick={() => void loadConversation()}
            >
              <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
              <span>{t('dispatch.hubRefresh', 'Refresh')}</span>
            </Button>
            <Button variant="ghost" size="xs" onClick={onSwitchToLocal}>
              <Globe className="size-3" />
              <span>{t('dispatch.hubSwitchLocal', 'Local web')}</span>
            </Button>
          </div>
        </div>

        <div
          ref={scrollRef}
          className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
        >
          {!hubHost ? (
            <div className="m-auto max-w-sm text-center text-xs text-muted-foreground">
              {t('dispatch.hubWaitingHost', 'Waiting for Windows host…')}
            </div>
          ) : loggedIn === false ? (
            <div className="m-auto flex max-w-md flex-col items-center gap-3 rounded-lg border border-border bg-card p-5 text-center text-xs">
              <p className="text-muted-foreground">
                {t(
                  'dispatch.hubNotLoggedInHint',
                  'Remote {{host}} is not signed into Gemini yet. Sign in once on that Windows Orca Dispatch page and all devices can share it.',
                  { host: hubHost.label }
                )}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="default" size="sm" onClick={() => setLoginModalOpen(true)}>
                  {t('dispatch.remoteLoginBtn', 'Remote sign in to {{host}}', {
                    host: hubHost.label
                  })}
                </Button>
                <Button variant="outline" size="sm" onClick={onSwitchToLocal}>
                  {t('dispatch.useLocalLoggedInWeb', 'Use local web')}
                </Button>
              </div>
            </div>
          ) : messages.length === 0 ? (
            <div className="m-auto max-w-sm text-center text-xs text-muted-foreground">
              {loading
                ? t('dispatch.hubLoading', 'Loading conversation from Windows…')
                : t('dispatch.hubEmptyChat', 'Send a message below to chat via remote Gemini.')}
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={cn(
                  'flex flex-col gap-2 rounded-xl border p-3 text-sm leading-relaxed select-text',
                  msg.role === 'user'
                    ? 'ml-auto max-w-[82%] border-primary/20 bg-primary/10 text-foreground'
                    : 'mr-auto max-w-[92%] border-border bg-card text-foreground'
                )}
              >
                <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                {msg.role === 'model' ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Button
                      variant="default"
                      size="xs"
                      onClick={() => onActionFromGemini('send-bound', msg.text)}
                    >
                      <Send className="size-3" />
                      <span>{t('dispatch.sendToBound', 'Send to bound')}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => onActionFromGemini('new-tab', msg.text)}
                    >
                      <Plus className="size-3" />
                      <span>{t('dispatch.newTabDispatch', 'New tab dispatch')}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            ))
          )}
          {sending ? (
            <div className="mr-auto rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              {t('dispatch.hubThinking', 'Gemini on Windows is thinking…')}
            </div>
          ) : null}
          {errorText ? (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {errorText}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-end gap-2 border-t border-border bg-muted/20 p-3">
          <textarea
            ref={inputRef}
            rows={2}
            value={draft}
            disabled={!hubHost || loggedIn === false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void handleSend()
              }
            }}
            placeholder={t('dispatch.hubInputPlaceholder', 'Chat with remote Gemini…')}
            className="min-h-[42px] flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-xs outline-none focus:border-ring"
          />
          <Button
            variant="default"
            size="sm"
            disabled={!hubHost || loggedIn === false || sending || !draft.trim()}
            onClick={() => void handleSend()}
          >
            <Send className="size-3.5" />
            <span>{t('dispatch.hubSend', 'Send')}</span>
          </Button>
        </div>
        <DispatchRemoteGeminiLoginModal
          open={loginModalOpen}
          hostLabel={hubHost?.label ?? 'Win'}
          target={target}
          onLoggedIn={() => {
            setLoginModalOpen(false)
            setLoggedIn(true)
            rescanNotebooks()
            void loadConversation()
          }}
          onClose={() => setLoginModalOpen(false)}
        />
      </div>
    )
  }
)
