import { useCallback } from 'react'
import { translate } from '@/i18n/i18n'
import {
  cleanGeminiPageTitle,
  decideDispatchGeminiUrlAutoBind,
  isGeminiChatConversationUrl,
  isSameGeminiUrl
} from '../../../../shared/dispatch/dispatch-session-binding'
import {
  buildReturnToGeminiMessage,
  formatGeminiShortLabel,
  getDispatchState,
  summarizePromptTitle,
  updateDispatchTask,
  upsertDispatchNotebook,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'
import {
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
        if (mode === 'new-tab') {
          const anchor = activeWindow
          if (!anchor || anchor.kind !== 'project' || !anchor.worktreeId) {
            setSwitchOpen(true)
            showNotice('先在右侧选一个项目，再新开标签页派发', 'warn')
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
          updateDispatchTask(activeTask.id, (prev) => ({
            ...prev,
            title: prev.title === '新任务' ? summarizePromptTitle(content) : prev.title,
            windows: [...prev.windows, launched.window],
            activeWindowIndex: prev.windows.length,
            updatedAt: Date.now()
          }))
          if (launched.promptOutcome !== 'not-delivered') {
            setPrompt('')
            setSuggestedAction(null)
            onDispatchSuccess?.()
          }
          showNotice(
            launched.warning ||
              `已新开子标签页并派发到「${anchor.hostLabel} · ${anchor.repoName || anchor.worktreeName}」`,
            launched.warning ? 'warn' : 'ok'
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
          updateDispatchTask(activeTask.id, (prev) => ({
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
            onDispatchSuccess?.()
          }
          showNotice(
            launched.warning || `${verb}并派发给「${launched.window.label}」`,
            launched.warning ? 'warn' : 'ok'
          )
        }

        const isPendingNew =
          activeWindow.kind === 'project' &&
          !activeWindow.tabId &&
          !activeWindow.paneKey &&
          !activeWindow.terminalHandle &&
          !activeWindow.orcaSessionId &&
          Boolean(activeWindow.worktreeId)
        if (isPendingNew && activeWindow.worktreeId) {
          await launchMainWindow(activeWindow, '已启动主窗口')
          return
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
      const summary = await readDispatchWindowResult(win)
      const message = buildReturnToGeminiMessage(win, summary)
      const filled = await geminiRef.current?.fillInput(message, { taskId: task.id })
      if (filled?.ok) {
        showNotice('已直接填回此任务绑定的 Gemini 输入框，确认后按回车发送。')
      } else if (filled?.usedClipboard) {
        showNotice('未找到 Gemini 输入框，已复制到剪贴板，按 Ctrl+V 粘贴即可。', 'warn')
      } else {
        showNotice('未能自动填入或复制，请点「看窗口」手动复制结果。', 'warn')
      }
    },
    [geminiRef, showNotice]
  )

  const handleBookmarkCurrent = useCallback(
    (url: string, title: string) => {
      const cleanName = title.replace(/\s*[-|·]\s*Google Gemini$/i, '').trim() || '常用笔记本'
      const entry = upsertDispatchNotebook(cleanName, url)
      if (activeTask) {
        updateDispatchTask(activeTask.id, (prev) => ({
          ...prev,
          notebookId: entry.id,
          notebookName: entry.name
        }))
      }
      showNotice(`已收藏笔记本「${entry.name}」，下次新建任务可直接选它。`)
    },
    [activeTask, showNotice]
  )

  const handleBindCurrentToTask = useCallback(
    (taskId: string, url: string, title: string) => {
      if (!taskId || !url.includes('gemini.google.com')) {
        return
      }
      const cleanTitle = cleanGeminiPageTitle(title)
      updateDispatchTask(taskId, (prev) => ({
        ...prev,
        geminiUrl: url,
        geminiTitle: cleanTitle || prev.geminiTitle,
        updatedAt: Date.now()
      }))
      showNotice(cleanTitle ? `已绑定当前对话「${cleanTitle}」` : '已绑定当前 Gemini 对话')
    },
    [showNotice]
  )

  const handleConversationUrlChange = useCallback((taskId: string, url: string, title: string) => {
    if (!taskId || !url.includes('gemini.google.com')) {
      return
    }
    const allTasks = getDispatchState().tasks
    const current = allTasks.find((t) => t.id === taskId)
    if (!current) {
      return
    }
    const decision = decideDispatchGeminiUrlAutoBind({ tasks: allTasks, task: current, url })
    if (decision.kind !== 'auto-bind' && decision.kind !== 'update-title') {
      return
    }
    const cleanTitle = cleanGeminiPageTitle(title)
    updateDispatchTask(taskId, (prev) => {
      const nextTitle = cleanTitle || prev.geminiTitle
      if (decision.kind === 'update-title') {
        return prev.geminiTitle === nextTitle ? prev : { ...prev, geminiTitle: nextTitle }
      }
      return {
        ...prev,
        geminiUrl: url,
        geminiTitle: nextTitle,
        updatedAt: Date.now()
      }
    })
  }, [])

  return {
    handleDispatchPrompt,
    handleReturnToGemini,
    handleBookmarkCurrent,
    handleBindCurrentToTask,
    handleConversationUrlChange,
    formatGeminiShortLabel
  }
}
