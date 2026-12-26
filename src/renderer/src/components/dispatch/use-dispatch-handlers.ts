import { useCallback } from 'react'
import { translate } from '@/i18n/i18n'
import {
  buildReturnToGeminiMessage,
  DEFAULT_GEMINI_URL,
  formatGeminiShortLabel,
  isGeminiConversationUrl,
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
        const isPendingNew =
          activeWindow.kind === 'project' &&
          !activeWindow.tabId &&
          !activeWindow.paneKey &&
          !activeWindow.terminalHandle &&
          !activeWindow.orcaSessionId &&
          Boolean(activeWindow.worktreeId)
        if (isPendingNew && activeWindow.worktreeId) {
          const launched = await openNewTabAndDispatch({
            hostRuntimeId: activeWindow.hostRuntimeId,
            hostLabel: activeWindow.hostLabel,
            repoId: activeWindow.repoId,
            repoName: activeWindow.repoName,
            worktreeId: activeWindow.worktreeId,
            worktreeName: activeWindow.worktreeName || activeWindow.repoName || '项目',
            agent: activeWindow.agent || 'antigravity',
            prompt: content,
            label: translate('dispatch.mainWindowLabel', '{{host}} · {{project}} · Main', {
              host: activeWindow.hostLabel,
              project: activeWindow.repoName || activeWindow.worktreeName || ''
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
            launched.warning || `已启动主窗口并派发给「${launched.window.label}」`,
            launched.warning ? 'warn' : 'ok'
          )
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
          const launched = await openNewTabAndDispatch({
            hostRuntimeId: activeWindow.hostRuntimeId,
            hostLabel: activeWindow.hostLabel,
            repoId: activeWindow.repoId,
            repoName: activeWindow.repoName,
            worktreeId: activeWindow.worktreeId,
            worktreeName: activeWindow.worktreeName || activeWindow.repoName || '项目',
            agent:
              activeWindow.agent &&
              activeWindow.agent !== 'terminal' &&
              activeWindow.agent !== 'agent'
                ? activeWindow.agent
                : 'antigravity',
            prompt: content,
            label: translate('dispatch.mainWindowLabel', '{{host}} · {{project}} · Main', {
              host: activeWindow.hostLabel,
              project: activeWindow.repoName || activeWindow.worktreeName || ''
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
            launched.warning || `已启动聊天窗口并派发给「${launched.window.label}」`,
            launched.warning ? 'warn' : 'ok'
          )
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
      geminiRef.current?.navigate(task.geminiUrl)
      const summary = await readDispatchWindowResult(win)
      const message = buildReturnToGeminiMessage(win, summary)
      const filled = await geminiRef.current?.fillInput(message)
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

  const handleConversationUrlChange = useCallback((taskId: string, url: string, title: string) => {
    if (!taskId || !url.includes('gemini.google.com')) {
      return
    }
    updateDispatchTask(taskId, (prev) => {
      const shouldUpdate = isGeminiConversationUrl(url) || prev.geminiUrl === DEFAULT_GEMINI_URL
      if (!shouldUpdate || (prev.geminiUrl === url && prev.geminiTitle === title)) {
        return prev
      }
      const urlChanged = prev.geminiUrl !== url
      return {
        ...prev,
        geminiUrl: url,
        geminiTitle: title || prev.geminiTitle,
        ...(urlChanged ? { updatedAt: Date.now() } : {})
      }
    })
  }, [])

  return {
    handleDispatchPrompt,
    handleReturnToGemini,
    handleBookmarkCurrent,
    handleConversationUrlChange,
    formatGeminiShortLabel
  }
}
