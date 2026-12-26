import { Linking } from 'react-native'
import type { GeminiHubViewMode } from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import type {
  DispatchTask,
  DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'
import { updateMobileDispatchTask, upsertMobileDispatchNotebook } from './mobile-dispatch-store'

export function applyMobileDispatchWindow(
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
