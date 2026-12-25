import { useCallback, useMemo, useRef, useState } from 'react'
import { ChevronDown, Plus } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import {
  buildReturnToGeminiMessage,
  createDispatchId,
  DEFAULT_GEMINI_URL,
  getDispatchAttentionCount,
  isGeminiConversationUrl,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileDispatchTabStyles as stylesSheet } from './mobile-dispatch-tab-styles'
import type { MobileHomeData } from '../use-mobile-home-data'
import { readMobileDispatchPeers, readMobileDispatchWindowResult } from './mobile-dispatch-actions'
import { useMobileDispatchHandler } from './use-mobile-dispatch-handler'
import {
  addMobileDispatchTask,
  getCachedMobileHostRuntimeId,
  removeMobileDispatchTask,
  selectMobileDispatchTask,
  updateMobileDispatchTask,
  upsertMobileDispatchNotebook,
  useMobileDispatchHydrated,
  useMobileDispatchState,
  useMobileDispatchSyncError
} from './mobile-dispatch-store'
import { useMobileDispatchTargets } from './use-mobile-dispatch-targets'
import {
  MobileDispatchGeminiPane,
  type MobileDispatchGeminiHandle
} from './MobileDispatchGeminiPane'
import { MobileRemoteGeminiPane } from './MobileRemoteGeminiPane'
import { MobileDispatchTaskDrawer } from './MobileDispatchTaskDrawer'
import { MobileDispatchPanel } from './MobileDispatchPanel'

type PaneTab = 'gemini' | 'dispatch'

export function MobileHomeDispatchTab(props: {
  data: MobileHomeData
  bottomInset: number
  wideLayout?: boolean
  onOpenWindow?: (win: DispatchWindowRef) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout } = useResponsiveLayout()
  const dualPane = props.wideLayout === true || isWideLayout
  const state = useMobileDispatchState()
  const hydrated = useMobileDispatchHydrated()
  const syncError = useMobileDispatchSyncError()
  const targets = useMobileDispatchTargets(props.data, getCachedMobileHostRuntimeId)
  const geminiRef = useRef<MobileDispatchGeminiHandle | null>(null)

  const [paneTab, setPaneTab] = useState<PaneTab>('dispatch')
  const [hubMode, setHubMode] = useState<'remote' | 'local'>('remote')
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false)
  const [filter, setFilter] = useState<DispatchTaskFilter>('all')
  const [creating, setCreating] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [suggestedAction, setSuggestedAction] = useState<'send-bound' | 'new-tab' | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  const remoteHubHost = useMemo(() => {
    const winOnline = targets.winHosts.find((h) => h.connected)
    const fallbackOnline =
      targets.macHosts.find((h) => h.connected) ?? targets.otherHosts.find((h) => h.connected)
    const picked = winOnline ?? fallbackOnline
    if (!picked) {
      return null
    }
    const client = props.data.allClients.find((c) => c.hostId === picked.id)?.client
    return client ? { hostId: picked.id, label: picked.label, client } : null
  }, [props.data.allClients, targets.macHosts, targets.otherHosts, targets.winHosts])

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
      return `${hostTag} · ${tail}${task.windows.length > 1 ? ` (+${task.windows.length - 1})` : ''}`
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
    setCreating,
    setBusy,
    setNotice
  })

  const topBar = (
    <View style={styles.topBar}>
      <Pressable style={styles.taskPill} onPress={() => setTaskDrawerOpen(true)}>
        {unreadCount > 0 ? <View style={styles.unreadDot} /> : null}
        <Text style={styles.taskPillTitle} numberOfLines={1}>
          {activeTask ? activeTask.title : t('dispatch.title', 'Dispatch')}
        </Text>
        <Text style={styles.taskPillCount}>
          {t('dispatch.switchCount', '{{count}}', { count: state.tasks.length })}
        </Text>
        <ChevronDown size={14} color={colors.textMuted} />
      </Pressable>
      <Pressable
        style={styles.newBtn}
        onPress={() => {
          setCreating(true)
          setPaneTab('dispatch')
        }}
      >
        <Plus size={14} color={colors.bgBase} />
        <Text style={styles.newBtnText}>{t('dispatch.newTask', 'New')}</Text>
      </Pressable>
    </View>
  )

  const panelNode = (
    <MobileDispatchPanel
      targets={targets}
      notebooks={state.notebooks}
      activeTask={activeTask}
      activeWindowLabel={activeTask ? resolveWindowLabel(activeTask) : undefined}
      creating={creating || (hydrated && state.tasks.length === 0)}
      prompt={prompt}
      suggestedAction={suggestedAction}
      busy={busy}
      notice={notice}
      bottomInset={props.bottomInset}
      getCurrentGemini={() => geminiRef.current?.getCurrent()}
      onRescanNotebooks={() => {
        geminiRef.current?.rescanNotebooks()
        setNotice({
          tone: 'ok',
          text: t('dispatch.scanningNotebooks', 'Scanning Gemini notebooks…')
        })
        setPaneTab('gemini')
      }}
      onPromptChange={setPrompt}
      onCancelCreate={() => setCreating(false)}
      onCreateTask={(payload) => {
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
        setCreating(false)
        if (payload.activateNotebookName) {
          geminiRef.current?.activateNotebook(payload.activateNotebookName)
          setPaneTab('gemini')
        }
        setNotice({ tone: 'ok', text: '已创建并绑定任务' })
      }}
      onSelectWindowIndex={(idx) => {
        if (activeTask) {
          updateMobileDispatchTask(activeTask.id, (prev) => ({ ...prev, activeWindowIndex: idx }))
        }
      }}
      onReplaceOrAddWindow={(mode, win) => {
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
      }}
      onFocusWindow={(win) => {
        if (props.onOpenWindow) {
          props.onOpenWindow(win)
        }
      }}
      onReturnToGemini={(task, win) => {
        selectMobileDispatchTask(task.id)
        void readMobileDispatchWindowResult(props.data, win).then(async (summary) => {
          const message = buildReturnToGeminiMessage(win, summary)
          const filled = await geminiRef.current?.fillInput(message)
          setNotice({
            tone: filled?.ok ? 'ok' : 'warn',
            text: filled?.ok
              ? '已填回 Gemini 输入框'
              : filled?.usedClipboard
                ? '未能自动填入，已复制到剪贴板'
                : '未能自动填入或复制'
          })
          setPaneTab('gemini')
        })
      }}
      onDispatch={(mode) => void handleDispatch(mode)}
    />
  )

  const handleActionFromGemini = useCallback((action: 'send-bound' | 'new-tab', text: string) => {
    setPrompt(text)
    setSuggestedAction(action)
    setCreating(false)
    setNotice({
      tone: 'ok',
      text: action === 'new-tab' ? '已填入，确认后新开派发' : '已填入，确认后发送'
    })
    setPaneTab('dispatch')
  }, [])

  const handleConversationUrlChange = useCallback(
    (url: string, title: string) => {
      if (!activeTask || !url.includes('gemini.google.com')) {
        return
      }
      if (!isGeminiConversationUrl(url) && activeTask.geminiUrl !== DEFAULT_GEMINI_URL) {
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

  const geminiNode =
    hubMode === 'remote' ? (
      <MobileRemoteGeminiPane
        ref={geminiRef}
        visible={dualPane || paneTab === 'gemini'}
        hubHost={remoteHubHost}
        targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
        notebookLabel={activeTask?.notebookName ?? null}
        onActionFromGemini={handleActionFromGemini}
        onConversationUrlChange={handleConversationUrlChange}
        onSwitchToLocal={() => setHubMode('local')}
        onNotice={setNotice}
      />
    ) : (
      <MobileDispatchGeminiPane
        ref={geminiRef}
        visible={dualPane || paneTab === 'gemini'}
        targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
        notebookLabel={activeTask?.notebookName ?? null}
        onActionFromGemini={handleActionFromGemini}
        onConversationUrlChange={handleConversationUrlChange}
        onBookmarkCurrent={(url, title) => {
          const entry = upsertMobileDispatchNotebook(
            title.replace(/\s*[-|·]\s*Google Gemini$/i, '').trim() || 'Notebook',
            url
          )
          if (activeTask) {
            updateMobileDispatchTask(activeTask.id, (prev) => ({
              ...prev,
              notebookId: entry.id,
              notebookName: entry.name
            }))
          }
          setNotice({ tone: 'ok', text: `已收藏笔记本「${entry.name}」` })
        }}
        onSwitchToRemote={() => setHubMode('remote')}
      />
    )

  return (
    <View style={styles.root}>
      {dualPane ? (
        <View style={styles.dualRow}>
          <View style={styles.dualLeft}>
            {topBar}
            {geminiNode}
          </View>
          <View style={styles.dualRight}>{panelNode}</View>
        </View>
      ) : (
        <>
          {topBar}
          <View style={styles.segBar}>
            {(
              [
                ['gemini', t('dispatch.tabGemini', 'Gemini')],
                ['dispatch', t('dispatch.tabExecute', 'Dispatch')]
              ] as const
            ).map(([key, label]) => (
              <Pressable
                key={key}
                style={[styles.segItem, paneTab === key && styles.segActive]}
                onPress={() => setPaneTab(key)}
              >
                <Text style={[styles.segLabel, paneTab === key && styles.segLabelActive]}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          {geminiNode}
          {paneTab === 'dispatch' ? panelNode : null}
        </>
      )}
      <MobileDispatchTaskDrawer
        visible={taskDrawerOpen}
        tasks={state.tasks}
        activeTaskId={activeTask?.id ?? null}
        filter={filter}
        syncError={syncError}
        resolveWindowLabel={resolveWindowLabel}
        onFilterChange={setFilter}
        onNewTask={() => {
          setCreating(true)
          setPaneTab('dispatch')
        }}
        onSelectTask={(taskId) => {
          selectMobileDispatchTask(taskId)
          setCreating(false)
        }}
        onRemoveTask={removeMobileDispatchTask}
        onClose={() => setTaskDrawerOpen(false)}
      />
    </View>
  )
}
