import { useCallback, useRef, useState } from 'react'
import { AppState, Pressable, Text, TextInput, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { MessageCircleMore } from 'lucide-react-native'
import { botChangeConcerns, readBotChangeScope } from '../../../../src/shared/bots/bot-change-scope'
import { botItemPaneKey } from '../../../../src/shared/bots/bot-notification-pane-keys'
import {
  BOT_ITEM_LIMITS,
  isBotItemSnoozed,
  type BotItem
} from '../../../../src/shared/bots/bot-items'
import { botItemAnswersText } from '../../../../src/shared/bots/bot-item-answer-lines'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { botHomeWorktreeId, hostBotsKey } from '../../bots/core/host-bots-read'
import { botPlaceClient } from '../../bots/chats/use-open-bot-home'
import { usePhoneBotItems } from '../../bots/items/use-phone-bot-items'
import { commentOnBotItem, readBotItem } from '../../bots/items/bot-item-operations'
import { botItemWriteFailure } from '../../bots/items/use-bot-item-moves'
import { useOpenMobileSession } from '../../session/use-open-mobile-session'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { subscribeSharedClientEvents } from '../../transport/connection/shared-client-events'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { RunningViewProps } from './MobileHomeRunningTab'
import { runningDeviceStyles } from './mobile-running-device-styles'
import { formatMobileRelativeTime } from './mobile-codex-project-activity'

type BotRow = Extract<HomeBotRow, { kind: 'bot' }>
type Props = Pick<RunningViewProps, 'clients' | 'now'> & { row: BotRow; onOpen: () => void }

export function RunningPendingItems({ row, clients, now, onOpen }: Props) {
  const t = useMobileTranslation()

  const s = useThemedStyles(runningDeviceStyles)
  const navigate = useOpenMobileSession()
  const paired = clients.find((entry) => entry.hostId === row.pairedHostId)?.client
  const client = paired ? botPlaceClient(paired, row) : null
  const [reads, setReads] = useState(0)
  const [focused, setFocused] = useState(false)
  const refresh = useCallback(() => setReads((value) => value + 1), [])
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      const foreground = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          refresh()
        }
      })
      const unsubscribe =
        paired &&
        subscribeSharedClientEvents(paired, (event) => {
          if (
            event.type === 'ready' ||
            (event.type === 'botsChanged' &&
              botChangeConcerns(readBotChangeScope(event), { botId: row.bot.id, kinds: ['items'] }))
          ) {
            refresh()
          }
        })
      return () => {
        unsubscribe?.()
        foreground.remove()
        setFocused(false)
      }
    }, [paired, refresh, row.bot.id])
  )
  const items = usePhoneBotItems({
    client,
    botId: row.bot.id,
    chatIds: null,
    showing: focused,
    reads,
    hostKey: hostBotsKey(row.pairedHostId, row.executionHost)
  })
  const pending =
    items.read?.items.filter(
      (item) => item.status === 'needs_you' && !isBotItemSnoozed(item, now)
    ) ?? []
  const open = (item: BotItem) =>
    navigate({
      hostId: row.pairedHostId,
      worktreeId: botHomeWorktreeId(row.bot),
      name: row.bot.name,
      paneKey: botItemPaneKey(item.uid),
      standalone: true,
      ...(row.executionHost === 'local' ? {} : { executionHost: row.executionHost })
    })
  return (
    <View style={s.prompts}>
      {client && pending.length ? (
        pending.map((item) => (
          <PendingQuestion
            key={JSON.stringify([row.key, item.uid, item.question?.eventId])}
            item={item}
            client={client}
            hostName={row.hostLabel}
            now={now}
            onOpen={() => open(item)}
            refresh={refresh}
          />
        ))
      ) : (
        <Pressable style={s.prompt} onPress={onOpen} accessibilityRole="button">
          <Text style={s.accent}>
            {items.error || !client
              ? t('fourZone.viewPendingReplies', 'View pending replies ›')
              : items.read
                ? t('fourZone.viewLatestItems', 'View latest items ›')
                : t('fourZone.loadingQuestions', 'Loading questions…')}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

type Draft = { picks: number[]; note: string }
const empty: Draft = { picks: [], note: '' }

function PendingQuestion({
  item,
  client,
  hostName,
  now,
  onOpen,
  refresh
}: {
  item: BotItem
  client: RpcClient
  hostName: string
  now: number
  onOpen: () => void
  refresh: () => void
}) {
  const s = useThemedStyles(runningDeviceStyles)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const request = useRef<{ text: string; id: string } | null>(null)
  const lock = useRef(false)
  const question = item.question
  const decisions = question?.decisions ?? []
  const lines = decisions.length
    ? decisions
    : [{ question: question?.text || item.title, replies: [], multi: false }]
  const answers = lines.map((line, index) => {
    const draft = drafts[index] ?? empty
    return [...draft.picks.map((i) => line.replies[i]?.label), draft.note.trim()]
      .filter(Boolean)
      .join(', ')
  })
  const text =
    decisions.length > 1 ? botItemAnswersText({ body: '', decisions }, answers) : (answers[0] ?? '')
  const ready = answers.every(Boolean) && text.length <= BOT_ITEM_LIMITS.text
  const submit = async () => {
    if (!question || !ready || lock.current) {
      return
    }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const fresh = await readBotItem(client, item.uid, { newest: true })
      if (fresh.kind !== 'read') {
        setError('无法核对当前问题，请重试')
        return
      }
      const current = fresh.value.item
      if (
        current.status !== 'needs_you' ||
        current.question?.eventId !== question.eventId ||
        current.uid !== item.uid ||
        current.owner.botId !== item.owner.botId ||
        isBotItemSnoozed(current, Date.now())
      ) {
        setError('问题已变化，请查看最新事项')
        refresh()
        return
      }
      if (request.current?.text !== text) {
        request.current = { text, id: createNonSecureContextUuid() }
      }
      const outcome = await commentOnBotItem(client, item.uid, text, {
        questionId: question.eventId,
        requestId: request.current.id
      })
      if (outcome.kind === 'done') {
        setSent(true)
        refresh()
      } else {
        setError(botItemWriteFailure(outcome, hostName, t))
        if (outcome.kind === 'refused' && outcome.code === 'item_changed') {
          refresh()
        }
      }
    } catch {
      setError('未能确认回复结果，请查看完整事项后再试')
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  if (sent) {
    return (
      <Text style={s.secondary}>
        {t('fourZone.answered', 'Answered #')}
        {item.number}
      </Text>
    )
  }
  return (
    <View style={s.prompt}>
      <Pressable style={s.row} onPress={onOpen} accessibilityRole="button">
        <MessageCircleMore size={16} color={colors.agentQuestionText} />
        <Text style={[s.accent, s.flex]} numberOfLines={2}>
          #{item.number} · {item.title}
        </Text>
        <Text style={s.meta}>{formatMobileRelativeTime(item.lastActivityAt, now)} ›</Text>
      </Pressable>
      {lines.map((line, index) => {
        const draft = drafts[index] ?? empty
        const update = (value: Draft) => setDrafts((prev) => ({ ...prev, [index]: value }))
        return (
          <View key={JSON.stringify([line.question, index])} style={s.listInfo}>
            <Text selectable style={s.text}>
              {line.question}
            </Text>
            {editing &&
              line.replies.map((reply, i) => {
                const selected = draft.picks.includes(i)
                return (
                  <Pressable
                    key={JSON.stringify([reply.label, reply.detail])}
                    disabled={busy}
                    accessibilityRole={line.multi ? 'checkbox' : 'radio'}
                    accessibilityState={{ checked: selected }}
                    style={[s.choice, selected && s.picked]}
                    onPress={() =>
                      update({
                        ...draft,
                        picks: selected
                          ? draft.picks.filter((p) => p !== i)
                          : line.multi
                            ? [...draft.picks, i]
                            : [i]
                      })
                    }
                  >
                    <Text style={[s.text, selected && s.accent]}>
                      {selected ? '✓  ' : ''}
                      {reply.label}
                      {reply.recommended ? t('fourZone.recommended', '(recommended)') : ''}
                    </Text>
                    {!!reply.detail && <Text style={s.secondary}>{reply.detail}</Text>}
                  </Pressable>
                )
              })}
            {editing && (
              <TextInput
                multiline
                editable={!busy}
                style={[s.choice, s.answer]}
                value={draft.note}
                placeholderTextColor={colors.textMuted}
                placeholder={
                  line.replies.length
                    ? t('fourZone.addDetailsOrReplyDirectly', 'Add details or reply directly')
                    : t('fourZone.enterReply', 'Enter reply')
                }
                onChangeText={(note) => update({ ...draft, note })}
              />
            )}
          </View>
        )
      })}
      {expanded && (
        <View style={s.listInfo}>
          {[...new Set([question?.text, item.description, item.doneMeans])].map((value) =>
            value && !lines.some((line) => line.question === value) ? (
              <Text key={value} selectable style={s.secondary}>
                {value}
              </Text>
            ) : null
          )}
          <Pressable onPress={onOpen}>
            <Text style={s.accent}>{t('fourZone.viewFullItem', 'View full item ›')}</Text>
          </Pressable>
        </View>
      )}
      {!!question?.images?.length && (
        <Pressable onPress={onOpen}>
          <Text style={s.accent}>
            {t('fourZone.viewAttachments', 'View attachments (')}
            {question.images.length}）›
          </Text>
        </Pressable>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.accent}>
          {error}
        </Text>
      )}
      {text.length > BOT_ITEM_LIMITS.text && (
        <Text style={s.accent}>
          {t('fourZone.shortenYourReplyBeforeSending', 'Shorten your reply before sending.')}
        </Text>
      )}
      <View style={s.row}>
        <Pressable style={s.quiet} onPress={() => setExpanded((v) => !v)}>
          <Text style={s.accent}>
            {expanded
              ? t('fourZone.hideContext', 'Hide context')
              : t('fourZone.viewContext', 'View context')}
          </Text>
        </Pressable>
        <View style={s.flex} />
        {editing && (
          <Pressable disabled={busy} onPress={() => setEditing(false)}>
            <Text style={s.secondary}>{t('fourZone.cancel', 'Cancel')}</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={busy || (editing && !ready)}
          style={[s.replyButton, editing && !ready && { opacity: 0.5 }]}
          onPress={() => {
            if (!question) {
              onOpen()
            } else if (!editing) {
              setEditing(true)
            } else {
              void submit()
            }
          }}
        >
          <Text style={s.replyText}>
            {busy
              ? t('fourZone.sending', 'Sending…')
              : editing
                ? t('fourZone.confirmReply', 'Confirm reply')
                : question
                  ? t('fourZone.reply', 'Reply')
                  : t('fourZone.viewItem', 'View item')}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}
