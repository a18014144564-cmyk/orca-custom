import { StyleSheet } from 'react-native'
import { recordDispatchApprovalDecision } from '../../../../src/shared/dispatch/dispatch-return-sanitize'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { commentOnBotItem } from '../../bots/items/bot-item-operations'
import { themedStyleSheet } from '../../theme/themed-styles'
import type { MobileHomeData } from '../use-mobile-home-data'

type ActiveMobileNeedsYouEntry = {
  client: MobileHomeData['allClients'][number]['client']
  taskId: string | null
  sessionId: string | null
  botName: string
  itemUid: string
  itemTitle: string
  questionId?: string
}

const activeByScope = new Map<string, ActiveMobileNeedsYouEntry>()

function scopeKey(botId: string, sessionId?: string | null): string {
  return `${botId}:${sessionId || 'home'}`
}

export function setActiveMobileNeedsYou(
  botId: string,
  sessionId: string | null,
  entry: ActiveMobileNeedsYouEntry | null
): void {
  const key = scopeKey(botId, sessionId)
  if (entry) {
    activeByScope.set(key, entry)
  } else {
    activeByScope.delete(key)
  }
}

export async function tryAnswerActiveMobileDispatchNeedsYou(args: {
  botId?: string | null
  sessionId?: string | null
  text: string
}): Promise<{ answered: boolean; title?: string; botName?: string }> {
  if (!args.botId) {
    return { answered: false }
  }
  const entry =
    activeByScope.get(scopeKey(args.botId, args.sessionId)) ??
    (args.sessionId ? undefined : activeByScope.get(scopeKey(args.botId, null)))
  if (!entry) {
    return { answered: false }
  }
  const outcome = await commentOnBotItem(entry.client, entry.itemUid, args.text, {
    requestId: createNonSecureContextUuid(),
    questionId: entry.questionId
  })
  if (outcome.kind !== 'done' && outcome.kind !== 'unknown') {
    return { answered: false }
  }
  activeByScope.delete(scopeKey(args.botId, entry.sessionId))
  recordDispatchApprovalDecision({
    taskId: entry.taskId,
    sessionId: entry.sessionId,
    botName: entry.botName,
    title: entry.itemTitle,
    decision: args.text.length > 80 ? `${args.text.slice(0, 80)}…` : args.text
  })
  return { answered: true, title: entry.itemTitle, botName: entry.botName }
}

export const mobileDispatchNeedsYouStyles = themedStyleSheet((colors) => ({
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
    height: 34,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    paddingHorizontal: 8,
    paddingVertical: 0,
    textAlignVertical: 'center',
    includeFontPadding: false,
    fontSize: 12,
    color: colors.textPrimary
  },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 7,
    backgroundColor: colors.textPrimary
  },
  sendBtnDisabled: { opacity: 0.4 },
  sendText: { fontSize: 11, fontWeight: '600', color: colors.bgBase }
}))
