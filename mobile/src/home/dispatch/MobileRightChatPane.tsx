import { useCallback, useEffect, useState } from 'react'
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
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import type {
  DispatchTask,
  DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { formatDispatchSubTabTitle } from '../../../../src/shared/dispatch/dispatch-window-sync'
import type { AgentReadResult } from '../../../../src/shared/agent-conversations/agent-conversation-contracts'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import { splitTaskGoalSegments } from '../../../../src/shared/dispatch/dispatch-task-goal-highlight'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { MobileHomeData } from '../use-mobile-home-data'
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
  onSelectWindowIndex: (index: number) => void
  onRemoveWindow?: (windowId: string) => void
  onRenameWindow?: (win: DispatchWindowRef, nextName: string) => void
  onAddWindow: () => void
  onFocusWindow: () => void
  onCollapse: () => void
  onNotice: (notice: { tone: 'ok' | 'warn'; text: string }) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(paneStyles)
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
    void loadMessages()
    const timer = setInterval(() => void loadMessages(), 4000)
    return () => clearInterval(timer)
  }, [loadMessages])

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
    <View style={styles.root}>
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
        <Pressable style={styles.iconBtn} onPress={props.onCollapse}>
          <PanelRightClose size={14} color={colors.textMuted} />
        </Pressable>
      </View>

      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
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
                        ? [styles.msgText, { color: colors.agentQuestion, fontWeight: '700' }]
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
                    onPress={() =>
                      returnMobileChatReplyToDispatchGemini(
                        sessionId,
                        msg.text,
                        props.activeWindow ?? undefined
                      )
                    }
                  >
                    <Undo2 size={14} color={colors.textMuted} />
                  </Pressable>
                </View>
              ) : null}
            </View>
          ))
        )}
      </ScrollView>

      <View style={styles.composer}>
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
    </View>
  )
}

const paneStyles = themedStyleSheet((colors) => ({
  root: { flex: 1, backgroundColor: colors.bgBase },
  accent: { height: 2, backgroundColor: '#26a69a', opacity: 0.7 },
  head: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    backgroundColor: colors.bgPanel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  tabs: { flex: 1 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 24,
    paddingHorizontal: 8,
    marginRight: 4,
    borderRadius: 6
  },
  pillActive: {
    backgroundColor: colors.bgBase,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  pillMain: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  renameInput: {
    minWidth: 72,
    maxWidth: 120,
    fontSize: 11,
    color: colors.textPrimary,
    paddingVertical: 0,
    paddingHorizontal: 2
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 11, fontWeight: '500', color: colors.textPrimary, maxWidth: 110 },
  iconBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  body: { flex: 1 },
  bodyContent: { padding: 10, gap: 8 },
  emptyText: { marginTop: 32, textAlign: 'center', fontSize: 12, color: colors.textMuted },
  bubble: {
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    gap: 4
  },
  userBubble: { alignSelf: 'flex-end', maxWidth: '86%', backgroundColor: colors.translucentFill },
  agentBubble: { alignSelf: 'flex-start', maxWidth: '94%', backgroundColor: colors.bgPanel },
  msgText: { fontSize: 13, lineHeight: 19, color: colors.textPrimary },
  actionRow: { flexDirection: 'row', alignItems: 'center', marginLeft: -4 },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  input: {
    flex: 1,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    color: colors.textPrimary,
    fontSize: 13
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sendDisabled: { opacity: 0.4 }
}))
