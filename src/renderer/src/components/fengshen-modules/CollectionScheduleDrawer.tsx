import React, { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  AI_SCHEDULE_QUICK_EXAMPLES,
  RECOMMENDED_STAGGERED_SCHEDULES,
  WARM_SCHEDULE_BUTTON,
  buildCollectionScheduleAiPrompt
} from './collection-schedule-model'
import { PRIMARY_BUTTON } from './collection-status-view-model'
import type { CollectionToastTone } from './collection-status-view-model'
import { updateFengshenCollectionSchedule } from './fengshen-rpc-client'
import { startNewManagedAdvisorChat } from './managed-chat-store'

export type CollectionScheduleDrawerProps = {
  open: boolean
  onClose: () => void
  onApplied: () => Promise<boolean>
  onToast: (toast: { tone: CollectionToastTone; message: string }) => void
}

const SAVE_STATUS = {
  queued: '排队中',
  saving: '保存中…',
  saved: '已保存',
  failed: '保存未成功，请稍后重试',
  forbidden: '当前账号无权修改此项',
  signedOut: '登录已失效，请重新登录',
  limited: '操作过于频繁，请稍后重试'
} as const

type SaveStatus = keyof typeof SAVE_STATUS

function resolveSaveFailure(error: unknown): SaveStatus {
  const message = error instanceof Error ? error.message : ''
  if (/权限|无权/.test(message)) {
    return 'forbidden'
  }
  if (/登录|会话/.test(message)) {
    return 'signedOut'
  }
  if (/限流|频繁/.test(message)) {
    return 'limited'
  }
  return 'failed'
}

export function CollectionScheduleDrawer({
  open,
  ...props
}: CollectionScheduleDrawerProps): React.JSX.Element | null {
  return open ? <ScheduleDrawerContent {...props} /> : null
}

function ScheduleDrawerContent({
  onClose,
  onApplied,
  onToast
}: Omit<CollectionScheduleDrawerProps, 'open'>): React.JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState(
    () =>
      new Set(
        RECOMMENDED_STAGGERED_SCHEDULES.filter((item) => item.defaultSelected).map(
          (item) => item.taskKey
        )
      )
  )
  const [saveStates, setSaveStates] = useState<Partial<Record<string, SaveStatus>>>({})
  const [progress, setProgress] = useState('')
  const [applying, setApplying] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [instruction, setInstruction] = useState('')
  const selectedItems = RECOMMENDED_STAGGERED_SCHEDULES.filter((item) => selected.has(item.taskKey))
  const busy = applying || launching

  useEffect(() => {
    const previous = document.activeElement
    panelRef.current?.focus()
    return () => {
      if (previous instanceof HTMLElement && document.activeElement === document.body) {
        previous.focus()
      }
    }
  }, [])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!busy) {
          onClose()
        }
      } else if (event.key === 'Tab') {
        const panel = panelRef.current
        const controls = Array.from(
          panel?.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled') ??
            []
        )
        const first = controls.at(0)
        const last = controls.at(-1)
        const active = document.activeElement
        if (!first || !last) {
          event.preventDefault()
          panel?.focus()
        } else if (
          active === panel ||
          !panel?.contains(active) ||
          active === (event.shiftKey ? first : last)
        ) {
          event.preventDefault()
          const target = event.shiftKey ? last : first
          target.focus()
        }
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [busy, onClose])

  function toggle(taskKey: string): void {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(taskKey)) {
        next.delete(taskKey)
      } else {
        next.add(taskKey)
      }
      return next
    })
  }

  async function applyRecommendations(): Promise<void> {
    if (busy || !selectedItems.length) {
      return
    }
    setApplying(true)
    setSaveStates(
      Object.fromEntries(selectedItems.map(({ taskKey }) => [taskKey, 'queued' as const]))
    )
    let succeeded = 0
    try {
      for (const [index, item] of selectedItems.entries()) {
        setProgress(`正在保存（${index + 1} / ${selectedItems.length}）：${item.name}…`)
        setSaveStates((current) => ({ ...current, [item.taskKey]: 'saving' }))
        try {
          await updateFengshenCollectionSchedule({
            taskKey: item.taskKey,
            enabled: true,
            scheduledTimes: [item.time]
          })
          succeeded += 1
          setSaveStates((current) => ({ ...current, [item.taskKey]: 'saved' }))
        } catch (error) {
          setSaveStates((current) => ({ ...current, [item.taskKey]: resolveSaveFailure(error) }))
        }
      }
      setProgress('正在刷新采集状态…')
      const refreshed = await onApplied().catch(() => false)
      const failed = selectedItems.length - succeeded
      if (!failed) {
        onToast({
          tone: 'success',
          message: refreshed
            ? `已套用 ${succeeded} 项推荐错峰定时，采集计划已更新。`
            : `已套用 ${succeeded} 项推荐错峰定时，状态刷新请稍后重试。`
        })
      } else {
        onToast({
          tone: 'error',
          message: succeeded
            ? `已生效 ${succeeded} 项，${failed} 项未能保存，请在列表查看详情。`
            : '未能保存推荐错峰定时，请稍后重试。'
        })
      }
    } finally {
      setProgress('')
      setApplying(false)
    }
  }

  async function sendInstruction(): Promise<void> {
    if (busy || !instruction.trim()) {
      return
    }
    setLaunching(true)
    try {
      const session = await startNewManagedAdvisorChat({
        title: '采集定时调整',
        prompt: buildCollectionScheduleAiPrompt(instruction)
      })
      if (!session) {
        onToast({ tone: 'error', message: '当前登录会话已断开，请重新登录后再试。' })
        return
      }
      setInstruction('')
      void onApplied().catch(() => false)
      onClose()
    } catch {
      onToast({ tone: 'error', message: '暂时无法打开采集对话，请稍后重试。' })
    } finally {
      setLaunching(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25">
      <button
        type="button"
        aria-label="关闭定时设置遮罩"
        tabIndex={-1}
        disabled={busy}
        className="absolute inset-0"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="collection-schedule-title"
        tabIndex={-1}
        className="relative flex h-full w-full max-w-md flex-col bg-white shadow-[-8px_0_32px_rgba(0,0,0,0.12)]"
      >
        <header className="flex items-center justify-between border-b border-[#ECECEC] px-5 py-4">
          <h2 id="collection-schedule-title" className="text-base font-semibold">
            定时设置
          </h2>
          <button
            type="button"
            aria-label="关闭定时设置"
            disabled={busy}
            className="rounded-full p-2 text-[#555555] hover:bg-[#F4F4F5] disabled:opacity-50"
            onClick={onClose}
          >
            <X aria-hidden className="size-4" />
          </button>
        </header>
        <div className="scrollbar-sleek flex-1 overflow-y-auto px-5 py-4">
          <section aria-labelledby="recommended-schedule-title" className="space-y-3">
            <div>
              <h3 id="recommended-schedule-title" className="text-sm font-semibold">
                一键套用推荐错峰定时
              </h3>
              <p className="mt-1 text-xs text-[#666666]">
                自动错开 30 分钟以上、避开午晚高峰防限流，可按需勾选微调
              </p>
            </div>
            <ul className="divide-y divide-[#ECECEC] rounded-xl border border-[#ECECEC]">
              {RECOMMENDED_STAGGERED_SCHEDULES.map((item) => {
                const status = saveStates[item.taskKey]
                const failed =
                  status && status !== 'queued' && status !== 'saving' && status !== 'saved'
                return (
                  <li key={item.taskKey} className="flex items-center gap-3 px-3 py-2.5">
                    <label className="flex min-w-0 flex-1 items-start gap-2">
                      <input
                        type="checkbox"
                        aria-label={item.name}
                        className="mt-0.5 size-4 shrink-0 accent-[#EA580C]"
                        checked={selected.has(item.taskKey)}
                        disabled={busy}
                        onChange={() => toggle(item.taskKey)}
                      />
                      <span className="space-y-0.5">
                        <span className="block text-sm font-medium">{item.name}</span>
                        {item.note ? (
                          <span className="block text-xs text-[#666666]">{item.note}</span>
                        ) : null}
                        {status ? (
                          <span
                            className={cn('block text-xs', {
                              'text-[#047857]': status === 'saved',
                              'text-[#9A3412]': failed,
                              'text-[#555555]': status === 'queued' || status === 'saving'
                            })}
                          >
                            {SAVE_STATUS[status]}
                          </span>
                        ) : null}
                      </span>
                    </label>
                    <span className="shrink-0 rounded-full bg-[#FFF0E5] px-2.5 py-0.5 text-xs text-[#9A3412] tabular-nums">
                      每日 {item.time}
                    </span>
                  </li>
                )
              })}
            </ul>
            <button
              type="button"
              className={cn(PRIMARY_BUTTON, 'w-full')}
              disabled={!selectedItems.length || busy}
              onClick={() => void applyRecommendations()}
            >
              一键套用推荐错峰（已选 {selectedItems.length} 项）
            </button>
            <p aria-live="polite" className="empty:hidden text-xs text-[#555555]">
              {progress}
            </p>
          </section>
          <section
            aria-labelledby="schedule-instruction-title"
            className="mt-5 space-y-3 border-t border-[#ECECEC] pt-4"
          >
            <div>
              <h3 id="schedule-instruction-title" className="text-sm font-semibold">
                一句话让 AI 调定时
              </h3>
              <p className="mt-1 text-xs text-[#666666]">
                输入您的调整想法，交由采集总管按权限和防限流规则安全执行
              </p>
            </div>
            <textarea
              rows={3}
              aria-label="一句话调整采集定时"
              placeholder="例如：把骑手超时和申诉安全改成每天 09:30 和 16:00，薪资先关掉"
              className="w-full rounded-xl border border-[#ECECEC] p-3 text-sm focus-visible:outline-[#C2410C]"
              value={instruction}
              disabled={busy}
              onChange={(event) => setInstruction(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {AI_SCHEDULE_QUICK_EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="rounded-full bg-[#F4F4F5] px-2.5 py-1 text-left text-xs text-[#555555] hover:bg-[#FFF0E5] disabled:opacity-50"
                  disabled={busy}
                  onClick={() => setInstruction(example)}
                >
                  {example}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={cn(WARM_SCHEDULE_BUTTON, 'w-full')}
              disabled={!instruction.trim() || busy}
              onClick={() => void sendInstruction()}
            >
              交给 AI 执行
            </button>
          </section>
        </div>
      </div>
    </div>
  )
}
