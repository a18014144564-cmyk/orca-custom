import { useCallback, useEffect, useRef, useState } from 'react'
import {
  consumePendingDispatchReturn,
  registerDispatchGeminiReturnFiller,
  type PendingDispatchReturn
} from './dispatch-return-bridge'
import {
  resolveDesktopDispatchHost,
  type DispatchPeerIdentity
} from '../../../../shared/dispatch/dispatch-host-route'
import {
  addDispatchTask,
  createDispatchId,
  formatGeminiShortLabel,
  getDispatchState,
  removeDispatchTask,
  selectDispatchTask,
  updateDispatchTask,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'
import { clearDispatchGeminiReplyReady } from '../../../../shared/dispatch/dispatch-gemini-live-state'
import { acknowledgeDesktopDispatchWindow } from './dispatch-target-status'
import { isDispatchTaskClosed } from '../../../../shared/dispatch/dispatch-model'
import {
  cleanGeminiPageTitle,
  decideDispatchGeminiUrlAutoBind,
  isGeminiChatConversationUrl,
  isSameGeminiUrl
} from '../../../../shared/dispatch/dispatch-session-binding'
import type { DispatchGeminiPaneHandle } from './DispatchGeminiPane'
import type { CreateTaskPayload } from './DispatchWizardDialog'

export function selectDesktopDispatchTask(
  taskId: string,
  opts?: { windowIndex?: number; focusWin?: DispatchWindowRef }
): void {
  selectDispatchTask(taskId)
  clearDispatchGeminiReplyReady(taskId)
  const task = getDispatchState().tasks.find((t) => t.id === taskId)
  const win =
    opts?.focusWin ??
    (opts?.windowIndex !== undefined
      ? task?.windows[opts.windowIndex]
      : (task?.windows[task.activeWindowIndex] ?? task?.windows[0]))
  acknowledgeDesktopDispatchWindow(win ?? null)
  if (opts?.windowIndex !== undefined) {
    updateDispatchTask(taskId, (prev) => ({ ...prev, activeWindowIndex: opts.windowIndex! }))
  }
}

export function applyDesktopConversationUrlChange(
  taskId: string,
  url: string,
  title: string
): void {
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
}

export function createDesktopDispatchTask(
  payload: CreateTaskPayload,
  geminiRef: React.RefObject<DispatchGeminiPaneHandle | null>,
  showNotice: (text: string, tone?: 'ok' | 'warn') => void
): void {
  const now = Date.now()
  const task: DispatchTask = {
    id: createDispatchId('task'),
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
  }
  addDispatchTask(task)
  if (payload.activateNotebookName) {
    geminiRef.current?.activateNotebook(payload.activateNotebookName)
  }
  showNotice(`已创建「${formatGeminiShortLabel(task)}」`)
}

export function resolveDesktopDispatchWindowLabel(
  task: DispatchTask,
  localRuntimeId: string | null,
  peers: readonly DispatchPeerIdentity[]
): string {
  const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
  if (!win) {
    return '未绑定窗口'
  }
  const resolved = resolveDesktopDispatchHost(
    win.hostRuntimeId,
    localRuntimeId,
    peers,
    win.hostLabel
  )
  const tail = win.repoName || win.worktreeName || win.botName || win.label
  const hostTag =
    resolved.kind === 'unresolved'
      ? resolved.reason === 'legacy'
        ? `${resolved.hostLabel}(旧版)`
        : `${resolved.hostLabel}(未连接)`
      : resolved.hostLabel
  const extra = task.windows.length > 1 ? ` (+${task.windows.length - 1})` : ''
  const closedTag = win.closed ? ' (已关闭)' : ''
  return `${hostTag} / ${tail}${extra}${closedTag}`
}

const SPLIT_RATIO_KEY = 'orca.custom.dispatch.splitRatio.v1'

export function applyDesktopDispatchWindow(
  activeTask: DispatchTask | null,
  mode: 'replace' | 'add',
  nextWin: DispatchWindowRef,
  showNotice: (text: string, tone?: 'ok' | 'warn') => void
): void {
  if (!activeTask) {
    return
  }
  updateDispatchTask(activeTask.id, (prev) => {
    if (mode === 'add') {
      return {
        ...prev,
        windows: [...prev.windows, nextWin],
        activeWindowIndex: prev.windows.length,
        updatedAt: Date.now()
      }
    }
    const nextList =
      prev.windows.length > 0
        ? prev.windows.map((w, idx) => (idx === prev.activeWindowIndex ? nextWin : w))
        : [nextWin]
    return {
      ...prev,
      windows: nextList,
      activeWindowIndex: Math.min(prev.activeWindowIndex, nextList.length - 1),
      updatedAt: Date.now()
    }
  })
  showNotice(mode === 'add' ? `已新增子窗口：${nextWin.label}` : `已切换至：${nextWin.label}`)
}

export function removeDesktopDispatchWindow(taskId: string, windowId: string): void {
  updateDispatchTask(taskId, (prev) => {
    const next = prev.windows.filter((w) => w.id !== windowId)
    return {
      ...prev,
      windows: next,
      activeWindowIndex: Math.min(prev.activeWindowIndex, Math.max(0, next.length - 1)),
      updatedAt: Date.now()
    }
  })
}

export function renameDesktopDispatchTask(taskId: string, nextTitle: string): void {
  const trimmed = nextTitle.trim()
  if (!trimmed) {
    return
  }
  updateDispatchTask(taskId, (prev) =>
    prev.title === trimmed ? prev : { ...prev, title: trimmed, updatedAt: Date.now() }
  )
}

export function clearClosedDesktopDispatchTasks(tasks: readonly DispatchTask[]): void {
  for (const task of tasks) {
    if (isDispatchTaskClosed(task)) {
      removeDispatchTask(task.id)
    }
  }
}

export function readDispatchSplitRatio(): number {
  try {
    const raw = Number(window.localStorage.getItem(SPLIT_RATIO_KEY))
    return Number.isFinite(raw) ? Math.min(0.66, Math.max(0.34, raw)) : 0.5
  } catch {
    return 0.5
  }
}

export function useDispatchSplitRatio() {
  const [splitRatio, setSplitRatio] = useState<number>(() => readDispatchSplitRatio())
  const stageRef = useRef<HTMLDivElement | null>(null)

  const startSplitResize = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault()
      const box = stageRef.current?.getBoundingClientRect()
      if (!box || box.width <= 0) {
        return
      }
      let last = splitRatio
      const onMove = (moveEvent: MouseEvent) => {
        last = Math.min(0.66, Math.max(0.34, (moveEvent.clientX - box.left) / box.width))
        setSplitRatio(last)
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        try {
          window.localStorage.setItem(SPLIT_RATIO_KEY, String(last))
        } catch {
          // Ignore storage errors.
        }
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    },
    [splitRatio]
  )

  return { splitRatio, stageRef, startSplitResize }
}

export function useDispatchGeminiReturnBridge(
  geminiRef: React.RefObject<DispatchGeminiPaneHandle | null>,
  showNotice: (text: string, tone?: 'ok' | 'warn') => void,
  onFocusGemini?: () => void
): void {
  const applyReturnPayload = useCallback(
    (payload: PendingDispatchReturn) => {
      onFocusGemini?.()
      setTimeout(() => {
        const handle = geminiRef.current
        const cur = handle?.getCurrent(payload.taskId)
        const shouldNavigate =
          isGeminiChatConversationUrl(payload.geminiUrl) &&
          !isSameGeminiUrl(cur?.url, payload.geminiUrl)
        const didNavigate = shouldNavigate
          ? Boolean(handle?.navigate(payload.geminiUrl, { taskId: payload.taskId }))
          : false
        const maxAttempts = didNavigate ? 8 : 3
        const retryDelayMs = didNavigate ? 500 : 220
        let attempt = 0
        const tryFill = () => {
          attempt += 1
          void geminiRef.current
            ?.fillInput(payload.message, {
              taskId: payload.taskId,
              skipClipboardFallback: attempt < maxAttempts,
              images: payload.images
            })
            .then((res) => {
              if (res?.ok) {
                const imgNote =
                  res.attachedImages && res.attachedImages > 0
                    ? `（已附 ${res.attachedImages} 张图片）`
                    : ''
                showNotice(`已填入左侧 Gemini 输入框${imgNote}，确认后按回车发送`)
              } else if (attempt < maxAttempts) {
                setTimeout(tryFill, retryDelayMs)
              } else if (res?.usedClipboard) {
                showNotice('未能自动填入，已复制到剪贴板', 'warn')
              }
            })
        }
        setTimeout(tryFill, didNavigate ? 700 : 20)
      }, 30)
    },
    [geminiRef, onFocusGemini, showNotice]
  )

  useEffect(() => {
    registerDispatchGeminiReturnFiller(applyReturnPayload)
    const pending = consumePendingDispatchReturn()
    if (pending) {
      applyReturnPayload(pending)
    }
    return () => registerDispatchGeminiReturnFiller(null)
  }, [applyReturnPayload])
}
