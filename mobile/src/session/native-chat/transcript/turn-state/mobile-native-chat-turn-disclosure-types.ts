import type { AgentSessionTurnRetryActivity } from '../../../../../../src/shared/agent-session/agent-session-wire'
import type { NativeChatResolvedPrompt } from '../../../../../../src/shared/native-chat/input/questions/native-chat-resolution-receipt'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import type { NativeChatLiveLine } from '../../../../../../src/shared/native-chat/transcript/row-content/native-chat-live-line'
import type { NativeChatTurnJournal } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-membership'
import type {
  NativeChatSettledTurns,
  NativeChatTurnStatus
} from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-status'
import type { MobileNativeChatRunPresentation } from '../projection/mobile-native-chat-run-descriptors'
import type { MobileNativeChatTurnRow } from '../projection/use-mobile-native-chat-row-props'
import type { LiveLineExtras } from './mobile-native-chat-live-line-gate'

export type MobileNativeChatLiveLine = NativeChatLiveLine & LiveLineExtras

export type MobileNativeChatTurnDisclosureInput = {
  messages: readonly NativeChatMessage[]
  enabled: boolean
  isWorking: boolean
  workingStartedAt?: number | null
  settledTurns?: NativeChatSettledTurns | null
  turnJournal?: NativeChatTurnJournal | null
  thinking?: boolean
  activityText?: string | null
  retry?: AgentSessionTurnRetryActivity | null
  stopping?: boolean
  lineYields?: boolean
  receipts?: ReadonlyMap<string, NativeChatResolvedPrompt> | null
  scopeKey: string
  /** Off in a bot's chat, whose own edits are scratch files: its workers do the code work. */
  showsTurnDiffs?: boolean
  /** Collapse superseded narration steps during an active running turn behind its status line. */
  collapseRunningSteps?: boolean
}

export type MobileNativeChatTurnDisclosureResult = {
  active: NativeChatTurnStatus | null
  presentation: MobileNativeChatRunPresentation
  activeActivityText: string | null
  onToggleTurn: (turnKey: string) => void
  resolveRow: (index: number, message: NativeChatMessage) => MobileNativeChatTurnRow
  listMessages: readonly NativeChatMessage[]
  waitingRows: readonly { item: NativeChatMessage; index: number }[]
  liveLine: MobileNativeChatLiveLine | null
  /** The gap above the live line or an unshown ask, under the last drawn row. */
  footerGap: number
  onToggleReasoning: (key: string) => void
}

export function buildMobileNativeChatTurnRow(args: {
  index: number
  message: NativeChatMessage
  turnKey: string | undefined
  activeTurnKey: string | null | undefined
  active: NativeChatTurnStatus | null
  completedByTurn: Readonly<Record<string, NativeChatTurnStatus>>
  turnLines: ReadonlyMap<number, 'above' | 'within' | 'below'>
  turnLineSideProps: (side: 'above' | 'within' | 'below' | undefined) => {
    turnStatusAbove?: true
    turnStatusWithin?: true
  }
  turnSummaries: ReadonlyMap<string, MobileNativeChatTurnRow['turnSummary']>
  linePlacement: string
  expandedTurnIds: ReadonlySet<string>
  fold: {
    foldedRows: ReadonlySet<number>
    foldableTurnKeys: ReadonlySet<string>
    activeFoldedProseCounts?: ReadonlyMap<string, number>
  }
  summaries: ReadonlyMap<string, MobileNativeChatTurnRow['turnDiff']>
  effectProps: (
    index: number,
    messageId: string
  ) => Pick<MobileNativeChatTurnRow, 'turnEffects' | 'effectPlace'>
  automationTurns: ReadonlySet<string>
  actingTurns: ReadonlySet<string>
  undrawnRows: ReadonlySet<number>
  replyActionIndices: ReadonlySet<number>
  receipts: ReadonlyMap<string, NativeChatResolvedPrompt> | null | undefined
  enabled: boolean
  isWorking: boolean
  inLiveWorkingTurn: (index: number) => boolean
  streamingId: string
  trailingRunIndex: number
  rows: readonly NativeChatMessage[]
  workRuns: {
    heads: ReadonlyMap<number, readonly NativeChatMessage[]>
    joined: ReadonlySet<number>
  }
  expandedReasoning: ReadonlySet<string>
  rowGaps: { above: ReadonlyMap<number, number>; turnLine: ReadonlyMap<number, number> }
  lineYields: boolean
  latestAssistantId: string | null
  liveReasoningId: string | undefined
  reasoningDisclosureKey: (id: string) => string
  toggleReasoning: (key: string) => void
  openUserMessages: ReadonlySet<string>
  toggleUserMessage: (messageId: string) => void
}): MobileNativeChatTurnRow {
  const { index, message, turnKey } = args
  const turnStatus =
    turnKey !== undefined && args.turnLines.has(index)
      ? turnKey === args.activeTurnKey
        ? args.active
        : (args.completedByTurn[turnKey] ?? null)
      : null
  const turnSummary =
    turnStatus?.workedSeconds != null && turnKey ? args.turnSummaries.get(turnKey) : undefined
  const foldedStepCount =
    turnKey && turnStatus?.workedSeconds == null
      ? args.fold.activeFoldedProseCounts?.get(turnKey)
      : undefined
  return {
    turnDiff: args.summaries.get(message.id),
    ...args.effectProps(index, message.id),
    turnStatus,
    ...(turnSummary ? { turnSummary } : {}),
    ...(foldedStepCount !== undefined ? { turnFoldedStepCount: foldedStepCount } : {}),
    ...args.turnLineSideProps(args.turnLines.get(index)),
    ...(args.linePlacement === 'merged' && turnStatus !== null && turnKey === args.activeTurnKey
      ? { turnStatusLive: true as const }
      : {}),
    turnExpanded: turnKey ? args.expandedTurnIds.has(turnKey) : false,
    turnKey: turnKey && args.fold.foldableTurnKeys.has(turnKey) ? turnKey : undefined,
    ...(turnKey === message.id ? { opensTurn: true as const } : {}),
    ...(turnKey !== undefined && args.automationTurns.has(turnKey)
      ? { inAutomationTurn: true as const }
      : {}),
    ...(turnKey !== undefined && args.actingTurns.has(turnKey)
      ? { inActingTurn: true as const }
      : {}),
    ...(args.fold.foldedRows.has(index) || args.undrawnRows.has(index) ? { foldedAway: true } : {}),
    ...(args.receipts?.has(message.id) ? { hasReceipt: true } : {}),
    activeTurnIsWorking: args.enabled
      ? args.inLiveWorkingTurn(index)
      : args.isWorking && message.id === args.streamingId,
    withoutMeta: message.role === 'assistant' && !args.replyActionIndices.has(index),
    trailingRun:
      index === args.trailingRunIndex ||
      (args.workRuns.heads.get(index)?.includes(args.rows[args.trailingRunIndex]!) ?? false),
    ...(args.workRuns.heads.has(index)
      ? { workRun: args.workRuns.heads.get(index), openReasoning: args.expandedReasoning }
      : {}),
    ...(args.workRuns.joined.has(index) ? { joinsWorkRun: true } : {}),
    ...(args.rowGaps.above.has(index) ? { rowGap: args.rowGaps.above.get(index) } : {}),
    ...(args.rowGaps.turnLine.has(index)
      ? { turnStatusGap: args.rowGaps.turnLine.get(index) }
      : {}),
    mayStillGrow: !args.lineYields && message.id === args.latestAssistantId,
    reasoningIsLive: message.id === args.liveReasoningId,
    reasoningExpanded:
      message.role === 'reasoning' &&
      args.expandedReasoning.has(args.reasoningDisclosureKey(message.id)),
    onToggleReasoning: args.toggleReasoning,
    userMessageOpen: message.role === 'user' && args.openUserMessages.has(message.id),
    onToggleUserMessage: args.toggleUserMessage
  }
}
