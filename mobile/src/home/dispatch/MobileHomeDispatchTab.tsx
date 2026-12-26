import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import {
  createDispatchId,
  DEFAULT_GEMINI_URL,
  getDispatchAttentionCount,
  isGeminiSpecificUrl,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { hasDuplicateDispatchGeminiUrl } from '../../../../src/shared/dispatch/dispatch-session-binding'
import { PickerModal } from '../../components/sheets/PickerModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers } from './mobile-dispatch-actions'
import {
  buildMobileSourcePickerOptions,
  buildMobileTargetPickerOptions,
  enrichMobileDispatchTasksWithLiveAgents,
  resolveMobileDispatchWindowLabel
} from './mobile-dispatch-picker-options'
import { mobileDispatchTabStyles as stylesSheet } from './mobile-dispatch-tab-styles'
import {
  addMobileDispatchTask,
  getCachedMobileHostRuntimeId,
  removeMobileDispatchTask,
  selectMobileDispatchTask,
  updateMobileDispatchTask,
  useMobileDispatchState,
  useMobileDispatchSyncError
} from './mobile-dispatch-store'
import {
  applyMobileDispatchWindow,
  handleMobileDispatchSourceSelect,
  returnMobileWindowToGemini
} from './mobile-dispatch-source-action'
import { MobileDispatchBottomComposer } from './MobileDispatchBottomComposer'
import {
  MobileDispatchGeminiPane,
  type MobileDispatchGeminiHandle
} from './MobileDispatchGeminiPane'
import { MobileDispatchHeader } from './MobileDispatchHeader'
import { MobileRightChatPane } from './MobileRightChatPane'
import { useMobileDispatchGeminiReturnBridge } from './use-mobile-dispatch-return-bridge'
import { MobileDispatchTaskDrawer } from './MobileDispatchTaskDrawer'
import {
  MobileDispatchWizardSheet,
  type MobileCreateTaskPayload,
  type MobileWizardMode
} from './MobileDispatchWizardSheet'
import { MobileRemoteGeminiPane } from './MobileRemoteGeminiPane'
import { useMobileDispatchHandler } from './use-mobile-dispatch-handler'
import { useMobileDispatchTargets } from './use-mobile-dispatch-targets'
import { useMobileGeminiHubTarget } from './use-mobile-gemini-hub-target'

export function MobileHomeDispatchTab(props: {
  data: MobileHomeData
  bottomInset: number
  wideLayout?: boolean
  onOpenWindow?: (win: DispatchWindowRef) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const state = useMobileDispatchState()
  const syncError = useMobileDispatchSyncError()
  const targets = useMobileDispatchTargets(props.data, getCachedMobileHostRuntimeId)
  const hub = useMobileGeminiHubTarget(props.data, targets)
  const geminiRef = useRef<MobileDispatchGeminiHandle | null>(null)

  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false)
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [targetPickerOpen, setTargetPickerOpen] = useState(false)
  const [filter, setFilter] = useState<DispatchTaskFilter>('all')
  const [wizardState, setWizardState] = useState<{
    open: boolean
    mode: MobileWizardMode
    seq: number
  }>({ open: false, mode: 'create', seq: 0 })
  const [composerOpen, setComposerOpen] = useState(false)
  const [rightOpen, setRightOpen] = useState(true)
  const [prompt, setPrompt] = useState('')
  const [suggestedAction, setSuggestedAction] = useState<'send-bound' | 'new-tab' | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  useEffect(() => {
    if (!notice) {
      return
    }
    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  useMobileDispatchGeminiReturnBridge(geminiRef, setNotice)

  const openWizard = useCallback((mode: MobileWizardMode) => {
    setWizardState((prev) => ({ open: true, mode, seq: prev.seq + 1 }))
  }, [])

  const liveTasks = useMemo(
    () => enrichMobileDispatchTasksWithLiveAgents(state.tasks, props.data.worktreeInfo),
    [props.data.worktreeInfo, state.tasks]
  )
  const activeTask: DispatchTask | null = useMemo(
    () => liveTasks.find((item) => item.id === state.activeTaskId) ?? liveTasks[0] ?? null,
    [liveTasks, state.activeTaskId]
  )
  const activeWindow = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null
  const hasDuplicateUrl = useMemo(
    () => hasDuplicateDispatchGeminiUrl(state.tasks, activeTask),
    [activeTask, state.tasks]
  )
  const { unreadCount } = getDispatchAttentionCount(state)

  const resolveWindowLabel = useCallback(
    (task: DispatchTask) =>
      resolveMobileDispatchWindowLabel(task, readMobileDispatchPeers(props.data), t),
    [props.data, t]
  )

  const handleDispatch = useMobileDispatchHandler({
    data: props.data,
    activeTask,
    activeWindow,
    prompt,
    setPrompt,
    setSuggestedAction,
    setCreating: (open) => {
      if (open) {
        openWizard('create')
      }
    },
    setBusy,
    setNotice,
    onDispatchSuccess: () => setComposerOpen(false)
  })

  const handleActionFromGemini = useCallback((action: 'send-bound' | 'new-tab', text: string) => {
    setPrompt(text)
    setSuggestedAction(action)
    setComposerOpen(true)
  }, [])

  const handleConversationUrlChange = useCallback((taskId: string, url: string, title: string) => {
    if (!taskId || !url.includes('gemini.google.com')) {
      return
    }
    updateMobileDispatchTask(taskId, (prev) => {
      if (!isGeminiSpecificUrl(url) && prev.geminiUrl !== DEFAULT_GEMINI_URL) {
        return prev
      }
      if (prev.geminiUrl === url && prev.geminiTitle === title) {
        return prev
      }
      return { ...prev, geminiUrl: url, geminiTitle: title || prev.geminiTitle }
    })
  }, [])

  const handleCreateTask = (payload: MobileCreateTaskPayload) => {
    const now = Date.now()
    addMobileDispatchTask({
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
    })
    if (payload.activateNotebookName) {
      geminiRef.current?.activateNotebook(payload.activateNotebookName)
    }
    setNotice({ tone: 'ok', text: '已创建并绑定任务' })
  }

  const sourceLabel =
    hub.hubMode === 'remote'
      ? hub.remoteHubHost
        ? `${hub.remoteHubHost.label} Gemini`
        : t('dispatch.hubWaitingShort', 'No Hub')
      : t('dispatch.hubLocalShort', 'Local web')

  const sourceOptions = useMemo(
    () =>
      buildMobileSourcePickerOptions({
        hosts: targets.hosts,
        hubMode: hub.hubMode,
        remoteHubHost: hub.remoteHubHost,
        probeByHostId: hub.probeByHostId,
        t
      }),
    [hub.hubMode, hub.probeByHostId, hub.remoteHubHost, t, targets.hosts]
  )

  const targetOptions = useMemo(
    () => buildMobileTargetPickerOptions(activeTask, t),
    [activeTask, t]
  )

  return (
    <View style={styles.root}>
      <MobileDispatchHeader
        activeTask={activeTask}
        activeWindow={activeWindow}
        activeWindowLabel={activeTask ? resolveWindowLabel(activeTask) : ''}
        taskCount={state.tasks.length}
        unreadCount={unreadCount}
        sourceLabel={sourceLabel}
        sourceLoggedIn={hub.hubMode === 'remote' && hub.remoteHubHost?.loggedIn === true}
        wideLayout={props.wideLayout}
        rightOpen={rightOpen}
        notice={notice}
        onOpenTaskDrawer={() => setTaskDrawerOpen(true)}
        onOpenSourcePicker={() => setSourcePickerOpen(true)}
        onOpenTargetPicker={() => setTargetPickerOpen(true)}
        onNewTask={() => openWizard('create')}
        onToggleRightPane={() => setRightOpen((prev) => !prev)}
        onReturnToGemini={() =>
          returnMobileWindowToGemini({
            data: props.data,
            activeTask,
            activeWindow,
            geminiRef,
            setNotice
          })
        }
        onFocusWindow={() => {
          if (activeWindow && props.onOpenWindow) {
            props.onOpenWindow(activeWindow)
          }
        }}
        onDismissNotice={() => setNotice(null)}
      />

      <View style={[styles.geminiWrap, props.wideLayout && rightOpen && { flexDirection: 'row' }]}>
        <View style={styles.geminiWrap}>
          {hub.hubMode === 'remote' ? (
            <MobileRemoteGeminiPane
              ref={geminiRef}
              visible
              taskId={activeTask?.id ?? null}
              hubHost={hub.remoteHubHost}
              targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
              notebookLabel={activeTask?.notebookName ?? null}
              hasDuplicateUrl={hasDuplicateUrl}
              onActionFromGemini={handleActionFromGemini}
              onConversationUrlChange={handleConversationUrlChange}
              onSwitchToLocal={() => hub.setManualHubSelection('local')}
              onNotice={setNotice}
              onHubLoginState={(isLogged) => {
                if (hub.remoteHubHost) {
                  hub.noteHostLoginState(hub.remoteHubHost.hostId, isLogged)
                }
              }}
            />
          ) : (
            <MobileDispatchGeminiPane
              ref={geminiRef}
              visible
              taskId={activeTask?.id ?? null}
              targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
              notebookName={activeTask?.notebookName ?? null}
              hasDuplicateUrl={hasDuplicateUrl}
              onActionFromGemini={handleActionFromGemini}
              onConversationUrlChange={handleConversationUrlChange}
            />
          )}
        </View>
        {props.wideLayout && rightOpen ? (
          <View style={styles.geminiWrap}>
            <MobileRightChatPane
              key={
                activeTask && activeWindow
                  ? `${activeTask.id}:${activeWindow.id}`
                  : (activeTask?.id ?? 'none')
              }
              data={props.data}
              activeTask={activeTask}
              activeWindow={activeWindow}
              onSelectWindowIndex={(idx) => {
                if (activeTask) {
                  updateMobileDispatchTask(activeTask.id, (prev) => ({
                    ...prev,
                    activeWindowIndex: idx
                  }))
                }
              }}
              onAddWindow={() => openWizard('add')}
              onFocusWindow={() => {
                if (activeWindow && props.onOpenWindow) {
                  props.onOpenWindow(activeWindow)
                }
              }}
              onCollapse={() => setRightOpen(false)}
              onNotice={setNotice}
            />
          </View>
        ) : null}
      </View>

      <MobileDispatchBottomComposer
        visible={composerOpen}
        targetLabel={
          activeTask
            ? resolveWindowLabel(activeTask)
            : t('dispatch.noBoundWindow', 'No window bound yet')
        }
        prompt={prompt}
        suggestedAction={suggestedAction}
        busy={busy}
        bottomInset={props.bottomInset}
        onPromptChange={setPrompt}
        onClose={() => setComposerOpen(false)}
        onDispatch={(mode) => void handleDispatch(mode)}
      />

      <MobileDispatchTaskDrawer
        visible={taskDrawerOpen}
        tasks={liveTasks}
        activeTaskId={activeTask?.id ?? null}
        filter={filter}
        syncError={syncError}
        resolveWindowLabel={resolveWindowLabel}
        onFilterChange={setFilter}
        onNewTask={() => openWizard('create')}
        onSelectTask={(taskId) => {
          setSuggestedAction(null)
          selectMobileDispatchTask(taskId)
        }}
        onSelectWindow={(taskId, idx) => {
          setSuggestedAction(null)
          selectMobileDispatchTask(taskId)
          updateMobileDispatchTask(taskId, (prev) => ({ ...prev, activeWindowIndex: idx }))
        }}
        onOpenWindow={
          props.onOpenWindow
            ? (taskId, idx, win) => {
                setSuggestedAction(null)
                selectMobileDispatchTask(taskId)
                updateMobileDispatchTask(taskId, (prev) => ({ ...prev, activeWindowIndex: idx }))
                props.onOpenWindow!(win)
              }
            : undefined
        }
        onRemoveTask={removeMobileDispatchTask}
        onClose={() => setTaskDrawerOpen(false)}
      />

      <MobileDispatchWizardSheet
        key={wizardState.seq}
        visible={wizardState.open}
        mode={wizardState.mode}
        targets={targets}
        notebooks={state.notebooks}
        initialHostId={activeWindow?.hostId}
        getCurrentGemini={() => geminiRef.current?.getCurrent()}
        onRescanNotebooks={() =>
          geminiRef.current?.rescanNotebooks() ?? Promise.resolve({ count: 0 })
        }
        onClose={() => setWizardState((prev) => ({ ...prev, open: false }))}
        onCreate={handleCreateTask}
        onApplyWindow={(mode, win) => applyMobileDispatchWindow(activeTask, mode, win, setNotice)}
      />

      <PickerModal
        visible={sourcePickerOpen}
        title={t('dispatch.stepGemini', 'Gemini')}
        options={sourceOptions}
        selected={
          hub.hubMode === 'remote' && hub.remoteHubHost
            ? `hub:${hub.remoteHubHost.hostId}`
            : 'local'
        }
        onSelect={(val) =>
          handleMobileDispatchSourceSelect({
            val,
            activeTask,
            geminiRef,
            setManualHubSelection: hub.setManualHubSelection,
            setNotice
          })
        }
        onClose={() => setSourcePickerOpen(false)}
      />

      <PickerModal
        visible={targetPickerOpen}
        title={t('dispatch.boundWindow', 'Bound window')}
        options={targetOptions}
        selected={activeTask ? `win:${activeTask.activeWindowIndex}` : ''}
        onSelect={(val) => {
          if (val.startsWith('win:') && activeTask) {
            updateMobileDispatchTask(activeTask.id, (prev) => ({
              ...prev,
              activeWindowIndex: Number(val.slice(4))
            }))
          } else if (val === 'act:replace') {
            openWizard('replace')
          } else if (val === 'act:add') {
            openWizard('add')
          } else if (val === 'act:compose') {
            setComposerOpen(true)
          }
        }}
        onClose={() => setTargetPickerOpen(false)}
      />
    </View>
  )
}
