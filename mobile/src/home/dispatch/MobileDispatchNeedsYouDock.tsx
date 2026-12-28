import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  Send,
  Sparkles,
  X
} from 'lucide-react-native'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { chatPaneKeySessionId } from '../../../../src/shared/agent-session/view/chat-pane-address'
import { botItemQuestionLine, type BotItemDecision } from '../../../../src/shared/bots/bot-item-ask'
import type { BotItem } from '../../../../src/shared/bots/bot-items'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import type {
  DispatchTask,
  DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  buildApprovalSyncToGeminiMessage,
  buildAskGeminiForDecisionMessage,
  consumeDispatchApprovalDecision,
  recordDispatchApprovalDecision
} from '../../../../src/shared/dispatch/dispatch-return-sanitize'
import { filterDispatchBotNeedsYouItems } from '../../../../src/shared/dispatch/dispatch-window-sync'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { commentOnBotItem, readBotItems } from '../../bots/items/bot-item-operations'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers, readMobileDispatchWindowResult } from './mobile-dispatch-actions'
import {
  mobileDispatchNeedsYouStyles as stylesSheet,
  setActiveMobileNeedsYou
} from './mobile-dispatch-needs-you-state'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'

export function MobileDispatchNeedsYouDock(props: {
  data: MobileHomeData
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  geminiRef: React.RefObject<MobileDispatchGeminiHandle | null>
  onSwitchToGemini?: () => void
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
  const [recentApproval, setRecentApproval] = useState<{ title: string; decision: string } | null>(
    null
  )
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
    setRecentApproval(null)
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

  useEffect(() => {
    if (!botId || !targetClient) {
      return undefined
    }
    setActiveMobileNeedsYou(
      botId,
      sessionId,
      activeItem
        ? {
            client: targetClient,
            taskId: props.activeTask?.id ?? null,
            sessionId,
            botName: botWindow?.botName || 'Bot',
            itemUid: activeItem.uid,
            itemTitle: activeItem.title,
            questionId: activeItem.question?.eventId
          }
        : null
    )
    return () => setActiveMobileNeedsYou(botId, sessionId, null)
  }, [activeItem, botId, botWindow?.botName, props.activeTask?.id, sessionId, targetClient])

  if (!botWindow || !targetClient) {
    return null
  }
  const botName = botWindow.botName || 'Bot'
  if (!activeItem) {
    if (!recentApproval) {
      return null
    }
    return (
      <View style={[styles.root, styles.header]}>
        <CheckCircle2 size={13} color={colors.textPrimary} />
        <Text style={styles.title} numberOfLines={1}>
          {`已确认「${recentApproval.title}」→ ${recentApproval.decision}`}
        </Text>
        <Pressable
          style={styles.askBtn}
          onPress={() => {
            const approved = recentApproval
            setRecentApproval(null)
            consumeDispatchApprovalDecision({ taskId: props.activeTask?.id ?? null, sessionId })
            void readMobileDispatchWindowResult(props.data, botWindow, { markReturned: true })
              .catch(() => '')
              .then(async (summary) => {
                const msg = buildApprovalSyncToGeminiMessage({
                  botName,
                  title: approved.title,
                  decision: approved.decision,
                  resultSummary: summary.trim() || null
                })
                const res = await props.geminiRef.current?.fillInput(msg)
                props.onSwitchToGemini?.()
                props.onNotice({
                  tone: res?.ok ? 'ok' : 'warn',
                  text: res?.ok
                    ? '已把本次确认与最新执行情况同步填入 Gemini，点发送即可推进下一步'
                    : '未能自动填入，已复制到剪贴板'
                })
              })
          }}
        >
          <CornerUpLeft size={11} color={colors.textPrimary} />
          <Text style={styles.askText}>同步给 Gemini</Text>
        </Pressable>
        <Pressable hitSlop={8} onPress={() => setRecentApproval(null)}>
          <X size={14} color={colors.textMuted} />
        </Pressable>
      </View>
    )
  }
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
      recordDispatchApprovalDecision({
        taskId: props.activeTask?.id ?? null,
        sessionId,
        botName,
        title: activeItem.title,
        decision: trimmed
      })
      setRecentApproval({ title: activeItem.title, decision: trimmed })
      props.onNotice({
        tone: 'ok',
        text: `已提交确认给「${botName}」，点填回结果会自动带入本次决策`
      })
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
      props.onSwitchToGemini?.()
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
