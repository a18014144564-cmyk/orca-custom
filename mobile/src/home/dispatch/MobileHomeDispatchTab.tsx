import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Linking, View } from 'react-native'
import {
  buildReturnToGeminiMessage,
  createDispatchId,
  DEFAULT_GEMINI_URL,
  getDispatchAttentionCount,
  isGeminiSpecificUrl,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import { PickerModal } from '../../components/sheets/PickerModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers, readMobileDispatchWindowResult } from './mobile-dispatch-actions'
import {
  buildMobileSourcePickerOptions,
  buildMobileTargetPickerOptions
} from './mobile-dispatch-picker-options'
import { mobileDispatchTabStyles as stylesSheet } from './mobile-dispatch-tab-styles'
import {
  addMobileDispatchTask,
  getCachedMobileHostRuntimeId,
  removeMobileDispatchTask,
  selectMobileDispatchTask,
  updateMobileDispatchTask,
  upsertMobileDispatchNotebook,
  useMobileDispatchState,
  useMobileDispatchSyncError
} from './mobile-dispatch-store'
import { MobileDispatchBottomComposer } from './MobileDispatchBottomComposer'
import {
  MobileDispatchGeminiPane,
  type MobileDispatchGeminiHandle
} from './MobileDispatchGeminiPane'
import { MobileDispatchHeader } from './MobileDispatchHeader'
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

  const openWizard = useCallback((mode: MobileWizardMode) => {
    setWizardState((prev) => ({ open: true, mode, seq: prev.seq + 1 }))
  }, [])

  const activeTask: DispatchTask | null = useMemo(
    () => state.tasks.find((item) => item.id === state.activeTaskId) ?? state.tasks[0] ?? null,
    [state.activeTaskId, state.tasks]
  )
  const activeWindow = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null
  const { unreadCount } = getDispatchAttentionCount(state)

  const resolveWindowLabel = useCallback(
    (task: DispatchTask) => {
      const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
      if (!win) {
        return t('dispatch.noBoundWindow', 'No window bound yet')
      }
      const r = resolveMobileDispatchHost(
        win.hostRuntimeId,
        readMobileDispatchPeers(props.data),
        win.hostLabel
      )
      const tail = win.repoName || win.worktreeName || win.botName || win.label
      const hostTag =
        r.kind === 'unresolved'
          ? `${r.hostLabel}(${r.reason === 'legacy' ? '旧版' : '未连接'})`
          : r.hostLabel
      return `${hostTag} / ${tail}${task.windows.length > 1 ? ` (+${task.windows.length - 1})` : ''}`
    },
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

  const handleConversationUrlChange = useCallback(
    (url: string, title: string) => {
      if (!activeTask || !url.includes('gemini.google.com')) {
        return
      }
      if (!isGeminiSpecificUrl(url) && activeTask.geminiUrl !== DEFAULT_GEMINI_URL) {
        return
      }
      updateMobileDispatchTask(activeTask.id, (prev) => ({
        ...prev,
        geminiUrl: url,
        geminiTitle: title || prev.geminiTitle
      }))
    },
    [activeTask]
  )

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

  const handleApplyWindow = (mode: 'replace' | 'add', win: DispatchWindowRef) => {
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
        notice={notice}
        onOpenTaskDrawer={() => setTaskDrawerOpen(true)}
        onOpenSourcePicker={() => setSourcePickerOpen(true)}
        onOpenTargetPicker={() => setTargetPickerOpen(true)}
        onNewTask={() => openWizard('create')}
        onReturnToGemini={() => {
          if (!activeTask || !activeWindow) {
            return
          }
          selectMobileDispatchTask(activeTask.id)
          void readMobileDispatchWindowResult(props.data, activeWindow).then(async (summary) => {
            const filled = await geminiRef.current?.fillInput(
              buildReturnToGeminiMessage(activeWindow, summary)
            )
            setNotice({
              tone: filled?.ok ? 'ok' : 'warn',
              text: filled?.ok
                ? '已填回 Gemini 输入框'
                : filled?.usedClipboard
                  ? '未能自动填入，已复制到剪贴板'
                  : '未能自动填入或复制'
            })
          })
        }}
        onFocusWindow={() => {
          if (activeWindow && props.onOpenWindow) {
            props.onOpenWindow(activeWindow)
          }
        }}
        onDismissNotice={() => setNotice(null)}
      />

      <View style={styles.geminiWrap}>
        {hub.hubMode === 'remote' ? (
          <MobileRemoteGeminiPane
            ref={geminiRef}
            visible
            hubHost={hub.remoteHubHost}
            targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
            notebookLabel={activeTask?.notebookName ?? null}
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
            targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
            onActionFromGemini={handleActionFromGemini}
            onConversationUrlChange={handleConversationUrlChange}
          />
        )}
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
        tasks={state.tasks}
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
        onApplyWindow={handleApplyWindow}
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
        onSelect={(val) => {
          if (val === 'local') {
            hub.setManualHubSelection('local')
          } else if (val.startsWith('hub:')) {
            hub.setManualHubSelection('remote', val.slice(4))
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
        }}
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
