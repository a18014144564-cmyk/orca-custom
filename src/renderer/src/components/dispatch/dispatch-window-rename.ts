import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  chatPaneKey,
  structuredAgentSessionTabId
} from '../../../../shared/agent-session/view/chat-pane-address'
import { applyDispatchWindowCustomTitle } from '../../../../shared/dispatch/dispatch-window-sync'
import { updateDispatchTask, type DispatchWindowRef } from './dispatch-model'
import { resolveTargetForWindow, resolveWindowOrcaSessionId } from './dispatch-result-reader'

export async function renameDispatchWindowSession(
  taskId: string,
  win: DispatchWindowRef,
  nextName: string
): Promise<{ ok: boolean; note?: string }> {
  const trimmed = nextName.trim()
  if (!trimmed) {
    return { ok: false }
  }
  updateDispatchTask(taskId, (prev) => ({
    ...prev,
    windows: prev.windows.map((item) =>
      item.id === win.id ? { ...item, label: applyDispatchWindowCustomTitle(item, trimmed) } : item
    ),
    updatedAt: Date.now()
  }))

  const route = await resolveTargetForWindow(win.hostRuntimeId, win.hostLabel)
  if (!route.ok) {
    return { ok: false, note: route.note }
  }
  const sessionId = await resolveWindowOrcaSessionId(win, route.target)
  if (!sessionId) {
    return { ok: true }
  }

  const store = useAppStore.getState()
  if (win.worktreeId) {
    const tabs = store.unifiedTabsByWorktree[win.worktreeId] ?? []
    const expectedPane = chatPaneKey(sessionId)
    const expectedTabId = structuredAgentSessionTabId(sessionId)
    const match = tabs.find(
      (tab) =>
        tab.contentType === 'agent-session' &&
        (tab.id === win.tabId ||
          tab.id === expectedTabId ||
          tab.entityId === sessionId ||
          chatPaneKey(tab.entityId) === expectedPane)
    )
    if (match) {
      store.setTabCustomTitle(match.id, trimmed)
    }
  }

  try {
    await callRuntimeRpc(route.target, 'agentSession.rename', {
      sessionId,
      name: trimmed
    })
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      note: err instanceof Error ? `同步重命名到主机失败：${err.message}` : '同步重命名到主机失败'
    }
  }
}

export function renameDispatchWindowAndNotify(
  taskId: string | undefined,
  win: DispatchWindowRef,
  nextName: string,
  showNotice: (text: string, tone?: 'ok' | 'warn') => void
): void {
  if (!taskId) {
    return
  }
  void renameDispatchWindowSession(taskId, win, nextName).then((res) => {
    if (!res.ok && res.note) {
      showNotice(res.note, 'warn')
    }
  })
}
