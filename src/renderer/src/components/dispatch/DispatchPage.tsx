import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './dispatch-split-theme.css'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import {
  DEFAULT_GEMINI_URL,
  filterDispatchTasks,
  removeDispatchTask,
  selectDispatchTask,
  setDispatchLayout,
  updateDispatchTask,
  useDispatchState,
  useDispatchSyncError,
  type DispatchTask,
  type DispatchWindowRef
} from './dispatch-model'
import {
  clearDispatchGeminiReplyReady,
  enrichTasksWithGeminiLiveState,
  useDispatchGeminiLiveVersion
} from '../../../../shared/dispatch/dispatch-gemini-live-state'
import {
  applyDesktopDispatchWindow,
  clearClosedDesktopDispatchTasks,
  createDesktopDispatchTask,
  removeDesktopDispatchWindow,
  renameDesktopDispatchTask,
  resolveDesktopDispatchWindowLabel,
  useDispatchGeminiReturnBridge,
  useDispatchSplitRatio
} from './dispatch-split-state'
import { hasDuplicateDispatchGeminiUrl } from '../../../../shared/dispatch/dispatch-session-binding'
import { useLocalDispatchHostId } from './dispatch-host-identity'
import { useDispatchTargets } from './use-dispatch-targets'
import { useGeminiHubTarget } from './use-gemini-hub-target'
import { focusDispatchWindow } from './dispatch-actions'
import { renameDispatchWindowAndNotify } from './dispatch-window-rename'
import { useDispatchHandlers } from './use-dispatch-handlers'
import { DispatchGeminiHeader } from './DispatchGeminiHeader'
import type { DispatchGeminiPaneHandle } from './DispatchGeminiPane'
import { DispatchRetainedGeminiPanes } from './DispatchRetainedGeminiPanes'
import { DispatchRemoteGeminiPane } from './DispatchRemoteGeminiPane'
import { DispatchRightChatPane } from './DispatchRightChatPane'
import { DispatchTaskList, type DispatchTaskFilter } from './DispatchTaskList'
import { DispatchTopBar } from './DispatchTopBar'
import { DispatchBottomComposer } from './DispatchBottomComposer'
import { DispatchWizardDialog, type WizardMode } from './DispatchWizardDialog'

export default function DispatchPage({
  isVisible = true
}: { isVisible?: boolean } = {}): React.JSX.Element {
  const state = useDispatchState()
  const syncError = useDispatchSyncError()
  const runtimeEnvironments = useAppStoreKey('runtimeEnvironments')
  const localRuntimeId = useLocalDispatchHostId()
  const { hosts } = useDispatchTargets()
  const hub = useGeminiHubTarget(hosts)
  const geminiRef = useRef<DispatchGeminiPaneHandle | null>(null)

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
    (task: DispatchTask) => resolveDesktopDispatchWindowLabel(task, localRuntimeId, peers),
    [localRuntimeId, peers]
  )

  const [filter, setFilter] = useState<DispatchTaskFilter>('all')
  const [wizardState, setWizardState] = useState<{ open: boolean; mode: WizardMode; seq: number }>({
    open: false,
    mode: 'create',
    seq: 0
  })
  const [composerOpen, setComposerOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [suggestedAction, setSuggestedAction] = useState<'send-bound' | 'new-tab' | null>(null)
  const [busy, setBusy] = useState(false)
  const [focusedPane, setFocusedPane] = useState<'gemini' | 'chat'>('gemini')
  const { splitRatio, stageRef, startSplitResize } = useDispatchSplitRatio()
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  useEffect(() => {
    if (!notice) {
      return
    }
    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  const geminiLiveVersion = useDispatchGeminiLiveVersion()
  const liveTasks = useMemo(
    () => enrichTasksWithGeminiLiveState(state.tasks, geminiLiveVersion),
    [geminiLiveVersion, state.tasks]
  )
  const activeTask: DispatchTask | null =
    liveTasks.find((t) => t.id === state.activeTaskId) ?? liveTasks[0] ?? null
  const activeWindow: DispatchWindowRef | null = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null
  const hasDuplicateUrl = hasDuplicateDispatchGeminiUrl(liveTasks, activeTask)

  const filteredTasks = useMemo(() => filterDispatchTasks(liveTasks, filter), [filter, liveTasks])

  const showNotice = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setNotice({ tone, text })
  }, [])
  const focusGeminiPane = useCallback(() => setFocusedPane('gemini'), [])
  const focusChatPane = useCallback(() => setFocusedPane('chat'), [])
  useDispatchGeminiReturnBridge(geminiRef, showNotice, focusGeminiPane)

  const openWizard = useCallback((mode: WizardMode) => {
    setWizardState((prev) => ({ open: true, mode, seq: prev.seq + 1 }))
  }, [])

  const {
    handleDispatchPrompt: dispatchPromptRaw,
    handleBookmarkCurrent,
    handleBindCurrentToTask,
    handleConversationUrlChange
  } = useDispatchHandlers({
    activeTask,
    activeWindow,
    prompt,
    geminiRef,
    setPrompt,
    setSuggestedAction,
    setCreating: (v) => (v ? openWizard('create') : undefined),
    setSwitchOpen: (v) => (v ? openWizard('replace') : undefined),
    setBusy,
    onDispatchSuccess: () => {
      clearDispatchGeminiReplyReady(activeTask?.id)
      setComposerOpen(false)
    },
    showNotice
  })

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = state.leftWidth
    const onMove = (e: MouseEvent) =>
      setDispatchLayout({
        leftWidth: Math.min(420, Math.max(180, startWidth + e.clientX - startX))
      })
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const handleApplyWindow = (mode: 'replace' | 'add', nextWin: DispatchWindowRef) => {
    applyDesktopDispatchWindow(activeTask, mode, nextWin, showNotice)
  }

  const handleActionFromGemini = useCallback((action: 'send-bound' | 'new-tab', text: string) => {
    setPrompt(text)
    setSuggestedAction(action)
    setComposerOpen(true)
  }, [])

  const handleDispatchPrompt = async (mode: 'send-bound' | 'new-tab') => {
    if (mode === 'new-tab' && state.rightCollapsed) {
      setDispatchLayout({ rightCollapsed: false })
    }
    await dispatchPromptRaw(mode)
  }

  const rightOpen = !state.rightCollapsed && Boolean(activeTask)

  const selectTaskWindow = (taskId: string, idx: number, focusWin?: DispatchWindowRef) => {
    setSuggestedAction(null)
    selectDispatchTask(taskId)
    updateDispatchTask(taskId, (prev) => ({ ...prev, activeWindowIndex: idx }))
    if (focusWin) {
      void focusDispatchWindow(focusWin).then((res) => !res.ok && showNotice(res.note, 'warn'))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden bg-background text-foreground">
      <DispatchTaskList
        collapsed={state.leftCollapsed}
        width={state.leftWidth}
        filter={filter}
        tasks={filteredTasks}
        activeTaskId={activeTask?.id ?? null}
        syncError={syncError}
        resolveWindowLabel={resolveWindowLabel}
        onFilterChange={setFilter}
        onNewTask={() => openWizard('create')}
        onSelectTask={(taskId) => {
          setSuggestedAction(null)
          selectDispatchTask(taskId)
        }}
        onSelectWindow={(taskId, idx) => selectTaskWindow(taskId, idx)}
        onOpenWindow={(taskId, idx, win) => selectTaskWindow(taskId, idx, win)}
        onRemoveWindow={removeDesktopDispatchWindow}
        onRenameTask={renameDesktopDispatchTask}
        onRemoveTask={removeDispatchTask}
        onClearClosedTasks={() => clearClosedDesktopDispatchTasks(state.tasks)}
        onToggleCollapsed={(collapsed) => setDispatchLayout({ leftCollapsed: collapsed })}
      />

      {!state.leftCollapsed ? (
        <div
          className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-border"
          onMouseDown={startResize}
        />
      ) : null}

      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <DispatchTopBar
          activeTask={activeTask}
          activeWindow={activeWindow}
          activeWindowLabel={activeTask ? resolveWindowLabel(activeTask) : '未绑定窗口'}
          rightOpen={rightOpen}
          notice={notice}
          onDismissNotice={() => setNotice(null)}
          onSelectWindowIndex={(idx) => {
            if (activeTask) {
              updateDispatchTask(activeTask.id, (prev) => ({ ...prev, activeWindowIndex: idx }))
            }
          }}
          onOpenWizard={openWizard}
          onOpenComposer={() => setComposerOpen(true)}
          onToggleRightPane={() => setDispatchLayout({ rightCollapsed: !state.rightCollapsed })}
          onFocusWindow={() => {
            if (activeWindow) {
              void focusDispatchWindow(activeWindow).then((res) => {
                if (!res.ok) {
                  showNotice(res.note, 'warn')
                }
              })
            }
          }}
        />

        <div ref={stageRef} className="dispatch-split-stage flex min-h-0 flex-1 overflow-hidden">
          <section
            className="dispatch-col-gemini"
            style={rightOpen ? { width: `${splitRatio * 100}%`, flexShrink: 0 } : { flex: 1 }}
            onPointerDownCapture={focusGeminiPane}
            onFocusCapture={focusGeminiPane}
          >
            <div className="dispatch-accent-gemini" />
            <DispatchGeminiHeader
              hubMode={hub.hubMode}
              remoteHubHost={hub.remoteHubHost}
              localHubLoggedIn={hub.localHubLoggedIn}
              hosts={hosts}
              probeByHostId={hub.probeByHostId}
              onSelectHub={hub.setManualHubSelection}
              onGoBack={() => geminiRef.current?.goBack()}
              onReload={() => geminiRef.current?.reload()}
              onNewChat={() => {
                focusGeminiPane()
                geminiRef.current?.navigate(DEFAULT_GEMINI_URL, { force: true })
              }}
              onBindCurrent={
                activeTask
                  ? () => {
                      const cur = geminiRef.current?.getCurrent()
                      if (cur?.url) {
                        handleBindCurrentToTask(activeTask.id, cur.url, cur.title)
                      }
                    }
                  : undefined
              }
              onBookmarkCurrent={() => {
                const cur = geminiRef.current?.getCurrent()
                if (cur) {
                  handleBookmarkCurrent(cur.url, cur.title)
                }
              }}
              onOpenExternal={() => {
                const cur = geminiRef.current?.getCurrent()
                if (cur?.url) {
                  openAppHttpLink(cur.url, { destination: 'system' })
                }
              }}
              onOpenRemoteLogin={() => geminiRef.current?.openLoginModal()}
            />

            {hub.hubMode === 'remote' ? (
              <DispatchRemoteGeminiPane
                ref={geminiRef}
                taskId={activeTask?.id ?? null}
                pageVisible={isVisible}
                hubHost={hub.remoteHubHost}
                targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
                notebookLabel={activeTask?.notebookName ?? null}
                hasDuplicateUrl={hasDuplicateUrl}
                onActionFromGemini={handleActionFromGemini}
                onConversationUrlChange={handleConversationUrlChange}
                onSwitchToLocal={() => hub.setManualHubSelection('local')}
                onNotice={showNotice}
                onHubLoginState={(isLogged) => {
                  if (hub.remoteHubHost) {
                    hub.noteHostLoginState(hub.remoteHubHost.hostId, isLogged)
                  }
                }}
              />
            ) : (
              <DispatchRetainedGeminiPanes
                ref={geminiRef}
                pageVisible={isVisible}
                tasks={state.tasks}
                activeTask={activeTask}
                onActionFromGemini={handleActionFromGemini}
                onConversationUrlChange={handleConversationUrlChange}
                onBindCurrentToTask={handleBindCurrentToTask}
                onSelectTask={(taskId) => {
                  setSuggestedAction(null)
                  selectDispatchTask(taskId)
                }}
                onFocus={focusGeminiPane}
              />
            )}

            <DispatchBottomComposer
              open={composerOpen}
              targetLabel={activeTask ? resolveWindowLabel(activeTask) : '未绑定窗口'}
              prompt={prompt}
              suggestedAction={suggestedAction}
              busy={busy}
              onPromptChange={setPrompt}
              onClose={() => setComposerOpen(false)}
              onDispatch={(mode) => void handleDispatchPrompt(mode)}
            />
          </section>

          {rightOpen ? (
            <>
              <div className="dispatch-split-divider" onMouseDown={startSplitResize} />
              <DispatchRightChatPane
                key={
                  activeTask && activeWindow
                    ? `${activeTask.id}:${activeWindow.id}`
                    : (activeTask?.id ?? 'none')
                }
                activeTask={activeTask}
                activeWindow={activeWindow}
                pageVisible={isVisible}
                isChatFocused={focusedPane === 'chat'}
                onActivateChatFocus={focusChatPane}
                localRuntimeId={localRuntimeId}
                peers={peers}
                busy={busy}
                onSelectWindowIndex={(idx) => {
                  if (activeTask) {
                    updateDispatchTask(activeTask.id, (prev) => ({
                      ...prev,
                      activeWindowIndex: idx
                    }))
                  }
                }}
                onRemoveWindow={(windowId) =>
                  activeTask && removeDesktopDispatchWindow(activeTask.id, windowId)
                }
                onRenameWindow={(win, nextName) =>
                  renameDispatchWindowAndNotify(activeTask?.id, win, nextName, showNotice)
                }
                onAddWindow={() => openWizard('add')}
                onFocusWindow={() => {
                  if (activeWindow) {
                    void focusDispatchWindow(activeWindow).then((res) => {
                      if (!res.ok) {
                        showNotice(res.note, 'warn')
                      }
                    })
                  }
                }}
                onCollapse={() => setDispatchLayout({ rightCollapsed: true })}
                onStartWindow={() => {
                  setSuggestedAction('send-bound')
                  setComposerOpen(true)
                }}
                onNotice={showNotice}
                onCacheSessionId={(windowId, sid) => {
                  if (activeTask) {
                    updateDispatchTask(activeTask.id, (prev) => ({
                      ...prev,
                      windows: prev.windows.map((w) =>
                        w.id === windowId && !w.orcaSessionId ? { ...w, orcaSessionId: sid } : w
                      )
                    }))
                  }
                }}
              />
            </>
          ) : null}
        </div>
      </main>

      <DispatchWizardDialog
        key={wizardState.seq}
        open={isVisible && wizardState.open}
        mode={wizardState.mode}
        hosts={hosts}
        notebooks={state.notebooks}
        initialHostId={activeWindow?.hostId}
        getCurrentGemini={() => geminiRef.current?.getCurrent()}
        onRescanNotebooks={() =>
          geminiRef.current?.rescanNotebooks() ?? Promise.resolve({ count: 0 })
        }
        onClose={() => setWizardState((prev) => ({ ...prev, open: false }))}
        onCreate={(payload) => createDesktopDispatchTask(payload, geminiRef, showNotice)}
        onApplyWindow={handleApplyWindow}
      />
    </div>
  )
}
