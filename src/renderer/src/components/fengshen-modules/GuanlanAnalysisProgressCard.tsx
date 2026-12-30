import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, Minus } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { deriveNativeChatRowContent } from '../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type { NativeChatTranscriptSlot } from '../native-chat/conversation/slots/native-chat-transcript-slots'
import {
  buildManagedAnalysisSteps,
  formatAnalysisDuration,
  isManagedWebClient,
  normalizeAnalysisStepLabel,
  type ManagedAnalysisStep
} from './guanlan-analysis-steps'

export { isManagedWebClient } from './guanlan-analysis-steps'

type MessageSlot = Extract<NativeChatTranscriptSlot, { kind: 'message' }>
type Status = NonNullable<MessageSlot['status']>

export type GuanlanProgressCardPlacement = {
  turnKey: string | undefined
  position: 'above' | 'below'
  showAvatar: boolean
  status: Status
  fallbackMessages?: readonly NativeChatMessage[]
  leaving?: 'row' | 'bar'
}

export type GuanlanTurnAnalysisState = {
  messagesByTurn: ReadonlyMap<string, NativeChatMessage[]>
  cardPlacements: ReadonlyMap<string, GuanlanProgressCardPlacement>
  suppressedAvatarMessageIds: ReadonlySet<string>
  stopping: boolean
  hasActiveCard: boolean
}

function hasVisibleAssistantProse(message: NativeChatMessage): boolean {
  if (message.role !== 'assistant') {
    return false
  }
  const content = deriveNativeChatRowContent(message.blocks)
  return content.hasText || content.hasImages
}

function slotDrawsAssistantProse(slot: MessageSlot): boolean {
  return (
    slot.drawsMessage &&
    !slot.receipt &&
    !slot.updates &&
    !slot.needsYou &&
    !slot.itemNotes &&
    hasVisibleAssistantProse(slot.message)
  )
}

function buildGuanlanTurnLayout(
  slots: readonly NativeChatTranscriptSlot[],
  messagesByTurn: GuanlanTurnAnalysisState['messagesByTurn']
): {
  cardPlacements: ReadonlyMap<string, GuanlanProgressCardPlacement>
  suppressedAvatarMessageIds: ReadonlySet<string>
} {
  const visibleByTurn = new Map<string, MessageSlot[]>()
  const visibleUnkeyed = new Set<MessageSlot>()
  for (const slot of slots) {
    if (slot.kind !== 'message' || !slotDrawsAssistantProse(slot)) {
      continue
    }
    if (slot.turnKey == null) {
      visibleUnkeyed.add(slot)
    } else {
      const visible = visibleByTurn.get(slot.turnKey)
      if (visible) {
        visible.push(slot)
      } else {
        visibleByTurn.set(slot.turnKey, [slot])
      }
    }
  }

  const placements = new Map<string, GuanlanProgressCardPlacement>()
  const suppressedAvatarMessageIds = new Set<string>()
  const cardAvatarTurns = new Set<string>()
  for (const slot of slots) {
    if (slot.kind !== 'message' || slot.status == null) {
      continue
    }
    const { turnKey, status, workRun, leaving, message } = slot
    const turnMessages = (turnKey != null ? messagesByTurn.get(turnKey) : undefined) ??
      workRun ?? [message]
    const firstToolIndex = turnMessages.findIndex((msg) =>
      msg.blocks.some((block) => block.type === 'tool-call')
    )
    const visibleAssistantSlots =
      turnKey != null ? (visibleByTurn.get(turnKey) ?? []) : visibleUnkeyed.has(slot) ? [slot] : []
    let openingSlot: MessageSlot | undefined
    if (firstToolIndex !== -1) {
      const messageIndices = new Map(turnMessages.map((msg, index) => [msg.id, index]))
      openingSlot = visibleAssistantSlots.findLast((visible) => {
        const index = messageIndices.get(visible.message.id)
        return index !== undefined && index <= firstToolIndex
      })
    } else if (status.workedSeconds == null) {
      openingSlot = visibleAssistantSlots.at(-1)
    }
    const hostSlot = openingSlot ?? slot
    const position: 'above' | 'below' = openingSlot || !slot.statusAbove ? 'below' : 'above'
    const hostDrawsAssistantBeforeCard = position === 'below' && slotDrawsAssistantProse(hostSlot)
    const showAvatar = !hostDrawsAssistantBeforeCard
    if (showAvatar) {
      if (turnKey != null) {
        cardAvatarTurns.add(turnKey)
      }
      if (hostSlot.message.role === 'assistant') {
        suppressedAvatarMessageIds.add(hostSlot.message.id)
      }
    }
    placements.set(hostSlot.message.id, {
      turnKey,
      position,
      showAvatar,
      status,
      fallbackMessages: workRun,
      leaving
    })
  }
  for (const [turnKey, visibleSlots] of visibleByTurn) {
    const suppressed = cardAvatarTurns.has(turnKey) ? visibleSlots : visibleSlots.slice(1)
    for (const visible of suppressed) {
      suppressedAvatarMessageIds.add(visible.message.id)
    }
  }
  return { cardPlacements: placements, suppressedAvatarMessageIds }
}

export function resolveManagedSlotCard(
  slot: MessageSlot,
  turn: GuanlanTurnAnalysisState | null
): GuanlanProgressCardPlacement | undefined {
  if (turn != null) {
    return turn.cardPlacements.get(slot.message.id)
  }
  const { status, message } = slot
  if (status == null) {
    return undefined
  }
  const showsOpening =
    status.workedSeconds == null && slot.drawsMessage && hasVisibleAssistantProse(message)
  const position: 'above' | 'below' = showsOpening || !slot.statusAbove ? 'below' : 'above'
  const hostDrawsAssistantBeforeCard = position === 'below' && slotDrawsAssistantProse(slot)
  return {
    turnKey: slot.turnKey,
    position,
    showAvatar: !hostDrawsAssistantBeforeCard,
    status,
    fallbackMessages: slot.workRun,
    leaving: slot.leaving
  }
}

export const GuanlanAnalysisStopContext = createContext<(() => void) | undefined>(undefined)
export const GuanlanTurnAnalysisContext = createContext<GuanlanTurnAnalysisState | null>(null)
export const GuanlanRowAvatarSuppressedContext = createContext(false)

export function GuanlanAgentAvatar(): React.JSX.Element {
  return (
    <span
      data-testid="guanlan-agent-avatar"
      data-guanlan-agent-avatar="true"
      className="size-9 rounded-[10px]"
      aria-hidden="true"
    />
  )
}

export function GuanlanAnalysisStopProvider({
  onStop,
  children
}: {
  onStop?: (() => void) | null
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <GuanlanAnalysisStopContext value={isManagedWebClient() ? (onStop ?? undefined) : undefined}>
      {children}
    </GuanlanAnalysisStopContext>
  )
}

export function useGuanlanTurnAnalysis(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | null | undefined)[],
  stopping: boolean,
  slots: readonly NativeChatTranscriptSlot[]
): GuanlanTurnAnalysisState | null {
  const managed = isManagedWebClient()
  const messagesByTurn = useMemo(() => {
    if (!managed) {
      return null
    }
    const byTurn = new Map<string, NativeChatMessage[]>()
    for (const [index, message] of messages.entries()) {
      const turnKey = turnKeys[index]
      if (turnKey == null) {
        continue
      }
      const turn = byTurn.get(turnKey)
      if (turn) {
        turn.push(message)
      } else {
        byTurn.set(turnKey, [message])
      }
    }
    return byTurn
  }, [managed, messages, turnKeys])
  const layout = useMemo(
    () => messagesByTurn && buildGuanlanTurnLayout(slots, messagesByTurn),
    [slots, messagesByTurn]
  )
  return useMemo(
    () =>
      messagesByTurn &&
      layout && {
        messagesByTurn,
        cardPlacements: layout.cardPlacements,
        suppressedAvatarMessageIds: layout.suppressedAvatarMessageIds,
        stopping,
        hasActiveCard: slots.some(
          (slot) =>
            slot.kind === 'message' && slot.status != null && slot.status.workedSeconds == null
        )
      },
    [layout, messagesByTurn, slots, stopping]
  )
}

function useNativeChatElapsedSeconds(startedAt: Status['startedAt'], running: boolean): number {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!running || typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
      return
    }
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    update()
    const interval = window.setInterval(update, 1000)
    return () => window.clearInterval(interval)
  }, [startedAt, running])
  return elapsed
}

const spinnerClass =
  'shrink-0 animate-spin rounded-full border-2 border-[#EA580C]/25 border-t-[#EA580C] motion-reduce:animate-none'
const completeClass =
  'flex shrink-0 items-center justify-center rounded-full bg-[#10B981]/12 text-[#059669]'
const emptyMessages: readonly NativeChatMessage[] = []

function AnalysisStep({
  step,
  index
}: {
  step: ManagedAnalysisStep
  index: number
}): React.JSX.Element {
  const { status, label } = step
  const completed = status === 'completed'
  const running = status === 'running'
  return (
    <li className="relative flex min-w-0 items-center gap-2.5 py-1.5">
      {completed ? (
        <span className={cn(completeClass, 'size-5')}>
          <Check className="size-3" aria-hidden />
        </span>
      ) : running ? (
        <span className={cn(spinnerClass, 'size-5 bg-white')} aria-hidden />
      ) : (
        <span
          className="flex size-5 shrink-0 items-center justify-center rounded-full border border-black/[0.09] bg-white text-[10px] text-[#8E8E8E]"
          aria-hidden
        >
          {index + 1}
        </span>
      )}
      <span
        className={cn(
          'min-w-0 flex-1 break-words text-[13px]',
          running ? 'font-medium text-[#0D0D0D]' : completed ? 'text-[#333333]' : 'text-[#8E8E8E]'
        )}
      >
        {normalizeAnalysisStepLabel(label, status)}
      </span>
      <span className={cn('shrink-0 text-xs', running ? 'text-[#EA580C]' : 'text-[#8E8E8E]')}>
        {running ? '正在执行' : completed ? '已完成' : '待执行'}
      </span>
    </li>
  )
}

export function GuanlanAnalysisProgressCard({
  turnKey,
  startedAt,
  workedSeconds,
  verdict,
  fallbackMessages,
  showAvatar = false
}: Pick<Status, 'startedAt' | 'workedSeconds' | 'verdict'> & {
  turnKey?: string
  fallbackMessages?: readonly NativeChatMessage[]
  showAvatar?: boolean
}): React.JSX.Element {
  const turn = useContext(GuanlanTurnAnalysisContext)
  const onStop = useContext(GuanlanAnalysisStopContext)
  const running = workedSeconds == null
  const interrupted = !running && (verdict === 'interruption' || verdict === 'cancellation')
  const phase = running ? 'running' : interrupted ? 'interrupted' : 'settled'
  const [disclosure, setDisclosure] = useState({ turnKey, phase, expanded: running })
  const samePhase = disclosure.turnKey === turnKey && disclosure.phase === phase
  const expanded = samePhase ? disclosure.expanded : running
  if (!samePhase) {
    setDisclosure({ turnKey, phase, expanded: running })
  }
  const messages =
    (turnKey == null ? undefined : turn?.messagesByTurn.get(turnKey)) ??
    fallbackMessages ??
    emptyMessages
  const steps = useMemo(
    () =>
      buildManagedAnalysisSteps(messages, { isWorking: running, verdict: verdict ?? undefined }),
    [messages, running, verdict]
  )
  const elapsed = useNativeChatElapsedSeconds(startedAt, running)
  const active = steps.find((step) => step.status === 'running' && step.id !== 'warming-up')
  const headline = running
    ? `正在分析 · ${active?.label.replace(/^正在/, '') ?? '思考下一步'}`
    : interrupted
      ? '已停止分析'
      : `已完成分析 · 共 ${steps.filter((step) => step.status === 'completed').length || steps.length} 步`

  return (
    <div data-guanlan-progress-wrap="true">
      {showAvatar ? <GuanlanAgentAvatar /> : null}
      <section
        data-testid="guanlan-analysis-progress-card"
        className="overflow-hidden rounded-2xl border border-black/[0.09] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.05)]"
      >
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setDisclosure({ turnKey, phase, expanded: !expanded })}
          className="flex w-full items-center gap-2.5 px-4 py-3 text-left hover:bg-black/[0.025]"
        >
          {running ? (
            <span className={cn(spinnerClass, 'size-5')} aria-hidden />
          ) : interrupted ? (
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#F4F4F4] text-[#777777]">
              <Minus className="size-3" aria-hidden />
            </span>
          ) : (
            <span className={cn(completeClass, 'size-5')}>
              <Check className="size-3" aria-hidden />
            </span>
          )}
          <span className="min-w-0 flex-1 text-[13px] font-semibold text-[#0D0D0D]">
            {headline}
          </span>
          <span className="shrink-0 text-xs text-[#666666] tabular-nums">
            {formatAnalysisDuration(workedSeconds ?? elapsed)}
          </span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-[#777777] transition-transform motion-reduce:transition-none',
              expanded && 'rotate-180'
            )}
            aria-hidden
          />
        </button>
        {expanded && steps.length > 0 && (
          <ol className="relative mx-4 pb-2 before:absolute before:top-3 before:bottom-5 before:left-2.5 before:w-px before:bg-black/[0.08]">
            {steps.map((step, index) => (
              <AnalysisStep key={step.id} step={step} index={index} />
            ))}
          </ol>
        )}
        {running && (
          <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] bg-[#FAFAFA]/70 px-4 py-2.5">
            <span className="text-xs text-[#666666]">正在执行分析步骤，请稍候…</span>
            <button
              type="button"
              disabled={turn?.stopping || !onStop}
              onClick={onStop}
              className="shrink-0 rounded-full border border-black/[0.1] bg-white px-2.5 py-1 text-xs font-medium text-[#333333] hover:bg-black/[0.04] disabled:opacity-50"
            >
              {turn?.stopping ? '正在停止…' : '停止分析'}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
