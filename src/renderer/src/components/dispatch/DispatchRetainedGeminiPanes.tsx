import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Link2, RotateCcw } from 'lucide-react'
import {
  decideDispatchGeminiUrlAutoBind,
  hasDuplicateDispatchGeminiUrl,
  isGeminiChatConversationUrl,
  isSameGeminiUrl
} from '../../../../shared/dispatch/dispatch-session-binding'
import { DEFAULT_GEMINI_URL, type DispatchTask } from './dispatch-model'
import { DispatchGeminiPane, type DispatchGeminiPaneHandle } from './DispatchGeminiPane'

const MAX_RETAINED_GEMINI_PANES = 6

type Props = {
  pageVisible?: boolean
  tasks: readonly DispatchTask[]
  activeTask: DispatchTask | null
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (taskId: string, url: string, title: string) => void
  onBindCurrentToTask: (taskId: string, url: string, title: string) => void
  onSelectTask: (taskId: string) => void
  onFocus?: () => void
}

/** Keeps an isolated, retained Gemini <webview> per visited task so switching tasks is instant and never cross-contaminates URLs. */
export const DispatchRetainedGeminiPanes = React.forwardRef<DispatchGeminiPaneHandle, Props>(
  function DispatchRetainedGeminiPanes(
    {
      pageVisible = true,
      tasks,
      activeTask,
      onActionFromGemini,
      onConversationUrlChange,
      onBindCurrentToTask,
      onSelectTask,
      onFocus
    },
    ref
  ): React.JSX.Element {
    const activeId = activeTask?.id ?? '__default__'
    const [retainedIds, setRetainedIds] = useState<string[]>(() => [activeId])
    const [liveUrlByTaskId, setLiveUrlByTaskId] = useState<Record<string, string>>({})
    const handlesRef = useRef(new Map<string, DispatchGeminiPaneHandle>())

    useEffect(() => {
      const validIds = new Set(tasks.map((t) => t.id))
      setRetainedIds((prev) => {
        const filtered = prev.filter((id) => id === '__default__' || validIds.has(id))
        const withoutActive = filtered.filter((id) => id !== activeId)
        const next = [activeId, ...withoutActive].slice(0, MAX_RETAINED_GEMINI_PANES)
        if (next.length === prev.length && next.every((id, i) => id === prev[i])) {
          return prev
        }
        return next
      })
    }, [activeId, tasks])

    useImperativeHandle(ref, () => {
      const getTarget = (taskId?: string) =>
        (taskId ? handlesRef.current.get(taskId) : null) ?? handlesRef.current.get(activeId) ?? null
      return {
        fillInput: async (text, options) =>
          (await getTarget(options?.taskId)?.fillInput(text, options)) ?? {
            ok: false,
            usedClipboard: false
          },
        markSent: (text, taskId) => getTarget(taskId)?.markSent?.(text, taskId),
        navigate: (url, options) => getTarget(options?.taskId)?.navigate(url, options) ?? false,
        goBack: () => getTarget()?.goBack(),
        reload: () => getTarget()?.reload(),
        rescanNotebooks: async () => (await getTarget()?.rescanNotebooks()) ?? { count: 0 },
        activateNotebook: (name) => getTarget()?.activateNotebook(name),
        openLoginModal: () => getTarget()?.openLoginModal(),
        getCurrent: (taskId) => {
          const targetTask = taskId ? tasks.find((item) => item.id === taskId) : activeTask
          return (
            getTarget(taskId)?.getCurrent() ?? {
              url: targetTask?.geminiUrl ?? DEFAULT_GEMINI_URL,
              title: targetTask?.geminiTitle ?? 'Google Gemini'
            }
          )
        }
      }
    }, [activeId, activeTask, tasks])

    const liveUrl = liveUrlByTaskId[activeId] ?? activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL
    const bindingMismatch = useMemo(() => {
      if (!activeTask) {
        return null
      }
      const decision = decideDispatchGeminiUrlAutoBind({
        tasks,
        task: activeTask,
        url: liveUrl
      })
      if (decision.kind === 'owned-by-other') {
        return { kind: 'owned-by-other' as const, ownerTask: decision.ownerTask }
      }
      const sameUrl = isSameGeminiUrl(liveUrl, activeTask.geminiUrl)
      if (decision.kind === 'diverged' && !sameUrl && isGeminiChatConversationUrl(liveUrl)) {
        return { kind: 'diverged' as const }
      }
      if (isGeminiChatConversationUrl(activeTask.geminiUrl) && !sameUrl) {
        return { kind: 'off-bound' as const }
      }
      return null
    }, [activeTask, liveUrl, tasks])

    const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])

    return (
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {activeTask && bindingMismatch ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border bg-muted/50 px-2.5 py-1 text-2xs">
            <span className="min-w-0 truncate text-muted-foreground">
              {bindingMismatch.kind === 'owned-by-other'
                ? `此对话已绑定「${bindingMismatch.ownerTask.title}」`
                : `当前页与「${activeTask.title}」绑定对话不一致`}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {bindingMismatch.kind === 'owned-by-other' ? (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onSelectTask(bindingMismatch.ownerTask.id)}
                >
                  {`切到「${bindingMismatch.ownerTask.title}」`}
                </Button>
              ) : null}
              {isGeminiChatConversationUrl(liveUrl) ? (
                <Button
                  variant="default"
                  size="xs"
                  onClick={() => {
                    const cur = handlesRef.current.get(activeId)?.getCurrent()
                    onBindCurrentToTask(
                      activeTask.id,
                      cur?.url || liveUrl,
                      cur?.title || activeTask.geminiTitle
                    )
                  }}
                >
                  <Link2 className="size-3" />
                  <span>绑定当前对话</span>
                </Button>
              ) : null}
              {isGeminiChatConversationUrl(activeTask.geminiUrl) ? (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => handlesRef.current.get(activeId)?.navigate(activeTask.geminiUrl)}
                >
                  <RotateCcw className="size-3" />
                  <span>回到绑定对话</span>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {retainedIds.map((id) => {
            const task = id === '__default__' ? null : (taskById.get(id) ?? null)
            if (id !== '__default__' && !task) {
              return null
            }
            const isActive = id === activeId
            const hasDuplicate = task ? hasDuplicateDispatchGeminiUrl(tasks, task) : false
            return (
              <div
                key={id}
                className={
                  isActive
                    ? 'relative z-10 flex min-h-0 min-w-0 flex-1 flex-col'
                    : 'pointer-events-none invisible absolute inset-0 z-0 flex opacity-0'
                }
                inert={!isActive}
                aria-hidden={!isActive}
              >
                <DispatchGeminiPane
                  ref={(handle) => {
                    if (handle) {
                      handlesRef.current.set(id, handle)
                    } else {
                      handlesRef.current.delete(id)
                    }
                  }}
                  browserPageId={
                    id === '__default__' ? 'dispatch-gemini-pane' : `dispatch-gemini-${id}`
                  }
                  visible={pageVisible && isActive}
                  taskId={task?.id ?? null}
                  targetUrl={task?.geminiUrl ?? DEFAULT_GEMINI_URL}
                  notebookName={task?.notebookName ?? null}
                  hasDuplicateUrl={hasDuplicate}
                  onActionFromGemini={onActionFromGemini}
                  onConversationUrlChange={onConversationUrlChange}
                  onUrlStateChange={(url) =>
                    setLiveUrlByTaskId((prev) => (prev[id] === url ? prev : { ...prev, [id]: url }))
                  }
                  onFocus={onFocus}
                />
              </div>
            )
          })}
        </div>
      </div>
    )
  }
)
