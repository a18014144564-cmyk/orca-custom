import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import {
  DEFAULT_GEMINI_URL,
  getDispatchAttentionCount,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { hasDuplicateDispatchGeminiUrl } from '../../../../src/shared/dispatch/dispatch-session-binding'
import { BottomDrawerModalHost } from '../../components/bottom-drawer/bottom-drawer-modal-host'
import { useBottomDrawerFollowUp } from '../../components/bottom-drawer/use-bottom-drawer-follow-up'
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
  getCachedMobileHostRuntimeId,
  removeMobileDispatchTask,
  selectMobileDispatchTask,
  updateMobileDispatchTask,
  useMobileDispatchState,
  useMobileDispatchSyncError
} from './mobile-dispatch-store'
import {
  applyMobileConversationUrlChange,
  applyMobileDispatchWindow,
  bindMobileDispatchGeminiUrl,
  clearClosedMobileDispatchTasks,
  createMobileDispatchTask,
  handleMobileDispatchSourceSelect,
  removeMobileDispatchWindow,
  renameMobileDispatchTask,
  returnMobileWindowToGemini
} from './mobile-dispatch-source-action'
import { MobileDispatchBindingBar } from './MobileDispatchBindingBar'
import { MobileDispatchBottomComposer } from './MobileDispatchBottomComposer'
import {
  MobileDispatchGeminiPane,
  type MobileDispatchGeminiHandle
} from './MobileDispatchGeminiPane'
import { MobileDispatchHeader } from './MobileDispatchHeader'
import { MobileRightChatPane } from './MobileRightChatPane'
import { useMobileDispatchGeminiReturnBridge } from './use-mobile-dispatch-return-bridge'
import { MobileDispatchTaskDrawer } from './MobileDispatchTaskDrawer'
import { MobileDispatchWizardSheet, type MobileWizardMode } from './MobileDispatchWizardSheet'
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
  const [liveGeminiUrl, setLiveGeminiUrl] = useState('')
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

  const selectTaskWindow = useCallback((taskId: string, idx: number) => {
    setSuggestedAction(null)
    selectMobileDispatchTask(taskId)
    updateMobileDispatchTask(taskId, (prev) => ({ ...prev, activeWindowIndex: idx }))
  }, [])

  const openWizard = useCallback((mode: MobileWizardMode) => {
    setWizardState((prev) => ({ open: true, mode, seq: prev.seq + 1 }))
  }, [])
  const closeTaskDrawer = useCallback(() => setTaskDrawerOpen(false), [])
  const closeSourcePicker = useCallback(() => setSourcePickerOpen(false), [])
  const closeTargetPicker = useCallback(() => setTargetPickerOpen(false), [])
  const taskDrawerFollowUp = useBottomDrawerFollowUp(closeTaskDrawer)
  const sourcePickerFollowUp = useBottomDrawerFollowUp(closeSourcePicker)
  const targetPickerFollowUp = useBottomDrawerFollowUp(closeTargetPicker)

  const liveTasks = useMemo(
    () =>
      enrichMobileDispatchTasksWithLiveAgents(
        state.tasks,
        props.data.worktreeInfo,
        props.data.hostStates,
        readMobileDispatchPeers(props.data)
      ),
    [props.data, state.tasks]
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

  const selectTask = useCallback((taskId: string) => {
    setSuggestedAction(null)
    selectMobileDispatchTask(taskId)
  }, [])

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
        onFocusWindow={() => activeWindow && props.onOpenWindow?.(activeWindow)}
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
              onConversationUrlChange={applyMobileConversationUrlChange}
              onSwitchToLocal={() => hub.setManualHubSelection('local')}
              onNotice={setNotice}
              onHubLoginState={(isLogged) =>
                hub.remoteHubHost && hub.noteHostLoginState(hub.remoteHubHost.hostId, isLogged)
              }
            />
          ) : (
            <>
              <MobileDispatchBindingBar
                tasks={liveTasks}
                activeTask={activeTask}
                liveUrl={liveGeminiUrl}
                onBindCurrent={() => {
                  const cur = geminiRef.current?.getCurrent()
                  if (activeTask && cur?.url) {
                    bindMobileDispatchGeminiUrl(activeTask.id, cur.url, cur.title, setNotice)
                  }
                }}
                onReturnToBound={() =>
                  activeTask && geminiRef.current?.navigate?.(activeTask.geminiUrl)
                }
                onSelectTask={selectTask}
              />
              <MobileDispatchGeminiPane
                ref={geminiRef}
                visible
                taskId={activeTask?.id ?? null}
                targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
                notebookName={activeTask?.notebookName ?? null}
                hasDuplicateUrl={hasDuplicateUrl}
                onActionFromGemini={handleActionFromGemini}
                onConversationUrlChange={applyMobileConversationUrlChange}
                onLiveUrlChange={setLiveGeminiUrl}
              />
            </>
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
              onSelectWindowIndex={(idx) =>
                activeTask &&
                updateMobileDispatchTask(activeTask.id, (prev) => ({
                  ...prev,
                  activeWindowIndex: idx
                }))
              }
              onRemoveWindow={(windowId) =>
                activeTask && removeMobileDispatchWindow(activeTask.id, windowId)
              }
              onAddWindow={() => openWizard('add')}
              onFocusWindow={() => activeWindow && props.onOpenWindow?.(activeWindow)}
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

      <BottomDrawerModalHost>
        <MobileDispatchTaskDrawer
          visible={taskDrawerOpen}
          tasks={liveTasks}
          activeTaskId={activeTask?.id ?? null}
          filter={filter}
          syncError={syncError}
          resolveWindowLabel={resolveWindowLabel}
          onFilterChange={setFilter}
          onNewTask={() => taskDrawerFollowUp.closeThen(() => openWizard('create'))}
          onSelectTask={selectTask}
          onSelectWindow={selectTaskWindow}
          onOpenWindow={
            props.onOpenWindow
              ? (taskId, idx, win) =>
                  taskDrawerFollowUp.closeThen(() => {
                    selectTaskWindow(taskId, idx)
                    props.onOpenWindow!(win)
                  })
              : undefined
          }
          onRemoveWindow={removeMobileDispatchWindow}
          onRenameTask={renameMobileDispatchTask}
          onRemoveTask={removeMobileDispatchTask}
          onClearClosedTasks={() => clearClosedMobileDispatchTasks(liveTasks)}
          {...taskDrawerFollowUp.drawerProps}
        />

        <MobileDispatchWizardSheet
          sessionSeq={wizardState.seq}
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
          onCreate={(payload) =>
            createMobileDispatchTask(props.data, payload, geminiRef, setNotice)
          }
          onApplyWindow={(mode, win) =>
            applyMobileDispatchWindow(props.data, activeTask, mode, win, setNotice)
          }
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
            sourcePickerFollowUp.closeThen(() =>
              handleMobileDispatchSourceSelect({
                val,
                activeTask,
                geminiRef,
                setManualHubSelection: hub.setManualHubSelection,
                setNotice
              })
            )
          }
          {...sourcePickerFollowUp.drawerProps}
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
              targetPickerFollowUp.closeThen(() => openWizard('replace'))
            } else if (val === 'act:add') {
              targetPickerFollowUp.closeThen(() => openWizard('add'))
            } else if (val === 'act:compose') {
              targetPickerFollowUp.closeThen(() => setComposerOpen(true))
            }
          }}
          {...targetPickerFollowUp.drawerProps}
        />
      </BottomDrawerModalHost>
    </View>
  )
}
