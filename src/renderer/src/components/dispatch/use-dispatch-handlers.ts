import { useCallback } from 'react'
import { translate } from '@/i18n/i18n'
import {
  isGeminiChatConversationUrl,
  isSameGeminiUrl
} from '../../../../shared/dispatch/dispatch-session-binding'
import { consumeDispatchApprovalDecision } from '../../../../shared/dispatch/dispatch-return-sanitize'
import { markSentToOrca } from '../../../../shared/dispatch/dispatch-sent-marks'
import { tryAnswerActiveDispatchNeedsYou } from './DispatchBotNeedsYouDock'
import {
  bindDesktopDispatchGeminiUrl,
  bookmarkDesktopDispatchNotebook
} from './dispatch-return-bridge'
import {
  buildReturnToGeminiMessage,
  formatGeminiShortLabel,
  summarizePromptTitle,
  updateDispatchTask,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'
import { applyDesktopConversationUrlChange } from './dispatch-split-state'
import {
  openNewBotTabAndDispatch,
  openNewTabAndDispatch,
  readDispatchWindowResult,
  sendToDispatchWindow
} from './dispatch-actions'
import type { DispatchGeminiPaneHandle } from './DispatchGeminiPane'

export function useDispatchHandlers(args: {
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  prompt: string
  geminiRef: React.RefObject<DispatchGeminiPaneHandle | null>
  setPrompt: (value: string) => void
  setSuggestedAction: (value: 'send-bound' | 'new-tab' | null) => void
  setCreating: (value: boolean) => void
  setSwitchOpen: (value: boolean) => void
  setBusy: (value: boolean) => void
  onDispatchSuccess?: () => void
  showNotice: (text: string, tone?: 'ok' | 'warn') => void
}) {
  const {
    activeTask,
    activeWindow,
    prompt,
    geminiRef,
    setPrompt,
    setSuggestedAction,
    setCreating,
    setSwitchOpen,
    setBusy,
    onDispatchSuccess,
    showNotice
  } = args

  const handleDispatchPrompt = useCallback(
    async (mode: 'send-bound' | 'new-tab') => {
      const content = prompt.trim()
      if (!content) {
        showNotice('请先输入或从 Gemini 填入一点内容', 'warn')
        return
      }
      if (!activeTask) {
        setCreating(true)
        showNotice('请先新建一条任务并绑定电脑与项目', 'warn')
        return
      }
      setBusy(true)
      try {
        const commitLaunch = (
          launched: Awaited<ReturnType<typeof openNewTabAndDispatch>>,
          okMessage: string,
          append: boolean
        ) => {
          updateDispatchTask(activeTask.id, (prev) => ({
            ...prev,
            title: prev.title === '新任务' ? summarizePromptTitle(content) : prev.title,
            windows: append
              ? [...prev.windows, launched.window]
              : prev.windows.map((w, idx) =>
                  idx === prev.activeWindowIndex ? launched.window : w
                ),
            activeWindowIndex: append ? prev.windows.length : prev.activeWindowIndex,
            updatedAt: Date.now()
          }))
          if (launched.promptOutcome !== 'not-delivered') {
            geminiRef.current?.markSent?.(content, activeTask.id)
            setPrompt('')
            setSuggestedAction(null)
            onDispatchSuccess?.()
          }
          showNotice(launched.warning || okMessage, launched.warning ? 'warn' : 'ok')
        }

        if (mode === 'new-tab') {
          const anchor = activeWindow
          if (anchor?.kind === 'bot' && anchor.botId) {
            const launched = await openNewBotTabAndDispatch({
              hostRuntimeId: anchor.hostRuntimeId,
              hostLabel: anchor.hostLabel,
              botId: anchor.botId,
              botName: anchor.botName || 'Bot',
              worktreeId: anchor.worktreeId,
              prompt: content
            })
            commitLaunch(
              launched,
              `已给 Bot「${anchor.botName || 'Bot'}」新开独立子对话并派发`,
              true
            )
            return
          }
          if (!anchor || anchor.kind !== 'project' || !anchor.worktreeId) {
            setSwitchOpen(true)
            showNotice('先在右侧选一个项目或 Bot，再新开标签页派发', 'warn')
            return
          }
          const launched = await openNewTabAndDispatch({
            hostRuntimeId: anchor.hostRuntimeId,
            hostLabel: anchor.hostLabel,
            repoId: anchor.repoId,
            repoName: anchor.repoName,
            worktreeId: anchor.worktreeId,
            worktreeName: anchor.worktreeName || anchor.repoName || '项目',
            agent:
              anchor.agent && anchor.agent !== 'terminal' && anchor.agent !== 'agent'
                ? anchor.agent
                : 'antigravity',
            prompt: content,
            label: translate('dispatch.subTabLabel', '{{host}} · {{project}} · Tab {{index}}', {
              host: anchor.hostLabel,
              project: anchor.repoName || anchor.worktreeName || '',
              index: activeTask.windows.length + 1
            })
          })
          commitLaunch(
            launched,
            `已新开子标签页并派发到「${anchor.hostLabel} · ${anchor.repoName || anchor.worktreeName}」`,
            true
          )
          return
        }

        if (!activeWindow) {
          setSwitchOpen(true)
          showNotice('请先绑定一个干活窗口', 'warn')
          return
        }
        const launchMainWindow = async (win: DispatchWindowRef, verb: string) => {
          const agent =
            win.agent && win.agent !== 'terminal' && win.agent !== 'agent'
              ? win.agent
              : 'antigravity'
          const launched = await openNewTabAndDispatch({
            hostRuntimeId: win.hostRuntimeId,
            hostLabel: win.hostLabel,
            repoId: win.repoId,
            repoName: win.repoName,
            worktreeId: win.worktreeId!,
            worktreeName: win.worktreeName || win.repoName || '项目',
            agent,
            prompt: content,
            label: translate('dispatch.mainWindowLabel', '{{host}} · {{project}} · Main', {
              host: win.hostLabel,
              project: win.repoName || win.worktreeName || ''
            })
          })
          commitLaunch(launched, `${verb}并派发给「${launched.window.label}」`, false)
        }

        const isPendingNew =
          activeWindow.kind === 'project' &&
          Boolean(activeWindow.worktreeId) &&
          !(
            activeWindow.tabId ||
            activeWindow.paneKey ||
            activeWindow.terminalHandle ||
            activeWindow.orcaSessionId
          )
        if (isPendingNew && activeWindow.worktreeId) {
          await launchMainWindow(activeWindow, '已启动主窗口')
          return
        }
        if (activeWindow.kind === 'bot' && activeWindow.botId) {
          const answered = await tryAnswerActiveDispatchNeedsYou({
            botId: activeWindow.botId,
            sessionId: activeWindow.orcaSessionId ?? activeWindow.botSessionId ?? null,
            text: content
          })
          if (answered.answered) {
            markSentToOrca(content)
            geminiRef.current?.markSent?.(content, activeTask.id)
            setPrompt('')
            setSuggestedAction(null)
            onDispatchSuccess?.()
            showNotice(
              `已作为审批回复提交给「${answered.botName ?? activeWindow.botName ?? 'Bot'}」，审批已关闭并开始执行`
            )
            return
          }
        }
        const res = await sendToDispatchWindow(activeWindow, content)
        if (
          !res.ok &&
          res.missingSession &&
          !activeWindow.orcaSessionId &&
          activeWindow.kind === 'project' &&
          activeWindow.worktreeId
        ) {
          await launchMainWindow(activeWindow, '已启动聊天窗口')
          return
        }
        updateDispatchTask(activeTask.id, (prev) => ({
          ...prev,
          windows: prev.windows.map((w, idx) =>
            idx === prev.activeWindowIndex
              ? {
                  ...w,
                  ...(res.resolvedSessionId ? { orcaSessionId: res.resolvedSessionId } : {}),
                  ...(res.ok ? { status: 'working' as const } : {})
                }
              : w
          ),
          updatedAt: Date.now()
        }))
        if (res.ok) {
          markSentToOrca(content)
          geminiRef.current?.markSent?.(content, activeTask.id)
          setPrompt('')
          setSuggestedAction(null)
          onDispatchSuccess?.()
        }
        showNotice(res.note, res.ok ? 'ok' : 'warn')
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '派发失败，请稍后重试', 'warn')
      } finally {
        setBusy(false)
      }
    },
    [
      activeTask,
      activeWindow,
      geminiRef,
      onDispatchSuccess,
      prompt,
      setBusy,
      setCreating,
      setPrompt,
      setSuggestedAction,
      setSwitchOpen,
      showNotice
    ]
  )

  const handleReturnToGemini = useCallback(
    async (task: DispatchTask, win: DispatchWindowRef) => {
      const cur = geminiRef.current?.getCurrent(task.id)
      if (
        isGeminiChatConversationUrl(task.geminiUrl) &&
        !isSameGeminiUrl(cur?.url, task.geminiUrl)
      ) {
        geminiRef.current?.navigate(task.geminiUrl, { taskId: task.id })
      }
      const summary = await readDispatchWindowResult(win, { markReturned: true })
      const approval = consumeDispatchApprovalDecision({
        taskId: task.id,
        sessionId: win.orcaSessionId ?? win.botSessionId ?? null
      })
      const filled = await geminiRef.current?.fillInput(
        buildReturnToGeminiMessage(win, summary, approval),
        { taskId: task.id }
      )
      showNotice(
        filled?.ok
          ? '已直接填回此任务绑定的 Gemini 输入框，确认后按回车发送。'
          : filled?.usedClipboard
            ? '未找到 Gemini 输入框，已复制到剪贴板，按 Ctrl+V 粘贴即可。'
            : '未能自动填入或复制，请点「看窗口」手动复制结果。',
        filled?.ok ? 'ok' : 'warn'
      )
    },
    [geminiRef, showNotice]
  )

  const handleBookmarkCurrent = useCallback(
    (url: string, title: string) =>
      bookmarkDesktopDispatchNotebook(activeTask, url, title, showNotice),
    [activeTask, showNotice]
  )

  const handleBindCurrentToTask = useCallback(
    (taskId: string, url: string, title: string) =>
      bindDesktopDispatchGeminiUrl(taskId, url, title, showNotice),
    [showNotice]
  )

  return {
    handleDispatchPrompt,
    handleReturnToGemini,
    handleBookmarkCurrent,
    handleBindCurrentToTask,
    handleConversationUrlChange: applyDesktopConversationUrlChange,
    formatGeminiShortLabel
  }
}
