import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  PanelRightClose,
  Pencil,
  Plus,
  Send,
  Undo2,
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
import type { AgentReadResult } from '../../../../src/shared/agent-conversations/agent-conversation-contracts'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import { splitTaskGoalSegments } from '../../../../src/shared/dispatch/dispatch-task-goal-highlight'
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
import { mobileDispatchStatusDotColor } from './MobileDispatchTaskList'

type MsgItem = { id: string; role: 'user' | 'assistant'; text: string }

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
  useDispatchSentMarksVersion()
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null)
  const isVisible = props.visible ?? true
  const [messages, setMessages] = useState<MsgItem[]>([])
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [editingWinId, setEditingWinId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  const loadMessages = useCallback(async () => {
    const win = props.activeWindow
    if (!win) {
      setMessages([])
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
    const sid = await resolveMobileOrcaSessionId(client, win)
    setSessionId(sid)
    if (!sid) {
      setMessages([])
      return
    }
    const res = await client.sendRequest('agent.read', { id: sid, limit: 24 })
    if (res.ok && res.result) {
      const payload = res.result as AgentReadResult
      const next: MsgItem[] = []
      for (let idx = 0; idx < payload.entries.length; idx += 1) {
        const entry = payload.entries[idx]
        if (entry.kind === 'message' && (entry.role === 'user' || entry.role === 'assistant')) {
          const text = entry.text.trim()
          if (text.length > 0) {
            next.push({ id: `${sid}_${idx}`, role: entry.role, text })
          }
        }
      }
      setMessages(next)
    }
  }, [props.activeWindow, props.data])

  useEffect(() => {
    if (!isVisible) {
      return undefined
    }
    void loadMessages()
    const timer = setInterval(() => void loadMessages(), 2500)
    return () => clearInterval(timer)
  }, [isVisible, loadMessages])

  const lastMsgId = messages.at(-1)?.id ?? ''
  useEffect(() => {
    if (isVisible && messages.length > 0) {
      const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 60)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [isVisible, lastMsgId, messages.length])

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
          messages.map((msg) => (
            <View
              key={msg.id}
              style={[styles.bubble, msg.role === 'user' ? styles.userBubble : styles.agentBubble]}
            >
              {msg.role === 'user' ? (
                splitTaskGoalSegments(msg.text).map((seg, idx) => (
                  <Text
                    key={idx}
                    selectable
                    style={
                      seg.kind === 'goal'
                        ? [styles.msgText, { color: colors.statusAmberText, fontWeight: '700' }]
                        : styles.msgText
                    }
                  >
                    {seg.text}
                  </Text>
                ))
              ) : (
                <Text selectable style={styles.msgText}>
                  {msg.text}
                </Text>
              )}
              {msg.role === 'assistant' && sessionId ? (
                <View style={styles.actionRow}>
                  <Pressable
                    style={styles.iconBtn}
                    accessibilityLabel={t(
                      'dispatch.sendReplyBackToGeminiShort',
                      'Send back to Gemini'
                    )}
                    onPress={() => {
                      returnMobileChatReplyToDispatchGemini(
                        sessionId,
                        msg.text,
                        props.activeWindow ?? undefined
                      )
                      props.onSwitchToGemini?.()
                    }}
                  >
                    <Undo2 size={14} color={colors.textMuted} />
                  </Pressable>
                  {isMarkedReturnedToGemini(msg.text, msg.id) ? (
                    <Text style={styles.sentBadge}>✓ 已发回 Gemini</Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          ))
        )}
        {props.activeWindow?.status === 'working' ? (
          <Text style={styles.workingHint}>正在处理中…</Text>
        ) : null}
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
