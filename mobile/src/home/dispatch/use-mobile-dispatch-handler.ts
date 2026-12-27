import { useCallback } from 'react'
import {
  summarizePromptTitle,
  type DispatchTask,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { MobileHomeData } from '../use-mobile-home-data'
import { openNewMobileTabAndDispatch, sendToMobileDispatchWindow } from './mobile-dispatch-actions'
import { openNewMobileBotTabAndDispatch } from './mobile-dispatch-bot-launch'
import { tryAnswerActiveMobileDispatchNeedsYou } from './mobile-dispatch-needs-you-state'
import { updateMobileDispatchTask } from './mobile-dispatch-store'

export function useMobileDispatchHandler(args: {
  data: MobileHomeData
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  prompt: string
  setPrompt: (value: string) => void
  setSuggestedAction: (value: 'send-bound' | 'new-tab' | null) => void
  setCreating: (value: boolean) => void
  setBusy: (value: boolean) => void
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
  onDispatchSuccess?: (sentText?: string) => void
}) {
  const t = useMobileTranslation()
  const {
    data,
    activeTask,
    activeWindow,
    prompt,
    setPrompt,
    setSuggestedAction,
    setCreating,
    setBusy,
    setNotice,
    onDispatchSuccess
  } = args

  return useCallback(
    async (mode: 'send-bound' | 'new-tab') => {
      const content = prompt.trim()
      if (!content || !activeTask || !activeWindow) {
        setCreating(!activeTask || !activeWindow)
        setNotice({ tone: 'warn', text: !content ? '请先输入内容' : '请先新建任务并绑定窗口' })
        return
      }
      setBusy(true)
      try {
        const isPendingNew =
          mode === 'send-bound' &&
          activeWindow.kind === 'project' &&
          !activeWindow.tabId &&
          !activeWindow.paneKey &&
          !activeWindow.terminalHandle &&
          !activeWindow.orcaSessionId &&
          Boolean(activeWindow.worktreeId)
        if (mode === 'new-tab' && activeWindow.kind === 'bot' && activeWindow.botId) {
          const launched = await openNewMobileBotTabAndDispatch({
            data,
            hostRuntimeId: activeWindow.hostRuntimeId,
            hostLabel: activeWindow.hostLabel,
            botId: activeWindow.botId,
            botName: activeWindow.botName || 'Bot',
            worktreeId: activeWindow.worktreeId,
            prompt: content
          })
          updateMobileDispatchTask(activeTask.id, (prev) => ({
            ...prev,
            title: prev.title === '新任务' ? summarizePromptTitle(content) : prev.title,
            windows: [...prev.windows, launched.window],
            activeWindowIndex: prev.windows.length,
            updatedAt: Date.now()
          }))
          if (launched.promptOutcome !== 'not-delivered') {
            setPrompt('')
            setSuggestedAction(null)
            onDispatchSuccess?.(content)
          }
          setNotice({
            tone: launched.warning ? 'warn' : 'ok',
            text: launched.warning || `已给 Bot「${activeWindow.botName || 'Bot'}」新开子对话并派发`
          })
          return
        }
        if (mode === 'new-tab' || isPendingNew) {
          if (activeWindow.kind !== 'project' || !activeWindow.worktreeId) {
            setNotice({ tone: 'warn', text: '请先绑定一个项目或 Bot 窗口' })
            return
          }
          const launched = await openNewMobileTabAndDispatch({
            data,
            hostRuntimeId: activeWindow.hostRuntimeId,
            hostLabel: activeWindow.hostLabel,
            worktreeId: activeWindow.worktreeId,
            worktreeName: activeWindow.worktreeName || activeWindow.repoName || 'Project',
            repoName: activeWindow.repoName,
            agent:
              activeWindow.agent &&
              activeWindow.agent !== 'terminal' &&
              activeWindow.agent !== 'agent'
                ? activeWindow.agent
                : 'antigravity',
            prompt: content,
            label:
              mode === 'new-tab'
                ? t('dispatch.subTabLabel', '{{host}} · {{project}} · Tab {{index}}', {
                    host: activeWindow.hostLabel,
                    project: activeWindow.repoName || activeWindow.worktreeName || '',
                    index: activeTask.windows.length + 1
                  })
                : t('dispatch.mainWindowLabel', '{{host}} · {{project}} · Main', {
                    host: activeWindow.hostLabel,
                    project: activeWindow.repoName || activeWindow.worktreeName || ''
                  })
          })
          updateMobileDispatchTask(activeTask.id, (prev) => ({
            ...prev,
            title: prev.title === '新任务' ? summarizePromptTitle(content) : prev.title,
            windows:
              mode === 'new-tab'
                ? [...prev.windows, launched.window]
                : prev.windows.map((w, idx) =>
                    idx === prev.activeWindowIndex ? launched.window : w
                  ),
            activeWindowIndex: mode === 'new-tab' ? prev.windows.length : prev.activeWindowIndex,
            updatedAt: Date.now()
          }))
          if (launched.promptOutcome !== 'not-delivered') {
            setPrompt('')
            setSuggestedAction(null)
            onDispatchSuccess?.(content)
          }
          setNotice({ tone: launched.warning ? 'warn' : 'ok', text: launched.warning || '已派发' })
          return
        }
        if (activeWindow.kind === 'bot' && activeWindow.botId) {
          const answered = await tryAnswerActiveMobileDispatchNeedsYou({
            botId: activeWindow.botId,
            sessionId: activeWindow.orcaSessionId ?? activeWindow.botSessionId ?? null,
            text: content
          })
          if (answered.answered) {
            setPrompt('')
            setSuggestedAction(null)
            onDispatchSuccess?.(content)
            setNotice({
              tone: 'ok',
              text: `已作为审批回复提交给「${answered.botName ?? activeWindow.botName ?? 'Bot'}」，审批已关闭并开始执行`
            })
            return
          }
        }
        const res = await sendToMobileDispatchWindow(data, activeWindow, content)
        if (
          !res.ok &&
          res.missingSession &&
          !activeWindow.orcaSessionId &&
          activeWindow.kind === 'project' &&
          activeWindow.worktreeId
        ) {
          const launched = await openNewMobileTabAndDispatch({
            data,
            hostRuntimeId: activeWindow.hostRuntimeId,
            hostLabel: activeWindow.hostLabel,
            worktreeId: activeWindow.worktreeId,
            worktreeName: activeWindow.worktreeName || activeWindow.repoName || 'Project',
            repoName: activeWindow.repoName,
            agent:
              activeWindow.agent &&
              activeWindow.agent !== 'terminal' &&
              activeWindow.agent !== 'agent'
                ? activeWindow.agent
                : 'antigravity',
            prompt: content,
            label: t('dispatch.mainWindowLabel', '{{host}} · {{project}} · Main', {
              host: activeWindow.hostLabel,
              project: activeWindow.repoName || activeWindow.worktreeName || ''
            })
          })
          updateMobileDispatchTask(activeTask.id, (prev) => ({
            ...prev,
            title: prev.title === '新任务' ? summarizePromptTitle(content) : prev.title,
            windows: prev.windows.map((w, idx) =>
              idx === prev.activeWindowIndex ? launched.window : w
            ),
            updatedAt: Date.now()
          }))
          if (launched.promptOutcome !== 'not-delivered') {
            setPrompt('')
            setSuggestedAction(null)
            onDispatchSuccess?.(content)
          }
          setNotice({ tone: launched.warning ? 'warn' : 'ok', text: launched.warning || '已派发' })
          return
        }
        updateMobileDispatchTask(activeTask.id, (prev) => ({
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
          setPrompt('')
          setSuggestedAction(null)
          onDispatchSuccess?.(content)
        }
        setNotice({ tone: res.ok ? 'ok' : 'warn', text: res.note })
      } catch (error) {
        setNotice({ tone: 'warn', text: error instanceof Error ? error.message : '派发失败' })
      } finally {
        setBusy(false)
      }
    },
    [
      activeTask,
      activeWindow,
      data,
      onDispatchSuccess,
      prompt,
      setBusy,
      setCreating,
      setNotice,
      setPrompt,
      setSuggestedAction,
      t
    ]
  )
}
