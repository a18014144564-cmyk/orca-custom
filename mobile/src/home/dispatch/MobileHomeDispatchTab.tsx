import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  DEFAULT_GEMINI_URL,
  getDispatchAttentionCount,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { hasDuplicateDispatchGeminiUrl } from '../../../../src/shared/dispatch/dispatch-session-binding'
import { markSentToOrca } from '../../../../src/shared/dispatch/dispatch-sent-marks'
import { clearDispatchGeminiReplyReady } from '../../../../src/shared/dispatch/dispatch-gemini-live-state'
import { BottomDrawerModalHost } from '../../components/bottom-drawer/bottom-drawer-modal-host'
import { useBottomDrawerFollowUp } from '../../components/bottom-drawer/use-bottom-drawer-follow-up'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers } from './mobile-dispatch-actions'
import {
  buildMobileSourcePickerOptions,
  buildMobileTargetPickerOptions,
  resolveMobileDispatchWindowLabel,
  resolveMobileDispatchWindowShortPill
} from './mobile-dispatch-picker-options'
import { mobileDispatchTabStyles as stylesSheet } from './mobile-dispatch-tab-styles'
import {
  getCachedMobileHostRuntimeId,
  removeMobileDispatchTask,
  useMobileDispatchState,
  useMobileDispatchSyncError
} from './mobile-dispatch-store'
import {
  applyMobileConversationUrlChange,
  applyMobileDispatchWindow,
  bindMobileDispatchGeminiUrl,
  clearClosedMobileDispatchTasks,
  createMobileDispatchTask,
  removeMobileDispatchWindow,
  renameMobileDispatchTask,
  returnMobileWindowToGemini
} from './mobile-dispatch-source-action'
import { MobileDispatchBottomComposer } from './MobileDispatchBottomComposer'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'
import { MobileDispatchHeader } from './MobileDispatchHeader'
import { MobileDispatchNeedsYouDock } from './MobileDispatchNeedsYouDock'
import { MobileDispatchPickers } from './MobileDispatchPickers'
import { MobileRetainedGeminiPanes } from './MobileRetainedGeminiPanes'
import { renameMobileDispatchWindowAndNotify } from './mobile-dispatch-bot-launch'
import { MobileRightChatPane } from './MobileRightChatPane'
import { useMobileDispatchGeminiReturnBridge } from './use-mobile-dispatch-return-bridge'
import { MobileDispatchTaskDrawer } from './MobileDispatchTaskDrawer'
import { MobileDispatchWizardSheet, type MobileWizardMode } from './MobileDispatchWizardSheet'
import { MobileRemoteGeminiPane } from './MobileRemoteGeminiPane'
import { useMobileDispatchHandler } from './use-mobile-dispatch-handler'
import { useMobileDispatchTargets } from './use-mobile-dispatch-targets'
import {
  acknowledgeMobileDispatchWindow,
  selectMobileTaskWithRead,
  useMobileDispatchLiveTasks
} from './use-mobile-dispatch-bot-item-states'
import { useMobileGeminiHubTarget } from './use-mobile-gemini-hub-target'

export function MobileHomeDispatchTab(props: {
  data: MobileHomeData
  active?: boolean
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
  const tabActive = props.active ?? true

  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false)
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [targetPickerOpen, setTargetPickerOpen] = useState(false)
  const [filter, setFilter] = useState<DispatchTaskFilter>('all')
  const [wizardState, setWizardState] = useState<{
    open: boolean
    mode: MobileWizardMode
    seq: number
  }>({
    open: false,
    mode: 'create',
    seq: 0
  })
  const [composerOpen, setComposerOpen] = useState(false)
  const [rightOpen, setRightOpen] = useState(true)
  const [phonePane, setPhonePane] = useState<'gemini' | 'chat'>('gemini')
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

  const switchToGemini = useCallback(() => setPhonePane('gemini'), [])
  useMobileDispatchGeminiReturnBridge(geminiRef, setNotice, switchToGemini)

  const selectTaskWindow = (taskId: string, idx: number) => {
    setSuggestedAction(null)
    selectMobileTaskWithRead({
      data: props.data,
      taskId,
      wideLayout: props.wideLayout,
      phonePane,
      windowIndex: idx
    })
  }
  const selectTask = (taskId: string) => {
    setSuggestedAction(null)
    selectMobileTaskWithRead({ data: props.data, taskId, wideLayout: props.wideLayout, phonePane })
  }
  const openWizard = (mode: MobileWizardMode) =>
    setWizardState((prev) => ({ open: true, mode, seq: prev.seq + 1 }))
  const taskDrawerFollowUp = useBottomDrawerFollowUp(() => setTaskDrawerOpen(false))
  const sourcePickerFollowUp = useBottomDrawerFollowUp(() => setSourcePickerOpen(false))
  const targetPickerFollowUp = useBottomDrawerFollowUp(() => setTargetPickerOpen(false))

  const liveTasks = useMobileDispatchLiveTasks(props.data, state.tasks, tabActive)
  const activeTask: DispatchTask | null =
    liveTasks.find((i) => i.id === state.activeTaskId) ?? liveTasks[0] ?? null
  const activeWindow = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null
  const hasDuplicateUrl = hasDuplicateDispatchGeminiUrl(state.tasks, activeTask)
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
    setCreating: (open) => open && openWizard('create'),
    setBusy,
    setNotice,
    onDispatchSuccess: (sentText) => {
      clearDispatchGeminiReplyReady(activeTask?.id)
      if (sentText) {
        markSentToOrca(sentText)
        geminiRef.current?.markSent?.(sentText)
      }
      setComposerOpen(false)
    }
  })
  const handleActionFromGemini = useCallback((action: 'send-bound' | 'new-tab', text: string) => {
    setPrompt(text)
    setSuggestedAction(action)
    setComposerOpen(true)
  }, [])
  const handleSelectPhonePane = (nextPane: 'gemini' | 'chat') => {
    setPhonePane(nextPane)
    if (nextPane === 'gemini') {
      clearDispatchGeminiReplyReady(activeTask?.id)
    } else {
      acknowledgeMobileDispatchWindow(props.data, activeWindow)
    }
  }
  const handleRenameWindow = (win: DispatchWindowRef, nextName: string) =>
    renameMobileDispatchWindowAndNotify(props.data, activeTask?.id, win, nextName, setNotice)
  const sourceLabel =
    hub.hubMode === 'remote'
      ? (hub.remoteHubHost?.label ?? t('dispatch.hubWaitingShort', 'No Hub'))
      : t('dispatch.hubLocalShort', '本机')
  const showGemini = props.wideLayout || phonePane !== 'chat'
  const showChat = props.wideLayout ? rightOpen : phonePane === 'chat'
  const activeWindowLabel = activeTask ? resolveWindowLabel(activeTask) : ''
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
  const needsYouDock = (
    <MobileDispatchNeedsYouDock
      data={props.data}
      activeTask={activeTask}
      activeWindow={activeWindow}
      geminiRef={geminiRef}
      onSwitchToGemini={switchToGemini}
      onNotice={setNotice}
    />
  )

  return (
    <View style={styles.root}>
      <MobileDispatchHeader
        activeTask={activeTask}
        activeWindow={activeWindow}
        activeWindowLabel={activeWindowLabel}
        activeWindowShortLabel={resolveMobileDispatchWindowShortPill(activeTask, t)}
        taskCount={state.tasks.length}
        unreadCount={unreadCount}
        sourceLabel={sourceLabel}
        sourceLoggedIn={hub.hubMode === 'remote' && hub.remoteHubHost?.loggedIn === true}
        wideLayout={props.wideLayout}
        rightOpen={rightOpen}
        phonePane={phonePane}
        onSelectPhonePane={handleSelectPhonePane}
        notice={notice}
        onOpenTaskDrawer={() => setTaskDrawerOpen(true)}
        onOpenSourcePicker={() => setSourcePickerOpen(true)}
        onOpenTargetPicker={() => setTargetPickerOpen(true)}
        onNewTask={() => openWizard('create')}
        onToggleRightPane={() => setRightOpen((prev) => !prev)}
        onReturnToGemini={() => {
          setPhonePane('gemini')
          returnMobileWindowToGemini({
            data: props.data,
            activeTask,
            activeWindow,
            geminiRef,
            setNotice
          })
        }}
        onFocusWindow={() => activeWindow && props.onOpenWindow?.(activeWindow)}
        onDismissNotice={() => setNotice(null)}
      />

      {!(props.wideLayout && showChat) ? needsYouDock : null}

      <View
        style={[
          styles.geminiWrap,
          props.wideLayout && rightOpen ? { flexDirection: 'row' } : { position: 'relative' }
        ]}
      >
        <View
          style={
            showGemini ? styles.geminiWrap : [StyleSheet.absoluteFill, { opacity: 0, zIndex: 0 }]
          }
          pointerEvents={showGemini ? 'auto' : 'none'}
        >
          {hub.hubMode === 'remote' ? (
            <MobileRemoteGeminiPane
              ref={geminiRef}
              visible={tabActive && showGemini}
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
            <MobileRetainedGeminiPanes
              ref={geminiRef}
              tasks={liveTasks}
              activeTask={activeTask}
              visible={tabActive && showGemini}
              onActionFromGemini={handleActionFromGemini}
              onConversationUrlChange={applyMobileConversationUrlChange}
              onBindCurrentToTask={(tid, url, title) =>
                bindMobileDispatchGeminiUrl(tid, url, title, setNotice)
              }
              onSelectTask={selectTask}
            />
          )}
        </View>
        {(props.wideLayout ? showChat : Boolean(activeTask)) ? (
          <View
            style={
              showChat
                ? props.wideLayout
                  ? styles.splitRightCol
                  : [styles.geminiWrap, { zIndex: 3 }]
                : [StyleSheet.absoluteFill, { opacity: 0, zIndex: 0 }]
            }
            pointerEvents={showChat ? 'auto' : 'none'}
          >
            {props.wideLayout ? needsYouDock : null}
            <MobileRightChatPane
              key={
                activeTask && activeWindow
                  ? `${activeTask.id}:${activeWindow.id}`
                  : (activeTask?.id ?? 'none')
              }
              data={props.data}
              activeTask={activeTask}
              activeWindow={activeWindow}
              visible={tabActive && showChat}
              bottomInset={props.bottomInset}
              hideCollapse={!props.wideLayout}
              onSelectWindowIndex={(idx) => activeTask && selectTaskWindow(activeTask.id, idx)}
              onRemoveWindow={(windowId) =>
                activeTask && removeMobileDispatchWindow(activeTask.id, windowId)
              }
              onRenameWindow={handleRenameWindow}
              onAddWindow={() => openWizard('add')}
              onFocusWindow={() => activeWindow && props.onOpenWindow?.(activeWindow)}
              onCollapse={() => setRightOpen(false)}
              onSwitchToGemini={switchToGemini}
              onNotice={setNotice}
            />
          </View>
        ) : null}
      </View>

      <MobileDispatchBottomComposer
        visible={composerOpen}
        targetLabel={activeWindowLabel || t('dispatch.noBoundWindow', 'No window bound yet')}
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
              ? (tid, idx, win) =>
                  taskDrawerFollowUp.closeThen(
                    () => (selectTaskWindow(tid, idx), props.onOpenWindow!(win))
                  )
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

        <MobileDispatchPickers
          activeTask={activeTask}
          sourcePickerOpen={sourcePickerOpen}
          targetPickerOpen={targetPickerOpen}
          sourceOptions={sourceOptions}
          targetOptions={targetOptions}
          selectedSource={
            hub.hubMode === 'remote' && hub.remoteHubHost
              ? `hub:${hub.remoteHubHost.hostId}`
              : 'local'
          }
          geminiRef={geminiRef}
          sourcePickerFollowUp={sourcePickerFollowUp}
          targetPickerFollowUp={targetPickerFollowUp}
          setManualHubSelection={hub.setManualHubSelection}
          openWizard={openWizard}
          openComposer={() => setComposerOpen(true)}
          setNotice={setNotice}
        />
      </BottomDrawerModalHost>
    </View>
  )
}
