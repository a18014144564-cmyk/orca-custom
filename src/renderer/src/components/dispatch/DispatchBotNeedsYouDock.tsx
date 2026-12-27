import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Send, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { commentOnBotItem, useBotItems } from '@/components/bots/items/use-bot-items'
import type { Bot } from '../../../../shared/bot-types'
import { botItemQuestionLine, type BotItemDecision } from '../../../../shared/bots/bot-item-ask'
import { buildAskGeminiForDecisionMessage } from '../../../../shared/dispatch/dispatch-return-sanitize'
import { filterDispatchBotNeedsYouItems } from '../../../../shared/dispatch/dispatch-window-sync'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { DispatchTask } from './dispatch-model'
import { sendPromptToDispatchGemini } from './dispatch-return-bridge'

type Props = {
  task: DispatchTask | null
  bot: Bot | null
  sessionId: string | null
  onNotice?: (text: string, tone?: 'ok' | 'warn') => void
}

export function DispatchBotNeedsYouDock({
  task,
  bot,
  sessionId,
  onNotice
}: Props): React.JSX.Element | null {
  const { read } = useBotItems(bot)
  const needsYouItems = useMemo(
    () =>
      filterDispatchBotNeedsYouItems(read?.items ?? [], {
        sessionId,
        botHomeSessionId: bot?.chatSessionId ?? null
      }),
    [bot?.chatSessionId, read?.items, sessionId]
  )

  const [selectedUid, setSelectedUid] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [customReply, setCustomReply] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setSelectedUid(null)
  }, [bot?.id, sessionId])

  const activeItem =
    needsYouItems.find((item) => item.uid === selectedUid) ?? needsYouItems[0] ?? null
  const activeKey = activeItem ? `${activeItem.uid}:${activeItem.question?.eventId ?? ''}` : ''

  useEffect(() => {
    setCollapsed(false)
    setPicks({})
    setCustomReply('')
  }, [activeKey])

  if (!bot || !activeItem) {
    return null
  }

  const decisions: readonly BotItemDecision[] = activeItem.question?.decisions ?? []
  const questionText = activeItem.question?.text?.trim() || activeItem.question?.gist?.trim() || ''

  const submitAnswer = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || submitting) {
      return
    }
    setSubmitting(true)
    try {
      await commentOnBotItem(
        bot,
        activeItem.uid,
        trimmed,
        [],
        createNonSecureContextUuid(),
        activeItem.question?.eventId
      )
      setCustomReply('')
      setPicks({})
      onNotice?.(`已提交确认给「${bot.name}」，Bot 将继续执行`)
    } catch (err) {
      onNotice?.(
        err instanceof Error ? `提交失败：${err.message}` : '提交确认失败，请稍后重试',
        'warn'
      )
    } finally {
      setSubmitting(false)
    }
  }

  const handleOptionClick = (decIdx: number, label: string) => {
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
    if (!task) {
      onNotice?.('当前任务未绑定 Gemini 窗口', 'warn')
      return
    }
    const prompt = buildAskGeminiForDecisionMessage({
      botName: bot.name,
      title: activeItem.title,
      questionText,
      decisions
    })
    sendPromptToDispatchGemini(task, prompt)
  }

  return (
    <div className="shrink-0 border-b border-border bg-amber-500/5 px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="size-2 shrink-0 rounded-full bg-amber-500" />
        <span className="shrink-0 text-2xs font-semibold text-amber-600 dark:text-amber-400">
          需要你
        </span>
        {needsYouItems.length > 1 ? (
          <div className="flex shrink-0 items-center gap-0.5">
            {needsYouItems.map((item, idx) => (
              <button
                key={item.uid}
                type="button"
                onClick={() => setSelectedUid(item.uid)}
                className={cn(
                  'rounded px-1 text-[10px] font-medium',
                  item.uid === activeItem.uid
                    ? 'bg-amber-500/20 text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {idx + 1}
              </button>
            ))}
          </div>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {activeItem.title}
        </span>
        <Button
          variant="outline"
          size="xs"
          className="h-6 shrink-0 gap-1 px-2 text-2xs"
          onClick={handleAskGemini}
        >
          <Sparkles className="size-3" />
          <span>问 Gemini 帮我选</span>
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          title={collapsed ? '展开选项' : '收起选项'}
          onClick={() => setCollapsed((prev) => !prev)}
        >
          {collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </Button>
      </div>

      {!collapsed ? (
        <div className="scrollbar-sleek mt-2 flex max-h-[240px] flex-col gap-2 overflow-y-auto pr-0.5">
          {decisions.length > 0 ? (
            decisions.map((dec, decIdx) => (
              <div key={dec.question} className="flex flex-col gap-1.5">
                <p className="text-2xs font-medium leading-relaxed text-foreground">
                  {decisions.length > 1 ? `${decIdx + 1}. ${dec.question}` : dec.question}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {dec.replies.map((opt) => {
                    const picked = picks[decIdx] === opt.label
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={submitting}
                        title={opt.detail || opt.label}
                        onClick={() => handleOptionClick(decIdx, opt.label)}
                        className={cn(
                          'flex max-w-full flex-col items-start rounded-lg border px-2.5 py-1.5 text-left text-2xs transition-colors',
                          picked
                            ? 'border-primary bg-primary/15 text-foreground'
                            : opt.recommended
                              ? 'border-amber-500/50 bg-background text-foreground hover:bg-accent'
                              : 'border-border bg-background/80 text-foreground hover:bg-accent'
                        )}
                      >
                        <span className="flex items-center gap-1.5 font-medium">
                          <span>{opt.label}</span>
                          {opt.recommended ? (
                            <span className="rounded bg-amber-500/15 px-1 py-0.2 text-[10px] text-amber-600 dark:text-amber-400">
                              推荐
                            </span>
                          ) : null}
                        </span>
                        {opt.detail ? (
                          <span className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">
                            {opt.detail}
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))
          ) : questionText ? (
            <p className="whitespace-pre-wrap text-2xs leading-relaxed text-muted-foreground">
              {questionText}
            </p>
          ) : null}

          <div className="flex items-center gap-1.5 pt-0.5">
            <input
              value={customReply}
              onChange={(e) => setCustomReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void submitAnswer(customReply)
                }
              }}
              placeholder="输入决定，或粘贴 Gemini 的建议直接提交…"
              className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-2xs outline-none focus:ring-1 focus:ring-ring"
            />
            <Button
              variant="default"
              size="xs"
              disabled={submitting || !customReply.trim()}
              onClick={() => void submitAnswer(customReply)}
              className="h-7 shrink-0 gap-1 px-2.5 text-2xs"
            >
              <Send className="size-3" />
              <span>确认提交</span>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
