import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  PanelRightClose,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  X
} from 'lucide-react-native'
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View
} from 'react-native'
import type {
  DispatchTask,
  DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { formatDispatchSubTabTitle } from '../../../../src/shared/dispatch/dispatch-window-sync'
import {
  AGENT_READ_MAX_LIMIT,
  type AgentReadResult,
  type AgentShowResult
} from '../../../../src/shared/agent-conversations/agent-conversation-contracts'
import {
  parseDispatchAgentRead,
  type DispatchChatAlertItem,
  type DispatchChatLiveStatus,
  type DispatchChatMessageItem
} from '../../../../src/shared/dispatch/dispatch-chat-read'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import {
  isMarkedReturnedToGemini,
  useDispatchSentMarksVersion
} from '../../../../src/shared/dispatch/dispatch-sent-marks'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { MobileHomeData } from '../use-mobile-home-data'
import { mobileRightChatPaneStyles as paneStyles } from './mobile-dispatch-tab-styles'
import {
  readMobileDispatchPeers,
  resolveMobileOrcaSessionId,
  sendToMobileDispatchWindow
} from './mobile-dispatch-actions'
import { returnMobileChatReplyToDispatchGemini } from './mobile-dispatch-return-bridge'
import { MobileRightChatFooter } from './MobileRightChatFooter'
import { MobileRightChatMessageCard } from './MobileCollapsedSentRow'
import { mobileDispatchStatusDotColor } from './MobileDispatchTaskList'

export function MobileRightChatPane(props: {
  data: MobileHomeData
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  visible?: boolean
  bottomInset?: number
  hideCollapse?: boolean
  onSelectWindowIndex: (index: number) => void
  onRemoveWindow?: (windowId: string) => void
  onRenameWindow?: (win: DispatchWindowRef, nextName: string) => void
  onAddWindow: () => void
  onFocusWindow: () => void
  onCollapse: () => void
  onSwitchToGemini?: () => void
  onNotice: (notice: { tone: 'ok' | 'warn'; text: string }) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(paneStyles)
  const marksVersion = useDispatchSentMarksVersion()
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null)
  const sidCacheRef = useRef(new Map<string, string>())
  const isVisible = props.visible ?? true
  const [messages, setMessages] = useState<DispatchChatMessageItem[]>([])
  const [alerts, setAlerts] = useState<DispatchChatAlertItem[]>([])
  const [liveStatus, setLiveStatus] = useState<DispatchChatLiveStatus>('idle')
  const [activityDetail, setActivityDetail] = useState<string | null>(null)
  const [tailDigest, setTailDigest] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [editingWinId, setEditingWinId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})

  const loadMessages = useCallback(
    async (manual = false) => {
      const win = props.activeWindow
      if (!win) {
        setMessages([])
        setAlerts([])
        setSessionId(null)
        return
      }
      const route = resolveMobileDispatchHost(
        win.hostRuntimeId,
        readMobileDispatchPeers(props.data),
        win.hostLabel
      )
      if (route.kind === 'unresolved') {
        return
      }
      const client = props.data.allClients.find((c) => c.hostId === route.hostId)?.client
      if (!client) {
        return
      }
      if (manual) {
        setRefreshing(true)
      }
      try {
        const cachedSid = win.orcaSessionId ?? sidCacheRef.current.get(win.id) ?? null
        const sid = cachedSid ?? (await resolveMobileOrcaSessionId(client, win))
        if (sid) {
          sidCacheRef.current.set(win.id, sid)
        }
        setSessionId(sid)
        if (!sid) {
          setMessages([])
          setAlerts([])
          return
        }
        const res = await client.sendRequest('agent.read', {
          id: sid,
          limit: AGENT_READ_MAX_LIMIT
        })
        if (res.ok && res.result) {
          const payload = res.result as AgentReadResult
          const parsed = parseDispatchAgentRead(sid, payload, win.status)
          let nextMsgs = parsed.messages
          if (nextMsgs.length === 0 && payload.limited) {
            const shown = await client.sendRequest('agent.show', { id: sid })
            if (shown.ok && shown.result) {
              const showPayload = shown.result as AgentShowResult
              const lastReply = showPayload.places?.find((p) =>
                p.lastAssistantMessage?.trim()
              )?.lastAssistantMessage
              if (lastReply?.trim()) {
                nextMsgs = [{ id: `${sid}_fallback_0`, role: 'assistant', text: lastReply.trim() }]
              }
            }
          }
          setMessages(nextMsgs)
          setAlerts(parsed.alerts)
          setLiveStatus(parsed.liveStatus)
          setActivityDetail(parsed.activityDetail)
          setTailDigest(parsed.tailDigest)
          setLastSyncedAt(Date.now())
        }
      } finally {
        if (manual) {
          setRefreshing(false)
        }
      }
    },
    [props.activeWindow, props.data]
  )

  useEffect(() => {
    if (!isVisible) {
      return undefined
    }
    void loadMessages()
    const timer = setInterval(() => void loadMessages(), 2500)
    return () => clearInterval(timer)
  }, [isVisible, loadMessages])

  useEffect(() => {
    if (isVisible && (messages.length > 0 || alerts.length > 0)) {
      const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 60)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [alerts.length, isVisible, messages.length, tailDigest])

  const handleSend = async () => {
    const text = draft.trim()
    if (!text || !props.activeWindow || sending) {
      return
    }
    setSending(true)
    const res = await sendToMobileDispatchWindow(props.data, props.activeWindow, text)
    if (res.ok) {
      setDraft('')
      void loadMessages()
    } else {
      props.onNotice({ tone: 'warn', text: res.note })
    }
    setSending(false)
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 96 : 0}
    >
      <View style={styles.accent} />
      <View style={styles.head}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs}>
          {props.activeTask?.windows.map((win, idx) => {
            const active = idx === props.activeTask?.activeWindowIndex
            const label =
              formatDispatchSubTabTitle(win) ||
              t('dispatch.tabFallback', 'Tab {{index}}', { index: idx + 1 })
            const isEditing = editingWinId === win.id
            const commitRename = () => {
              const trimmed = renameDraft.trim()
              setEditingWinId(null)
              if (trimmed && trimmed !== label) {
                props.onRenameWindow?.(win, trimmed)
              }
            }
            return (
              <View key={win.id} style={[styles.pill, active && styles.pillActive]}>
                {isEditing ? (
                  <>
                    <TextInput
                      autoFocus
                      value={renameDraft}
                      onChangeText={setRenameDraft}
                      onSubmitEditing={commitRename}
                      returnKeyType="done"
                      style={styles.renameInput}
                    />
                    <Pressable hitSlop={6} onPress={commitRename}>
                      <Check size={12} color={colors.agentDone} />
                    </Pressable>
                    <Pressable hitSlop={6} onPress={() => setEditingWinId(null)}>
                      <X size={11} color={colors.textMuted} />
                    </Pressable>
                  </>
                ) : (
                  <>
                    <Pressable
                      style={styles.pillMain}
                      onPress={() => props.onSelectWindowIndex(idx)}
                    >
                      <View
                        style={[
                          styles.dot,
                          { backgroundColor: mobileDispatchStatusDotColor(win.status, colors) }
                        ]}
                      />
                      <Text style={styles.pillText} numberOfLines={1}>
                        {label}
                      </Text>
                    </Pressable>
                    {active && props.onRenameWindow ? (
                      <Pressable
                        hitSlop={6}
                        onPress={() => {
                          setRenameDraft(label)
                          setEditingWinId(win.id)
                        }}
                      >
                        <Pencil size={10} color={colors.textMuted} />
                      </Pressable>
                    ) : null}
                    {active && props.onRemoveWindow ? (
                      <Pressable hitSlop={6} onPress={() => props.onRemoveWindow?.(win.id)}>
                        <X size={11} color={colors.textMuted} />
                      </Pressable>
                    ) : null}
                  </>
                )}
              </View>
            )
          })}
          <Pressable style={styles.iconBtn} onPress={props.onAddWindow}>
            <Plus size={14} color={colors.textMuted} />
          </Pressable>
        </ScrollView>
        <Pressable
          style={styles.iconBtn}
          disabled={!props.activeWindow || refreshing}
          accessibilityLabel={t('dispatch.refreshChatPane', 'Refresh chat')}
          onPress={() => void loadMessages(true)}
        >
          <RefreshCw size={13} color={refreshing ? colors.agentWorking : colors.textMuted} />
        </Pressable>
        <Pressable
          style={styles.iconBtn}
          disabled={!props.activeWindow}
          onPress={props.onFocusWindow}
        >
          <ArrowUpRight size={14} color={colors.textMuted} />
        </Pressable>
        {!props.hideCollapse ? (
          <Pressable style={styles.iconBtn} onPress={props.onCollapse}>
            <PanelRightClose size={14} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
      >
        {messages.length === 0 ? (
          <Text style={styles.emptyText}>
            {sessionId
              ? t('dispatch.loadingChatPane', 'Loading chat window…')
              : t('dispatch.splitEmptyTitle', 'Chat window not started yet')}
          </Text>
        ) : (
          (() => {
            let lastReturnedIdx = -1
            for (let i = messages.length - 1; i >= 0; i -= 1) {
              const m = messages[i]
              if (m.role === 'assistant' && isMarkedReturnedToGemini(m.text, null, marksVersion)) {
                lastReturnedIdx = i
                break
              }
            }
            return messages.map((msg, idx) => (
              <MobileRightChatMessageCard
                key={msg.id}
                msg={msg}
                sessionId={sessionId}
                isReturned={
                  msg.role === 'assistant' && isMarkedReturnedToGemini(msg.text, null, marksVersion)
                }
                isArchived={idx < lastReturnedIdx}
                isExpanded={Boolean(expandedIds[msg.id])}
                returnLabel={t('dispatch.sendReplyBackToGeminiShort', 'Send back to Gemini')}
                onToggleExpand={(next) => setExpandedIds((prev) => ({ ...prev, [msg.id]: next }))}
                onReturn={() => {
                  returnMobileChatReplyToDispatchGemini(
                    sessionId,
                    msg.text,
                    props.activeWindow ?? undefined
                  )
                  props.onSwitchToGemini?.()
                }}
              />
            ))
          })()
        )}
        <MobileRightChatFooter
          sessionId={sessionId}
          alerts={alerts}
          liveStatus={liveStatus}
          activityDetail={activityDetail}
          lastSyncedAt={lastSyncedAt}
        />
      </ScrollView>

      <View
        style={[
          styles.composer,
          props.bottomInset ? { paddingBottom: Math.max(8, props.bottomInset * 0.15) } : null
        ]}
      >
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder={t('dispatch.splitInputPlaceholder', 'Send to bound chat…')}
          placeholderTextColor={colors.textMuted}
          onSubmitEditing={() => void handleSend()}
        />
        <Pressable
          style={[styles.sendBtn, (!draft.trim() || sending) && styles.sendDisabled]}
          disabled={!draft.trim() || sending}
          onPress={() => void handleSend()}
        >
          <Send size={14} color={colors.bgBase} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  )
}
