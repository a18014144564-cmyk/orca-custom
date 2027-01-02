import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Minus } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { NativeChatTranscriptSlot } from '../native-chat/conversation/slots/native-chat-transcript-slots'
import {
  buildGuanlanTurnLayout,
  type GuanlanProgressStatus,
  type GuanlanTurnAnalysisState
} from './guanlan-analysis-layout'
import {
  buildManagedAnalysisSteps,
  formatAnalysisDuration,
  isManagedWebClient,
  normalizeAnalysisStepLabel,
  type ManagedAnalysisStep
} from './guanlan-analysis-steps'

export { isManagedWebClient } from './guanlan-analysis-steps'
export {
  resolveManagedSlotCard,
  type GuanlanProgressCardPlacement,
  type GuanlanTurnAnalysisState
} from './guanlan-analysis-layout'

type Status = GuanlanProgressStatus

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
  const { status, label, count } = step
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
      {count && count > 1 ? (
        <span className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[11px] font-medium text-[#666666] tabular-nums">
          ×{count}
        </span>
      ) : null}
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
  const [disclosure, setDisclosure] = useState({
    turnKey,
    phase,
    expanded: false,
    detailsExpanded: false
  })
  const samePhase = disclosure.turnKey === turnKey && disclosure.phase === phase
  const expanded = samePhase ? disclosure.expanded : false
  const detailsExpanded = samePhase ? disclosure.detailsExpanded : false
  if (!samePhase) {
    setDisclosure({ turnKey, phase, expanded: false, detailsExpanded: false })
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
  const planSteps = useMemo(() => steps.filter((step) => step.kind === 'plan'), [steps])
  const toolSteps = useMemo(() => steps.filter((step) => step.kind === 'tool'), [steps])
  const totalToolCalls = useMemo(
    () => toolSteps.reduce((sum, step) => sum + (step.count ?? 1), 0),
    [toolSteps]
  )
  const completedToolCalls = useMemo(
    () =>
      toolSteps.reduce(
        (sum, step) =>
          sum + (step.completedCount ?? (step.status === 'completed' ? (step.count ?? 1) : 0)),
        0
      ),
    [toolSteps]
  )
  const primarySteps = planSteps.length > 0 ? planSteps : steps
  const foldedToolSteps = planSteps.length > 0 ? toolSteps : []
  const completedPlanCount = planSteps.filter((step) => step.status === 'completed').length
  const elapsed = useNativeChatElapsedSeconds(startedAt, running)
  const active =
    primarySteps.find((step) => step.status === 'running' && step.id !== 'warming-up') ??
    steps.find((step) => step.status === 'running' && step.id !== 'warming-up')
  const settledStepCount =
    planSteps.length > 0
      ? completedPlanCount || planSteps.length
      : steps.filter((step) => step.status === 'completed').length || steps.length
  const headline = running
    ? `正在分析 · ${active?.label.replace(/^正在/, '') ?? '思考下一步'}`
    : interrupted
      ? '已停止分析'
      : planSteps.length > 0 && totalToolCalls > 0
        ? `已完成分析 · 共 ${settledStepCount} 步 · ${totalToolCalls} 项核查`
        : `已完成分析 · 共 ${settledStepCount} 步`
  const footerText =
    planSteps.length > 0 && completedToolCalls > 0
      ? `已完成 ${completedPlanCount} 步（共 ${planSteps.length} 步）· 已核查 ${completedToolCalls} 项`
      : planSteps.length > 0
        ? `已完成 ${completedPlanCount} 步（共 ${planSteps.length} 步），请稍候…`
        : completedToolCalls > 0
          ? `已核查 ${completedToolCalls} 项，请稍候…`
          : '正在执行分析步骤，请稍候…'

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
          onClick={() => setDisclosure({ turnKey, phase, expanded: !expanded, detailsExpanded })}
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
          <span
            className={cn(
              'min-w-0 flex-1 text-[13px] font-semibold text-[#0D0D0D]',
              !expanded && 'truncate'
            )}
          >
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
        {expanded && primarySteps.length > 0 && (
          <div className="max-h-80 overflow-y-auto px-4 pb-2.5">
            <ol className="relative before:absolute before:top-3 before:bottom-5 before:left-2.5 before:w-px before:bg-black/[0.08]">
              {primarySteps.map((step, index) => (
                <AnalysisStep key={step.id} step={step} index={index} />
              ))}
            </ol>
            {foldedToolSteps.length > 0 && (
              <div className="mt-1 border-t border-black/[0.06] pt-1.5">
                <button
                  type="button"
                  aria-expanded={detailsExpanded}
                  onClick={() =>
                    setDisclosure({
                      turnKey,
                      phase,
                      expanded: true,
                      detailsExpanded: !detailsExpanded
                    })
                  }
                  className="flex w-full items-center gap-1.5 rounded-lg px-1 py-1 text-left text-xs text-[#666666] hover:bg-black/[0.03] hover:text-[#333333]"
                >
                  <ChevronRight
                    className={cn(
                      'size-3.5 shrink-0 text-[#8E8E8E] transition-transform motion-reduce:transition-none',
                      detailsExpanded && 'rotate-90'
                    )}
                    aria-hidden
                  />
                  <span>
                    核查明细（{foldedToolSteps.length} 类 · {totalToolCalls} 次）
                  </span>
                </button>
                {detailsExpanded && (
                  <ol className="relative mt-0.5 pl-4 before:absolute before:top-3 before:bottom-5 before:left-[1.625rem] before:w-px before:bg-black/[0.06]">
                    {foldedToolSteps.map((step, index) => (
                      <AnalysisStep key={step.id} step={step} index={index} />
                    ))}
                  </ol>
                )}
              </div>
            )}
          </div>
        )}
        {running && (
          <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] bg-[#FAFAFA]/70 px-4 py-2.5">
            <span className="min-w-0 truncate text-xs text-[#666666]">{footerText}</span>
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
