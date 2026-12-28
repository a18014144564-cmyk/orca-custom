import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  DispatchRemoteCollapsedRow,
  DispatchRemoteMessageActions
} from './DispatchRemoteMessageActions'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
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
import { isSameGeminiUrl } from '../../../../shared/dispatch/dispatch-session-binding'
import type { DispatchGeminiPaneHandle } from './DispatchGeminiPane'
import {
  isMarkedSentToOrca,
  useDispatchSentMarksVersion
} from '../../../../shared/dispatch/dispatch-sent-marks'
import { DispatchRemoteGeminiLoginModal } from './DispatchRemoteGeminiLoginModal'

type Props = {
  taskId: string | null
  pageVisible?: boolean
  hubHost: { environmentId: string; label: string } | null
  targetUrl: string
  notebookLabel: string | null
  hasDuplicateUrl?: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (taskId: string, url: string, title: string) => void
  onSwitchToLocal: () => void
  onNotice?: (text: string, tone?: 'ok' | 'warn') => void
  onHubLoginState?: (loggedIn: boolean) => void
}

export const DispatchRemoteGeminiPane = React.forwardRef<DispatchGeminiPaneHandle, Props>(
  function DispatchRemoteGeminiPane(
    {
      taskId,
      pageVisible = true,
      hubHost,
      targetUrl,
      notebookLabel,
      hasDuplicateUrl = false,
      onActionFromGemini,
      onConversationUrlChange,
      onSwitchToLocal,
      onNotice,
      onHubLoginState
    },
    ref
  ): React.JSX.Element {
    const t = useTranslate()
    const inputRef = useRef<HTMLTextAreaElement | null>(null)
    const scrollRef = useRef<HTMLDivElement | null>(null)
    const currentUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const currentTitleRef = useRef(notebookLabel || 'Google Gemini')
    const ownerTaskIdRef = useRef<string | null>(taskId)
    const loadSeqRef = useRef(0)
    const lastLoadedKeyRef = useRef('')
    const onHubLoginStateRef = useRef(onHubLoginState)
    const onNoticeRef = useRef(onNotice)
    useEffect(() => {
      onHubLoginStateRef.current = onHubLoginState
      onNoticeRef.current = onNotice
    }, [onHubLoginState, onNotice])
    const [messages, setMessages] = useState<GeminiHubMessage[]>([])
    const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
    const marksVersion = useDispatchSentMarksVersion()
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
      async (urlOverride?: string, nbOverride?: string, forceDup?: boolean) => {
        if (!target) {
          return
        }
        const seq = ++loadSeqRef.current
        setLoading(true)
        setErrorText(null)
        const nextUrl = urlOverride ?? currentUrlRef.current
        const useDup = forceDup ?? hasDuplicateUrl
        const convUrl = !useDup && isGeminiSpecificUrl(nextUrl) ? nextUrl : undefined
        const nbName = !convUrl ? (nbOverride ?? notebookLabel ?? undefined) : undefined
        try {
          const res = await callRuntimeRpc<GeminiHubConversationResult>(
            target,
            'dispatch.geminiReadConversation',
            { conversationUrl: convUrl, notebookName: nbName },
            { timeoutMs: 60_000, responseTimeoutMs: 60_000 }
          )
          if (seq !== loadSeqRef.current) {
            return
          }
          setLoggedIn(res.loggedIn)
          onHubLoginStateRef.current?.(res.loggedIn)
          setMessages(res.messages)
          if (res.conversationUrl && isGeminiSpecificUrl(res.conversationUrl)) {
            currentUrlRef.current = res.conversationUrl
            currentTitleRef.current = res.title || currentTitleRef.current
          }
          if (!res.available) {
            setErrorText(t('dispatch.hubUnavailable', 'Remote Gemini hub is unavailable.'))
          }
        } catch (err) {
          if (seq !== loadSeqRef.current) {
            return
          }
          setErrorText(
            err instanceof Error
              ? err.message
              : t('dispatch.hubLoadFailed', 'Failed to load remote Gemini.')
          )
        }
        if (seq === loadSeqRef.current) {
          setLoading(false)
        }
      },
      [hasDuplicateUrl, notebookLabel, t, target]
    )

    useEffect(() => {
      const prevOwner = ownerTaskIdRef.current
      ownerTaskIdRef.current = taskId
      if (!hubEnvId) {
        return
      }
      const nextKey = `${hubEnvId}|${taskId ?? ''}|${hasDuplicateUrl ? '' : targetUrl}|${notebookLabel ?? ''}|${hasDuplicateUrl ? '1' : '0'}`
      if (prevOwner !== taskId) {
        setMessages([])
      }
      if (lastLoadedKeyRef.current === nextKey) {
        return
      }
      lastLoadedKeyRef.current = nextKey
      currentUrlRef.current = hasDuplicateUrl ? DEFAULT_GEMINI_URL : targetUrl || DEFAULT_GEMINI_URL
      void loadConversation(targetUrl, notebookLabel ?? undefined, hasDuplicateUrl)
    }, [hasDuplicateUrl, hubEnvId, loadConversation, notebookLabel, targetUrl, taskId])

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
      const sendTaskId = ownerTaskIdRef.current
      const convUrl = isGeminiSpecificUrl(currentUrlRef.current) ? currentUrlRef.current : undefined
      const nbName = !convUrl ? (notebookLabel ?? undefined) : undefined
      try {
        const res = await callRuntimeRpc<GeminiHubSendResult>(
          target,
          'dispatch.geminiSendMessage',
          { text, conversationUrl: convUrl, notebookName: nbName },
          { timeoutMs: 120_000, responseTimeoutMs: 120_000 }
        )
        if (sendTaskId !== ownerTaskIdRef.current) {
          return
        }
        setLoggedIn(res.loggedIn)
        onHubLoginStateRef.current?.(res.loggedIn)
        setMessages(res.messages)
        if (res.conversationUrl && isGeminiSpecificUrl(res.conversationUrl)) {
          currentUrlRef.current = res.conversationUrl
          currentTitleRef.current = res.title || currentTitleRef.current
          if (sendTaskId) {
            onConversationUrlChange(sendTaskId, res.conversationUrl, currentTitleRef.current)
          }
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

    const rescanNotebooks = useCallback(async (): Promise<{ count: number }> => {
      if (!target) {
        return { count: 0 }
      }
      try {
        const res = await callRuntimeRpc<GeminiHubScanResult>(
          target,
          'dispatch.geminiScanNotebooks',
          { forceOpenMenu: true },
          { timeoutMs: 60_000, responseTimeoutMs: 60_000 }
        )
        if (res.notebooks.length > 0) {
          applyScannedDispatchNotebooks(res.notebooks)
          onNoticeRef.current?.(
            t('dispatch.hubNotebooksSynced', 'Synced {{count}} notebook(s) from {{host}}', {
              count: res.notebooks.length,
              host: hubLabel
            })
          )
        } else if (!res.loggedIn) {
          setLoggedIn(false)
          onHubLoginStateRef.current?.(false)
        }
        return { count: res.notebooks.length }
      } catch {
        return { count: 0 }
      }
    }, [hubLabel, t, target])

    useImperativeHandle(
      ref,
      () => ({
        fillInput: async (text: string) => {
          setDraft(text)
          setTimeout(() => inputRef.current?.focus(), 0)
          return { ok: true, usedClipboard: false }
        },
        navigate: (url: string, options) => {
          const next = url || DEFAULT_GEMINI_URL
          if (!options?.force && isSameGeminiUrl(currentUrlRef.current, next)) {
            return false
          }
          currentUrlRef.current = next
          void loadConversation(next)
          return true
        },
        goBack: () => undefined,
        reload: () => void loadConversation(),
        rescanNotebooks,
        activateNotebook: (name: string) => {
          void loadConversation(DEFAULT_GEMINI_URL, name)
        },
        openLoginModal: () => setLoginModalOpen(true),
        getCurrent: () => ({ url: currentUrlRef.current, title: currentTitleRef.current })
      }),
      [loadConversation, rescanNotebooks]
    )

    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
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
            messages.map((msg) => {
              const isSent = msg.role === 'model' && isMarkedSentToOrca(msg.text, marksVersion)
              const isCollapsed = isSent && !expandedIds[msg.id]
              if (isCollapsed) {
                return (
                  <DispatchRemoteCollapsedRow
                    key={msg.id}
                    text={msg.text}
                    onExpand={() => setExpandedIds((prev) => ({ ...prev, [msg.id]: true }))}
                  />
                )
              }
              return (
                <div
                  key={msg.id}
                  className={cn(
                    'flex flex-col gap-2 rounded-lg border p-3 text-xs leading-relaxed select-text',
                    msg.role === 'user'
                      ? 'ml-auto max-w-[82%] border-border bg-muted text-foreground'
                      : 'mr-auto max-w-[92%] border-border bg-card text-foreground'
                  )}
                >
                  <div className="break-words whitespace-pre-wrap">{msg.text}</div>
                  {msg.role === 'model' ? (
                    <DispatchRemoteMessageActions
                      text={msg.text}
                      onAction={onActionFromGemini}
                      onCollapseSent={
                        isSent
                          ? () => setExpandedIds((prev) => ({ ...prev, [msg.id]: false }))
                          : undefined
                      }
                    />
                  ) : null}
                </div>
              )
            })
          )}
          {sending ? (
            <div className="mr-auto rounded-md border border-border bg-muted/40 px-3 py-2 text-2xs text-muted-foreground">
              {t('dispatch.hubThinking', 'Gemini on Windows is thinking…')}
            </div>
          ) : null}
          {errorText ? (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
              {errorText}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-end gap-2 border-t border-border bg-card/40 p-3">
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
            className="min-h-[40px] flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-xs outline-none focus:border-ring"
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
          open={pageVisible && loginModalOpen}
          hostLabel={hubHost?.label ?? 'Win'}
          target={target}
          onLoggedIn={() => {
            setLoginModalOpen(false)
            setLoggedIn(true)
            onHubLoginStateRef.current?.(true)
            void rescanNotebooks()
            void loadConversation()
          }}
          onClose={() => setLoginModalOpen(false)}
        />
      </div>
    )
  }
)
