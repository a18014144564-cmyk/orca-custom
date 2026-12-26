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
import { updateDispatchTask, type DispatchTask, type DispatchWindowRef } from './dispatch-model'
import type { DispatchGeminiPaneHandle } from './DispatchGeminiPane'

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
  return `${hostTag} / ${tail}${extra}`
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
      geminiRef.current?.navigate(payload.geminiUrl)
      let attempt = 0
      const tryFill = () => {
        attempt += 1
        void geminiRef.current?.fillInput(payload.message).then((res) => {
          if (res?.ok) {
            showNotice('已填入左侧 Gemini 输入框，确认后按回车发送')
          } else if (attempt < 4) {
            setTimeout(tryFill, 380)
          } else if (res?.usedClipboard) {
            showNotice('未能自动填入，已复制到剪贴板', 'warn')
          }
        })
      }
      setTimeout(tryFill, 80)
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
