import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Send, Sparkles } from 'lucide-react-native'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { chatPaneKeySessionId } from '../../../../src/shared/agent-session/view/chat-pane-address'
import { botItemQuestionLine, type BotItemDecision } from '../../../../src/shared/bots/bot-item-ask'
import type { BotItem } from '../../../../src/shared/bots/bot-items'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import type {
  DispatchTask,
  DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { buildAskGeminiForDecisionMessage } from '../../../../src/shared/dispatch/dispatch-return-sanitize'
import { filterDispatchBotNeedsYouItems } from '../../../../src/shared/dispatch/dispatch-window-sync'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { commentOnBotItem, readBotItems } from '../../bots/items/bot-item-operations'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers } from './mobile-dispatch-actions'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'

export function MobileDispatchNeedsYouDock(props: {
  data: MobileHomeData
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  geminiRef: React.RefObject<MobileDispatchGeminiHandle | null>
  onNotice: (notice: { tone: 'ok' | 'warn'; text: string }) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const botWindow =
    props.activeWindow?.kind === 'bot' && props.activeWindow.botId ? props.activeWindow : null

  const targetHostId = useMemo(() => {
    if (!botWindow) {
      return null
    }
    const resolved = resolveMobileDispatchHost(
      botWindow.hostRuntimeId,
      readMobileDispatchPeers(props.data),
      botWindow.hostLabel
    )
    return resolved.kind === 'unresolved' ? null : resolved.hostId
  }, [botWindow, props.data])

  const targetClient = useMemo(
    () =>
      targetHostId
        ? (props.data.allClients.find((entry) => entry.hostId === targetHostId)?.client ?? null)
        : null,
    [props.data.allClients, targetHostId]
  )

  const { pendingHint, botHomeSessionId } = useMemo(() => {
    if (!botWindow?.botId) {
      return { pendingHint: 0, botHomeSessionId: null as string | null }
    }
    let total = 0
    let homeSessionId: string | null = null
    for (const row of props.data.runningBotRows) {
      if (row.kind !== 'bot' || row.bot?.id !== botWindow.botId) {
        continue
      }
      if (targetHostId && row.pairedHostId && row.pairedHostId !== targetHostId) {
        continue
      }
      total += row.pendingItemCount ?? 0
      if (!homeSessionId && row.bot.chatSessionId) {
        homeSessionId = row.bot.chatSessionId
      }
    }
    return { pendingHint: total, botHomeSessionId: homeSessionId }
  }, [botWindow?.botId, props.data.runningBotRows, targetHostId])

  const [items, setItems] = useState<BotItem[]>([])
  const [selectedUid, setSelectedUid] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [customReply, setCustomReply] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const reqSeqRef = useRef(0)

  const sessionId =
    botWindow?.orcaSessionId ??
    botWindow?.botSessionId ??
    (botWindow?.paneKey ? chatPaneKeySessionId(botWindow.paneKey) : null) ??
    botHomeSessionId
  const botId = botWindow?.botId ?? null

  const refresh = useCallback(async () => {
    const seq = ++reqSeqRef.current
    if (!targetClient || !botId) {
      setItems([])
      return
    }
    const res = await readBotItems(targetClient, botId, { needsYouOnly: true })
    if (reqSeqRef.current !== seq || res.kind !== 'read') {
      return
    }
    setItems(filterDispatchBotNeedsYouItems(res.value.items, { sessionId, botHomeSessionId }))
  }, [botHomeSessionId, botId, sessionId, targetClient])

  useEffect(() => {
    setItems([])
    setSelectedUid(null)
  }, [botId, sessionId, targetHostId])

  useEffect(() => {
    void refresh()
    if (!targetClient || !botId) {
      return undefined
    }
    const timer = setInterval(() => void refresh(), 8000)
    return () => clearInterval(timer)
  }, [botId, pendingHint, refresh, targetClient])

  const activeItem = items.find((item) => item.uid === selectedUid) ?? items[0] ?? null
  const activeKey = activeItem ? `${activeItem.uid}:${activeItem.question?.eventId ?? ''}` : ''

  useEffect(() => {
    setCollapsed(false)
    setPicks({})
    setCustomReply('')
  }, [activeKey])

  if (!botWindow || !targetClient || !activeItem) {
    return null
  }

  const botName = botWindow.botName || 'Bot'
  const decisions: readonly BotItemDecision[] = activeItem.question?.decisions ?? []
  const questionText = activeItem.question?.text?.trim() || activeItem.question?.gist?.trim() || ''

  const submitAnswer = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || submitting) {
      return
    }
    setSubmitting(true)
    const outcome = await commentOnBotItem(targetClient, activeItem.uid, trimmed, {
      requestId: createNonSecureContextUuid(),
      questionId: activeItem.question?.eventId
    })
    setSubmitting(false)
    if (outcome.kind === 'done' || outcome.kind === 'unknown') {
      setCustomReply('')
      setPicks({})
      setItems((prev) => prev.filter((item) => item.uid !== activeItem.uid))
      props.onNotice({ tone: 'ok', text: `已提交确认给「${botName}」，Bot 将继续执行` })
      void refresh()
    } else {
      props.onNotice({
        tone: 'warn',
        text: outcome.kind === 'refused' ? outcome.message : '提交确认失败，请检查连接后重试'
      })
    }
  }

  const handleOptionPress = (decIdx: number, label: string) => {
    if (decisions.length <= 1) {
      void submitAnswer(label)
      return
    }
    const nextPicks = { ...picks, [decIdx]: label }
    setPicks(nextPicks)
    if (decisions.every((_, idx) => Boolean(nextPicks[idx]))) {
      const formatted = decisions
        .map((dec, idx) => `${botItemQuestionLine(dec.question)} → ${nextPicks[idx]}`)
        .join('\n')
      void submitAnswer(formatted)
    }
  }

  const handleAskGemini = () => {
    const prompt = buildAskGeminiForDecisionMessage({
      botName,
      title: activeItem.title,
      questionText,
      decisions
    })
    void props.geminiRef.current?.fillInput(prompt).then((res) => {
      if (res?.ok) {
        setCollapsed(true)
        props.onNotice({ tone: 'ok', text: '已填入下方 Gemini 输入框，点发送让 Gemini 帮你决定' })
      } else if (res?.usedClipboard) {
        props.onNotice({ tone: 'warn', text: '未能自动填入，已复制到剪贴板，粘贴给 Gemini 即可' })
      }
    })
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={[styles.dot, { backgroundColor: colors.agentQuestion }]} />
        <Text style={[styles.badge, { color: colors.agentQuestion }]}>需要你</Text>
        {items.length > 1 ? (
          <View style={styles.pager}>
            {items.map((item, idx) => (
              <Pressable
                key={item.uid}
                onPress={() => setSelectedUid(item.uid)}
                style={[styles.pageChip, item.uid === activeItem.uid && styles.pageChipOn]}
              >
                <Text style={styles.pageText}>{idx + 1}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <Text style={styles.title} numberOfLines={1}>
          {activeItem.title}
        </Text>
        <Pressable style={styles.askBtn} onPress={handleAskGemini}>
          <Sparkles size={11} color={colors.textPrimary} />
          <Text style={styles.askText}>问 Gemini</Text>
        </Pressable>
        <Pressable hitSlop={8} onPress={() => setCollapsed((prev) => !prev)}>
          {collapsed ? (
            <ChevronDown size={15} color={colors.textMuted} />
          ) : (
            <ChevronUp size={15} color={colors.textMuted} />
          )}
        </Pressable>
      </View>

      {!collapsed ? (
        <ScrollView style={styles.body} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {decisions.length > 0 ? (
            decisions.map((dec, decIdx) => (
              <View key={dec.question} style={styles.decisionBlock}>
                <Text style={styles.prompt}>
                  {decisions.length > 1 ? `${decIdx + 1}. ${dec.question}` : dec.question}
                </Text>
                <View style={styles.optionsWrap}>
                  {dec.replies.map((opt) => {
                    const picked = picks[decIdx] === opt.label
                    return (
                      <Pressable
                        key={opt.label}
                        disabled={submitting}
                        onPress={() => handleOptionPress(decIdx, opt.label)}
                        style={[
                          styles.optionBtn,
                          opt.recommended && styles.optionRec,
                          picked && styles.optionPicked
                        ]}
                      >
                        <View style={styles.optionHead}>
                          <Text style={styles.optionLabel}>{opt.label}</Text>
                          {opt.recommended ? <Text style={styles.recTag}>推荐</Text> : null}
                        </View>
                        {opt.detail ? (
                          <Text style={styles.optionDetail} numberOfLines={2}>
                            {opt.detail}
                          </Text>
                        ) : null}
                      </Pressable>
                    )
                  })}
                </View>
              </View>
            ))
          ) : questionText ? (
            <Text style={styles.questionText}>{questionText}</Text>
          ) : null}

          <View style={styles.replyRow}>
            <TextInput
              value={customReply}
              onChangeText={setCustomReply}
              placeholder="输入决定或粘贴 Gemini 建议…"
              placeholderTextColor={colors.textMuted}
              returnKeyType="send"
              onSubmitEditing={() => void submitAnswer(customReply)}
              style={styles.replyInput}
            />
            <Pressable
              disabled={submitting || !customReply.trim()}
              onPress={() => void submitAnswer(customReply)}
              style={[
                styles.sendBtn,
                (!customReply.trim() || submitting) && styles.sendBtnDisabled
              ]}
            >
              <Send size={12} color={colors.bgBase} />
              <Text style={styles.sendText}>确认</Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  root: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  badge: { fontSize: 11, fontWeight: '700' },
  pager: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  pageChip: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 },
  pageChipOn: { backgroundColor: colors.translucentFill },
  pageText: { fontSize: 10, fontWeight: '600', color: colors.textPrimary },
  title: { flex: 1, fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  askBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  askText: { fontSize: 11, fontWeight: '600', color: colors.textPrimary },
  body: { maxHeight: 190 },
  decisionBlock: { gap: 6, marginBottom: 8 },
  prompt: { fontSize: 12, fontWeight: '500', color: colors.textPrimary, lineHeight: 17 },
  optionsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  optionBtn: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2
  },
  optionRec: { borderColor: colors.agentQuestion },
  optionPicked: { backgroundColor: colors.translucentFill },
  optionHead: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  optionLabel: { fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  recTag: { fontSize: 10, fontWeight: '600', color: colors.agentQuestion },
  optionDetail: { fontSize: 10, color: colors.textMuted, maxWidth: 240 },
  questionText: { fontSize: 12, color: colors.textMuted, lineHeight: 17, marginBottom: 8 },
  replyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 2 },
  replyInput: {
    flex: 1,
    height: 32,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    paddingHorizontal: 8,
    fontSize: 12,
    color: colors.textPrimary
  },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 7,
    backgroundColor: colors.textPrimary
  },
  sendBtnDisabled: { opacity: 0.4 },
  sendText: { fontSize: 11, fontWeight: '600', color: colors.bgBase }
}))
