import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentRef
} from 'react'
import { Globe, Plus, RefreshCw, Send } from 'lucide-react-native'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import {
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl
} from '../../../../src/shared/dispatch/dispatch-model'
import type {
  GeminiHubConversationResult,
  GeminiHubMessage,
  GeminiHubScanResult,
  GeminiHubSendResult
} from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { applyScannedMobileDispatchNotebooks } from './mobile-dispatch-store'
import { mobileRemoteGeminiStyles as stylesSheet } from './mobile-remote-gemini-styles'
import { MobileRemoteGeminiLoginModal } from './MobileRemoteGeminiLoginModal'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'

type Props = {
  hubHost: { hostId: string; label: string; client: RpcClient } | null
  targetUrl: string
  notebookLabel: string | null
  visible: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (url: string, title: string) => void
  onSwitchToLocal: () => void
  onNotice?: (notice: { tone: 'ok' | 'warn'; text: string }) => void
}

export const MobileRemoteGeminiPane = React.forwardRef<MobileDispatchGeminiHandle, Props>(
  function MobileRemoteGeminiPane(props, ref) {
    const t = useMobileTranslation()
    const colors = useMobileColors()
    const styles = useThemedStyles(stylesSheet)
    const {
      hubHost,
      targetUrl,
      notebookLabel,
      visible,
      onActionFromGemini,
      onConversationUrlChange,
      onSwitchToLocal,
      onNotice
    } = props
    const inputRef = useRef<ComponentRef<typeof TextInput> | null>(null)
    const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null)
    const currentUrlRef = useRef(targetUrl || DEFAULT_GEMINI_URL)
    const currentTitleRef = useRef(notebookLabel || 'Google Gemini')
    const [messages, setMessages] = useState<GeminiHubMessage[]>([])
    const [draft, setDraft] = useState('')
    const [loggedIn, setLoggedIn] = useState<boolean | null>(null)
    const [loading, setLoading] = useState(false)
    const [sending, setSending] = useState(false)
    const [errorText, setErrorText] = useState<string | null>(null)
    const [loginModalOpen, setLoginModalOpen] = useState(false)

    const loadConversation = useCallback(
      async (urlOverride?: string, nbOverride?: string) => {
        if (!hubHost) {
          return
        }
        setLoading(true)
        setErrorText(null)
        const nextUrl = urlOverride ?? currentUrlRef.current
        const convUrl = isGeminiSpecificUrl(nextUrl) ? nextUrl : undefined
        const nbName = !convUrl ? (nbOverride ?? notebookLabel ?? undefined) : undefined
        try {
          const res = await hubHost.client.sendRequest('dispatch.geminiReadConversation', {
            conversationUrl: convUrl,
            notebookName: nbName
          })
          if (res.ok && res.result) {
            const payload = res.result as GeminiHubConversationResult
            setLoggedIn(payload.loggedIn)
            setMessages(Array.isArray(payload.messages) ? payload.messages : [])
            if (payload.conversationUrl && isGeminiSpecificUrl(payload.conversationUrl)) {
              currentUrlRef.current = payload.conversationUrl
              currentTitleRef.current = payload.title || currentTitleRef.current
            }
          } else if (!res.ok) {
            setErrorText(
              res.error?.message || t('dispatch.hubLoadFailed', 'Failed to load remote Gemini.')
            )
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
      [hubHost, notebookLabel, t]
    )

    useEffect(() => {
      if (hubHost) {
        currentUrlRef.current = targetUrl || DEFAULT_GEMINI_URL
        void loadConversation(targetUrl, notebookLabel ?? undefined)
      }
    }, [hubHost?.hostId, targetUrl, notebookLabel, loadConversation])

    const handleSend = useCallback(async () => {
      const text = draft.trim()
      if (!text || !hubHost || sending) {
        return
      }
      setSending(true)
      setErrorText(null)
      setDraft('')
      setMessages((prev) => [...prev, { id: `local_${Date.now()}`, role: 'user', text }])
      const convUrl = isGeminiSpecificUrl(currentUrlRef.current) ? currentUrlRef.current : undefined
      const nbName = !convUrl ? (notebookLabel ?? undefined) : undefined
      try {
        const res = await hubHost.client.sendRequest('dispatch.geminiSendMessage', {
          text,
          conversationUrl: convUrl,
          notebookName: nbName
        })
        if (res.ok && res.result) {
          const payload = res.result as GeminiHubSendResult
          setLoggedIn(payload.loggedIn)
          setMessages(Array.isArray(payload.messages) ? payload.messages : [])
          if (payload.conversationUrl && isGeminiSpecificUrl(payload.conversationUrl)) {
            currentUrlRef.current = payload.conversationUrl
            currentTitleRef.current = payload.title || currentTitleRef.current
            onConversationUrlChange(payload.conversationUrl, currentTitleRef.current)
          }
          if (!payload.ok) {
            setDraft(text)
            setErrorText(
              payload.reason || t('dispatch.hubSendFailed', 'Failed to send to remote Gemini.')
            )
          }
        } else if (!res.ok) {
          setDraft(text)
          setErrorText(
            res.error?.message || t('dispatch.hubSendFailed', 'Failed to send to remote Gemini.')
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
    }, [draft, hubHost, notebookLabel, onConversationUrlChange, sending, t])

    const rescanNotebooks = useCallback(() => {
      if (!hubHost) {
        return
      }
      void hubHost.client
        .sendRequest('dispatch.geminiScanNotebooks', { forceOpenMenu: true })
        .then((res) => {
          if (res.ok && res.result) {
            const payload = res.result as GeminiHubScanResult
            if (Array.isArray(payload.notebooks) && payload.notebooks.length > 0) {
              applyScannedMobileDispatchNotebooks(payload.notebooks)
              onNotice?.({
                tone: 'ok',
                text: t(
                  'dispatch.hubNotebooksSynced',
                  'Synced {{count}} notebook(s) from {{host}}',
                  {
                    count: payload.notebooks.length,
                    host: hubHost.label
                  }
                )
              })
            } else if (!payload.loggedIn) {
              setLoggedIn(false)
            }
          }
        })
        .catch(() => undefined)
    }, [hubHost, onNotice, t])

    useImperativeHandle(
      ref,
      () => ({
        fillInput: async (text: string) => {
          setDraft(text)
          setTimeout(() => inputRef.current?.focus(), 60)
          return { ok: true, usedClipboard: false }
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
      <View style={[styles.container, !visible && styles.hidden]}>
        <View style={styles.toolbar}>
          <View
            style={[
              styles.dot,
              {
                backgroundColor:
                  hubHost && loggedIn !== false ? colors.statusGreen : colors.textMuted
              }
            ]}
          />
          <Text style={styles.hostText} numberOfLines={1}>
            {hubHost
              ? t('dispatch.hubSharingLabel', 'Using {{host}} Gemini', { host: hubHost.label })
              : t('dispatch.hubWaitingHost', 'Waiting for Windows host…')}
          </Text>
          {notebookLabel ? (
            <Text style={styles.nbBadge} numberOfLines={1}>
              {notebookLabel}
            </Text>
          ) : null}
          <Pressable
            style={styles.iconBtn}
            disabled={!hubHost || loading}
            onPress={() => void loadConversation()}
          >
            <RefreshCw size={15} color={colors.textMuted} />
          </Pressable>
          <Pressable style={styles.iconBtn} onPress={onSwitchToLocal}>
            <Globe size={15} color={colors.textMuted} />
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
          keyboardShouldPersistTaps="handled"
        >
          {!hubHost ? (
            <Text style={styles.centerNote}>
              {t('dispatch.hubWaitingHost', 'Waiting for Windows host…')}
            </Text>
          ) : loggedIn === false ? (
            <View style={styles.warnCard}>
              <Text style={styles.warnText}>
                {t(
                  'dispatch.hubNotLoggedInHint',
                  'Remote {{host}} is not signed into Gemini yet. Sign in once on that Windows Orca Dispatch page and all devices can share it.',
                  { host: hubHost.label }
                )}
              </Text>
              <View style={styles.actionRow}>
                <Pressable style={styles.primaryPill} onPress={() => setLoginModalOpen(true)}>
                  <Text style={styles.primaryPillText}>
                    {t('dispatch.remoteLoginBtn', 'Remote sign in to {{host}}', {
                      host: hubHost.label
                    })}
                  </Text>
                </Pressable>
                <Pressable style={styles.outlinePill} onPress={onSwitchToLocal}>
                  <Text style={styles.outlinePillText}>
                    {t('dispatch.useLocalLoggedInWeb', 'Use local web')}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : messages.length === 0 ? (
            <Text style={styles.centerNote}>
              {loading
                ? t('dispatch.hubLoading', 'Loading conversation from Windows…')
                : t('dispatch.hubEmptyChat', 'Send a message below to chat via remote Gemini.')}
            </Text>
          ) : (
            messages.map((msg) => (
              <View
                key={msg.id}
                style={[
                  styles.bubble,
                  msg.role === 'user' ? styles.userBubble : styles.modelBubble
                ]}
              >
                <Text selectable style={styles.msgText}>
                  {msg.text}
                </Text>
                {msg.role === 'model' ? (
                  <View style={styles.actionRow}>
                    <Pressable
                      style={styles.primaryPill}
                      onPress={() => onActionFromGemini('send-bound', msg.text)}
                    >
                      <Send size={12} color={colors.bgBase} />
                      <Text style={styles.primaryPillText}>
                        {t('dispatch.sendToBound', 'Send to bound')}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={styles.outlinePill}
                      onPress={() => onActionFromGemini('new-tab', msg.text)}
                    >
                      <Plus size={12} color={colors.textPrimary} />
                      <Text style={styles.outlinePillText}>
                        {t('dispatch.newTabDispatch', 'New tab dispatch')}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ))
          )}
          {sending ? (
            <Text style={styles.thinkingText}>
              {t('dispatch.hubThinking', 'Gemini on Windows is thinking…')}
            </Text>
          ) : null}
          {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
        </ScrollView>

        <View style={styles.composer}>
          <TextInput
            ref={inputRef}
            style={styles.input}
            multiline
            value={draft}
            editable={Boolean(hubHost) && loggedIn !== false}
            onChangeText={setDraft}
            placeholder={t('dispatch.hubInputPlaceholder', 'Chat with remote Gemini…')}
            placeholderTextColor={colors.textMuted}
          />
          <Pressable
            style={[
              styles.sendBtn,
              (!hubHost || loggedIn === false || sending || !draft.trim()) && styles.sendDisabled
            ]}
            disabled={!hubHost || loggedIn === false || sending || !draft.trim()}
            onPress={() => void handleSend()}
          >
            <Send size={16} color={colors.bgBase} />
          </Pressable>
        </View>
        <MobileRemoteGeminiLoginModal
          visible={loginModalOpen}
          hostLabel={hubHost?.label ?? 'Win'}
          client={hubHost?.client ?? null}
          onLoggedIn={() => {
            setLoginModalOpen(false)
            setLoggedIn(true)
            rescanNotebooks()
            void loadConversation()
          }}
          onClose={() => setLoginModalOpen(false)}
        />
      </View>
    )
  }
)
