import { Linking } from 'react-native'
import type { GeminiHubViewMode } from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import {
  cleanGeminiPageTitle,
  decideDispatchGeminiUrlAutoBind
} from '../../../../src/shared/dispatch/dispatch-session-binding'
import {
  buildReturnToGeminiMessage,
  createDispatchId,
  isDispatchTaskClosed,
  type DispatchTask,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { consumeDispatchApprovalDecision } from '../../../../src/shared/dispatch/dispatch-return-sanitize'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchWindowResult } from './mobile-dispatch-actions'
import { acknowledgeMobileDispatchWindow } from './use-mobile-dispatch-bot-item-states'
import { openNewMobileBotTabAndDispatch } from './mobile-dispatch-bot-launch'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'
import type { MobileCreateTaskPayload } from './MobileDispatchWizardSheet'
import {
  addMobileDispatchTask,
  getMobileDispatchState,
  removeMobileDispatchTask,
  selectMobileDispatchTask,
  updateMobileDispatchTask,
  upsertMobileDispatchNotebook
} from './mobile-dispatch-store'

export function bindMobileDispatchGeminiUrl(
  taskId: string,
  url: string,
  title: string,
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
): void {
  if (!taskId || !url.includes('gemini.google.com')) {
    return
  }
  const cleanTitle = cleanGeminiPageTitle(title)
  updateMobileDispatchTask(taskId, (prev) => ({
    ...prev,
    geminiUrl: url,
    geminiTitle: cleanTitle || prev.geminiTitle,
    updatedAt: Date.now()
  }))
  setNotice({
    tone: 'ok',
    text: cleanTitle ? `已绑定当前对话「${cleanTitle}」` : '已绑定当前 Gemini 对话'
  })
}

export function applyMobileConversationUrlChange(taskId: string, url: string, title: string): void {
  if (!taskId || !url.includes('gemini.google.com')) {
    return
  }
  const allTasks = getMobileDispatchState().tasks
  const current = allTasks.find((t) => t.id === taskId)
  if (!current) {
    return
  }
  const decision = decideDispatchGeminiUrlAutoBind({ tasks: allTasks, task: current, url })
  if (decision.kind !== 'auto-bind' && decision.kind !== 'update-title') {
    return
  }
  const cleanTitle = cleanGeminiPageTitle(title)
  updateMobileDispatchTask(taskId, (prev) => {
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
}

function maybeStartMobileBotSideChat(
  data: MobileHomeData,
  taskId: string,
  win: DispatchWindowRef | null,
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
): void {
  if (!win || win.kind !== 'bot' || !win.botId || win.botSessionId || win.orcaSessionId) {
    return
  }
  void openNewMobileBotTabAndDispatch({
    data,
    hostRuntimeId: win.hostRuntimeId,
    hostLabel: win.hostLabel,
    botId: win.botId,
    botName: win.botName || 'Bot',
    worktreeId: win.worktreeId,
    prompt: '',
    label: win.label
  })
    .then(({ window: started }) => {
      updateMobileDispatchTask(taskId, (prev) => ({
        ...prev,
        windows: prev.windows.map((item) =>
          item.id === win.id ? { ...started, id: win.id } : item
        ),
        updatedAt: Date.now()
      }))
    })
    .catch((err) => {
      setNotice({
        tone: 'warn',
        text: err instanceof Error ? `新开 Bot 子对话失败：${err.message}` : '新开 Bot 子对话失败'
      })
    })
}

export function createMobileDispatchTask(
  data: MobileHomeData,
  payload: MobileCreateTaskPayload,
  geminiRef: React.RefObject<MobileDispatchGeminiHandle | null>,
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
): void {
  const now = Date.now()
  const taskId = createDispatchId('task')
  addMobileDispatchTask({
    id: taskId,
    title: payload.title,
    geminiUrl: payload.geminiUrl,
    geminiTitle: payload.geminiTitle,
    notebookId: payload.notebookId,
    notebookName: payload.notebookName,
    windows: payload.initialWindow ? [payload.initialWindow] : [],
    activeWindowIndex: 0,
    unread: false,
    createdAt: now,
    updatedAt: now
  })
  maybeStartMobileBotSideChat(data, taskId, payload.initialWindow, setNotice)
  if (payload.activateNotebookName) {
    geminiRef.current?.activateNotebook(payload.activateNotebookName)
  }
  setNotice({ tone: 'ok', text: '已创建并绑定任务' })
}

export function removeMobileDispatchWindow(taskId: string, windowId: string): void {
  updateMobileDispatchTask(taskId, (prev) => {
    const next = prev.windows.filter((w) => w.id !== windowId)
    return {
      ...prev,
      windows: next,
      activeWindowIndex: Math.min(prev.activeWindowIndex, Math.max(0, next.length - 1)),
      updatedAt: Date.now()
    }
  })
}

export function renameMobileDispatchTask(taskId: string, nextTitle: string): void {
  const trimmed = nextTitle.trim()
  if (!trimmed) {
    return
  }
  updateMobileDispatchTask(taskId, (prev) =>
    prev.title === trimmed ? prev : { ...prev, title: trimmed, updatedAt: Date.now() }
  )
}

export function clearClosedMobileDispatchTasks(tasks: readonly DispatchTask[]): void {
  for (const task of tasks) {
    if (isDispatchTaskClosed(task)) {
      removeMobileDispatchTask(task.id)
    }
  }
}

export function returnMobileWindowToGemini(args: {
  data: MobileHomeData
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  geminiRef: React.RefObject<MobileDispatchGeminiHandle | null>
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
}): void {
  const { data, activeTask, activeWindow, geminiRef, setNotice } = args
  if (!activeTask || !activeWindow) {
    return
  }
  acknowledgeMobileDispatchWindow(data, activeWindow)
  selectMobileDispatchTask(activeTask.id)
  void readMobileDispatchWindowResult(data, activeWindow, { markReturned: true }).then(
    async (summary) => {
      const approval = consumeDispatchApprovalDecision({
        taskId: activeTask.id,
        sessionId: activeWindow.orcaSessionId ?? activeWindow.botSessionId ?? null
      })
      const filled = await geminiRef.current?.fillInput(
        buildReturnToGeminiMessage(activeWindow, summary, approval)
      )
      setNotice({
        tone: filled?.ok ? 'ok' : 'warn',
        text: filled?.ok
          ? '已填回 Gemini 输入框'
          : filled?.usedClipboard
            ? '未能自动填入，已复制到剪贴板'
            : '未能自动填入或复制'
      })
    }
  )
}

export function applyMobileDispatchWindow(
  data: MobileHomeData,
  activeTask: DispatchTask | null,
  mode: 'replace' | 'add',
  win: DispatchWindowRef,
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
): void {
  if (!activeTask) {
    return
  }
  updateMobileDispatchTask(activeTask.id, (prev) => ({
    ...prev,
    windows:
      mode === 'add'
        ? [...prev.windows, win]
        : prev.windows.length > 0
          ? prev.windows.map((item, idx) => (idx === prev.activeWindowIndex ? win : item))
          : [win],
    activeWindowIndex: mode === 'add' ? prev.windows.length : prev.activeWindowIndex,
    updatedAt: Date.now()
  }))
  maybeStartMobileBotSideChat(data, activeTask.id, win, setNotice)
  setNotice({ tone: 'ok', text: mode === 'add' ? '已新增子标签窗口' : '已切换绑定窗口' })
}

export function handleMobileDispatchSourceSelect(args: {
  val: string
  activeTask: DispatchTask | null
  geminiRef: React.RefObject<MobileDispatchGeminiHandle | null>
  setManualHubSelection: (mode: GeminiHubViewMode, hostId?: string) => void
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void
}): void {
  const { val, activeTask, geminiRef, setManualHubSelection, setNotice } = args
  if (val === 'local') {
    setManualHubSelection('local')
  } else if (val.startsWith('hub:')) {
    setManualHubSelection('remote', val.slice(4))
  } else if (val === 'act:reload') {
    geminiRef.current?.reload()
  } else if (val === 'act:login') {
    geminiRef.current?.openLoginModal()
  } else if (val === 'act:bookmark') {
    const cur = geminiRef.current?.getCurrent()
    if (cur) {
      const entry = upsertMobileDispatchNotebook(
        cur.title.replace(/\s*[-|·]\s*Google Gemini$/i, '').trim() || 'Notebook',
        cur.url
      )
      if (activeTask) {
        updateMobileDispatchTask(activeTask.id, (prev) => ({
          ...prev,
          notebookId: entry.id,
          notebookName: entry.name
        }))
      }
      setNotice({ tone: 'ok', text: `已收藏笔记本「${entry.name}」` })
    }
  } else if (val === 'act:external') {
    const cur = geminiRef.current?.getCurrent()
    if (cur?.url && /^https?:/i.test(cur.url)) {
      void Linking.openURL(cur.url).catch(() => undefined)
    }
  }
}

export function handleMobileDispatchTargetSelect(args: {
  val: string
  activeTask: DispatchTask | null
  closeThen: (fn: () => void) => void
  openWizard: (mode: 'replace' | 'add') => void
  openComposer: () => void
}): void {
  const { val, activeTask, closeThen, openWizard, openComposer } = args
  if (val.startsWith('win:') && activeTask) {
    updateMobileDispatchTask(activeTask.id, (prev) => ({
      ...prev,
      activeWindowIndex: Number(val.slice(4))
    }))
  } else if (val === 'act:replace') {
    closeThen(() => openWizard('replace'))
  } else if (val === 'act:add') {
    closeThen(() => openWizard('add'))
  } else if (val === 'act:compose') {
    closeThen(openComposer)
  }
}
