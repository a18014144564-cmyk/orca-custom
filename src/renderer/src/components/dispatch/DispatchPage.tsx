import React, { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { PanelRightClose, PanelRightOpen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  addDispatchTask,
  createDispatchId,
  DEFAULT_GEMINI_URL,
  removeDispatchTask,
  selectDispatchTask,
  setDispatchLayout,
  updateDispatchTask,
  useDispatchState,
  useDispatchSyncError,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useLocalDispatchHostId } from './dispatch-host-identity'
import { resolveDesktopDispatchHost } from '../../../../shared/dispatch/dispatch-host-route'
import { useDispatchTargets } from './use-dispatch-targets'
import { focusDispatchWindow } from './dispatch-actions'
import { useDispatchHandlers } from './use-dispatch-handlers'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import {
  GEMINI_HUB_LOCAL_MODE_KEY,
  type GeminiHubViewMode
} from '../../../../shared/dispatch/dispatch-gemini-hub'
import { DispatchGeminiPane, type DispatchGeminiPaneHandle } from './DispatchGeminiPane'
import { DispatchRemoteGeminiPane } from './DispatchRemoteGeminiPane'
import { DispatchTaskList, type DispatchTaskFilter } from './DispatchTaskList'
import { DispatchCreateTaskForm, type CreateTaskPayload } from './DispatchCreateTaskForm'
import { DispatchExecutePane } from './DispatchExecutePane'

export default function DispatchPage(): React.JSX.Element {
  const t = useTranslate()
  const state = useDispatchState()
  const syncError = useDispatchSyncError()
  const runtimeEnvironments = useAppStoreKey('runtimeEnvironments')
  const localRuntimeId = useLocalDispatchHostId()
  const { hosts } = useDispatchTargets()
  const geminiRef = useRef<DispatchGeminiPaneHandle | null>(null)
  const isWinDesktop = getRendererAppPlatform() === 'win32'
  const [hubMode, setHubMode] = useState<GeminiHubViewMode>(() => {
    try {
      const saved = window.localStorage.getItem(GEMINI_HUB_LOCAL_MODE_KEY)
      if (saved === 'local' || saved === 'remote') {
        return saved
      }
    } catch {
      // Ignore storage errors.
    }
    return isWinDesktop ? 'local' : 'remote'
  })
  const updateHubMode = useCallback((next: GeminiHubViewMode) => {
    setHubMode(next)
    try {
      window.localStorage.setItem(GEMINI_HUB_LOCAL_MODE_KEY, next)
    } catch {
      // Ignore storage errors.
    }
  }, [])
  const remoteHubHost = useMemo(() => {
    const onlineRuntimes = hosts.filter(
      (h) => h.kind === 'runtime' && (h.health === 'ready' || h.health === 'connected')
    )
    const picked = onlineRuntimes.find((h) => h.platform === 'win') ?? onlineRuntimes[0] ?? null
    if (!picked) {
      return null
    }
    return { environmentId: picked.id.slice('runtime:'.length), label: picked.label }
  }, [hosts])

  const peers = useMemo(
    () =>
      runtimeEnvironments.map((env) => ({
        id: env.id,
        name: env.name,
        installationId: env.installationId ?? null,
        runtimeId: env.runtimeId ?? null
      })),
    [runtimeEnvironments]
  )

  const resolveWindowLabel = useCallback(
    (task: DispatchTask) => {
      const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
      if (!win) {
        return '未绑定干活窗口'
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
      return `${hostTag} · ${tail}${extra}`
    },
    [localRuntimeId, peers]
  )

  const [filter, setFilter] = useState<DispatchTaskFilter>('all')
  const [creating, setCreating] = useState(state.tasks.length === 0)
  const [switchOpen, setSwitchOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [suggestedAction, setSuggestedAction] = useState<'send-bound' | 'new-tab' | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  const activeTask: DispatchTask | null = useMemo(
    () => state.tasks.find((t) => t.id === state.activeTaskId) ?? state.tasks[0] ?? null,
    [state.activeTaskId, state.tasks]
  )
  const activeWindow: DispatchWindowRef | null = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null

  const filteredTasks = useMemo(() => {
    return state.tasks.filter((task) => {
      if (filter === 'attention') {
        return (
          task.unread || task.windows.some((w) => w.status === 'waiting' || w.status === 'done')
        )
      }
      if (filter === 'working') {
        return task.windows.some((w) => w.status === 'working')
      }
      return true
    })
  }, [filter, state.tasks])

  const showNotice = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setNotice({ tone, text })
  }, [])

  const {
    handleDispatchPrompt,
    handleReturnToGemini,
    handleBookmarkCurrent,
    handleConversationUrlChange,
    formatGeminiShortLabel
  } = useDispatchHandlers({
    activeTask,
    activeWindow,
    prompt,
    geminiRef,
    setPrompt,
    setSuggestedAction,
    setCreating,
    setSwitchOpen,
    setBusy,
    showNotice
  })

  const startResize = (side: 'left' | 'right', event: React.MouseEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = side === 'left' ? state.leftWidth : state.rightWidth
    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX
      setDispatchLayout(
        side === 'left'
          ? { leftWidth: Math.min(420, Math.max(180, startWidth + delta)) }
          : { rightWidth: Math.min(480, Math.max(240, startWidth - delta)) }
      )
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const handleCreateTask = (payload: CreateTaskPayload) => {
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
    setCreating(false)
    setSwitchOpen(false)
    setDispatchLayout({ rightCollapsed: false })
    if (payload.activateNotebookName) {
      geminiRef.current?.activateNotebook(payload.activateNotebookName)
    }
    showNotice(`已创建任务并绑定「${formatGeminiShortLabel(task)}」`)
  }

  const handleApplySwitch = (mode: 'replace' | 'add', nextWin: DispatchWindowRef) => {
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
    setSwitchOpen(false)
    showNotice(
      mode === 'add' ? `已再挂一个窗口：${nextWin.label}` : `已切换绑定到：${nextWin.label}`
    )
  }

  const handleActionFromGemini = useCallback(
    (action: 'send-bound' | 'new-tab', text: string) => {
      // Never auto-send from embedded web content; require an explicit click in Orca UI.
      setPrompt(text)
      setSuggestedAction(action)
      setDispatchLayout({ rightCollapsed: false })
      showNotice(
        action === 'new-tab'
          ? '已填入，确认后点「新开标签页派发」'
          : '已填入，确认后点「发给绑定窗口」'
      )
    },
    [showNotice]
  )

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden bg-background text-foreground">
      <DispatchTaskList
        collapsed={state.leftCollapsed}
        width={state.leftWidth}
        filter={filter}
        tasks={filteredTasks}
        activeTaskId={activeTask?.id ?? null}
        creating={creating}
        syncError={syncError}
        resolveWindowLabel={resolveWindowLabel}
        onFilterChange={setFilter}
        onNewTask={() => {
          setCreating(true)
          setDispatchLayout({ rightCollapsed: false })
        }}
        onSelectTask={(taskId) => {
          setCreating(false)
          setSwitchOpen(false)
          setSuggestedAction(null)
          selectDispatchTask(taskId)
        }}
        onRemoveTask={removeDispatchTask}
        onToggleCollapsed={(collapsed) => setDispatchLayout({ leftCollapsed: collapsed })}
      />

      {!state.leftCollapsed ? (
        <div
          className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-primary/40"
          onMouseDown={(e) => startResize('left', e)}
        />
      ) : null}

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {hubMode === 'remote' ? (
          <DispatchRemoteGeminiPane
            ref={geminiRef}
            hubHost={remoteHubHost}
            targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
            notebookLabel={activeTask?.notebookName ?? null}
            onActionFromGemini={handleActionFromGemini}
            onConversationUrlChange={handleConversationUrlChange}
            onSwitchToLocal={() => updateHubMode('local')}
            onNotice={showNotice}
          />
        ) : (
          <DispatchGeminiPane
            ref={geminiRef}
            targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
            notebookLabel={activeTask?.notebookName ?? null}
            onActionFromGemini={handleActionFromGemini}
            onConversationUrlChange={handleConversationUrlChange}
            onBookmarkCurrent={handleBookmarkCurrent}
            onSwitchToRemote={isWinDesktop ? undefined : () => updateHubMode('remote')}
          />
        )}
      </main>

      {!state.rightCollapsed ? (
        <div
          className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-primary/40"
          onMouseDown={(e) => startResize('right', e)}
        />
      ) : null}

      {!state.rightCollapsed ? (
        <aside
          className="flex min-h-0 shrink-0 flex-col border-l border-border bg-card/60"
          style={{ width: state.rightWidth }}
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
            <span className="text-xs font-semibold">
              {creating
                ? t('dispatch.createAndBind', 'New & bind')
                : t('dispatch.executePaneTitle', 'Execute / Dispatch')}
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.collapseRightPane', 'Collapse right pane')}
              onClick={() => setDispatchLayout({ rightCollapsed: true })}
            >
              <PanelRightClose className="size-3.5" />
            </Button>
          </div>

          <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
            {notice ? (
              <div
                className={cn(
                  'flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-[11px]',
                  notice.tone === 'ok'
                    ? 'border-status-success/30 bg-status-success/10 text-status-success'
                    : 'border-annotation-highlight/35 bg-annotation-highlight/10 text-foreground'
                )}
              >
                <span>{notice.text}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="shrink-0 opacity-70 hover:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </div>
            ) : null}

            {creating ? (
              <DispatchCreateTaskForm
                hosts={hosts}
                notebooks={state.notebooks}
                canCancel={state.tasks.length > 0}
                getCurrentGemini={() => geminiRef.current?.getCurrent()}
                onRescanNotebooks={() => {
                  geminiRef.current?.rescanNotebooks()
                  showNotice(t('dispatch.scanningNotebooks', 'Scanning Gemini notebooks…'))
                }}
                onCancel={() => setCreating(false)}
                onCreate={handleCreateTask}
              />
            ) : activeTask ? (
              <DispatchExecutePane
                task={activeTask}
                activeWindow={activeWindow}
                activeWindowLabel={activeTask ? resolveWindowLabel(activeTask) : undefined}
                hosts={hosts}
                switchOpen={switchOpen}
                prompt={prompt}
                suggestedAction={suggestedAction}
                busy={busy}
                onToggleSwitch={() => setSwitchOpen((v) => !v)}
                onSelectWindowIndex={(idx) =>
                  updateDispatchTask(activeTask.id, (prev) => ({ ...prev, activeWindowIndex: idx }))
                }
                onApplySwitch={handleApplySwitch}
                onFocusWindow={(win) => {
                  void focusDispatchWindow(win).then((res) => {
                    if (!res.ok) {
                      showNotice(res.note, 'warn')
                    }
                  })
                }}
                onReturnToGemini={(task, win) => {
                  selectDispatchTask(task.id)
                  void handleReturnToGemini(task, win)
                }}
                onPromptChange={setPrompt}
                onDispatch={(mode) => void handleDispatchPrompt(mode)}
              />
            ) : null}
          </div>
        </aside>
      ) : (
        <div className="flex shrink-0 flex-col border-l border-border bg-card/40 p-1">
          <Button
            variant="ghost"
            size="icon-xs"
            title={t('dispatch.expandRightPane', 'Expand dispatch form')}
            onClick={() => setDispatchLayout({ rightCollapsed: false })}
          >
            <PanelRightOpen className="size-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
}
