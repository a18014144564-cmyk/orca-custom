import { useCallback, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  buildReturnToGeminiMessage,
  createDispatchId,
  DEFAULT_GEMINI_URL,
  getDispatchAttentionCount,
  isGeminiConversationUrl,
  summarizePromptTitle,
  type DispatchTask,
  type DispatchTaskFilter,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import type { MobileHomeData } from '../use-mobile-home-data'
import {
  openNewMobileTabAndDispatch,
  readMobileDispatchPeers,
  readMobileDispatchWindowResult,
  sendToMobileDispatchWindow
} from './mobile-dispatch-actions'
import { resolveMobileDispatchHost } from '../../../../src/shared/dispatch/dispatch-host-route'
import {
  addMobileDispatchTask,
  removeMobileDispatchTask,
  selectMobileDispatchTask,
  updateMobileDispatchTask,
  upsertMobileDispatchNotebook,
  useMobileDispatchState,
  useMobileDispatchSyncError
} from './mobile-dispatch-store'
import { useMobileDispatchTargets } from './use-mobile-dispatch-targets'
import { useMobileDispatchSync } from './use-mobile-dispatch-sync'
import {
  MobileDispatchGeminiPane,
  type MobileDispatchGeminiHandle
} from './MobileDispatchGeminiPane'
import { MobileDispatchTaskList } from './MobileDispatchTaskList'
import { MobileDispatchPanel } from './MobileDispatchPanel'

type SubTab = 'list' | 'gemini' | 'dispatch'

export function MobileHomeDispatchTab(props: {
  data: MobileHomeData
  bottomInset: number
  onOpenWindow?: (win: DispatchWindowRef) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const state = useMobileDispatchState()
  const syncError = useMobileDispatchSyncError()
  const hosts = useMobileDispatchTargets(props.data)
  useMobileDispatchSync(props.data)
  const geminiRef = useRef<MobileDispatchGeminiHandle | null>(null)
  const resolveWindowLabel = useCallback(
    (task: DispatchTask) => {
      const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
      if (!win) {
        return '未绑定干活窗口'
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
    [props.data]
  )

  const [subTab, setSubTab] = useState<SubTab>(state.tasks.length > 0 ? 'list' : 'dispatch')
  const [filter, setFilter] = useState<DispatchTaskFilter>('all')
  const [creating, setCreating] = useState(state.tasks.length === 0)
  const [prompt, setPrompt] = useState('')
  const [suggestedAction, setSuggestedAction] = useState<'send-bound' | 'new-tab' | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  const activeTask: DispatchTask | null = useMemo(
    () => state.tasks.find((t) => t.id === state.activeTaskId) ?? state.tasks[0] ?? null,
    [state.activeTaskId, state.tasks]
  )
  const activeWindow = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null
  const { unreadCount } = getDispatchAttentionCount(state)

  const handleDispatch = useCallback(
    async (mode: 'send-bound' | 'new-tab') => {
      const content = prompt.trim()
      if (!content) {
        setNotice({ tone: 'warn', text: '请先输入或从 Gemini 填入内容' })
        return
      }
      if (!activeTask || !activeWindow) {
        setCreating(true)
        setNotice({ tone: 'warn', text: '请先新建任务并绑定干活窗口' })
        return
      }
      setBusy(true)
      try {
        if (mode === 'new-tab') {
          if (activeWindow.kind !== 'project' || !activeWindow.worktreeId) {
            setNotice({ tone: 'warn', text: '请先绑定一个项目窗口再新开标签页' })
            return
          }
          const launched = await openNewMobileTabAndDispatch({
            data: props.data,
            hostRuntimeId: activeWindow.hostRuntimeId,
            hostLabel: activeWindow.hostLabel,
            worktreeId: activeWindow.worktreeId,
            worktreeName: activeWindow.worktreeName || activeWindow.repoName || '项目',
            repoName: activeWindow.repoName,
            agent:
              activeWindow.agent &&
              activeWindow.agent !== 'terminal' &&
              activeWindow.agent !== 'agent'
                ? activeWindow.agent
                : 'antigravity',
            prompt: content,
            label: t('dispatch.subTabLabel', '{{host}} · {{project}} · Tab {{index}}', {
              host: activeWindow.hostLabel,
              project: activeWindow.repoName || activeWindow.worktreeName || '',
              index: activeTask.windows.length + 1
            })
          })
          updateMobileDispatchTask(activeTask.id, (prev) => ({
            ...prev,
            title: prev.title === '新任务' ? summarizePromptTitle(content) : prev.title,
            windows: [...prev.windows, launched.window],
            activeWindowIndex: prev.windows.length,
            updatedAt: Date.now()
          }))
          if (launched.promptOutcome !== 'not-delivered') {
            setPrompt('')
            setSuggestedAction(null)
          }
          setNotice({
            tone: launched.warning ? 'warn' : 'ok',
            text: launched.warning || '已新开子标签页并派发'
          })
          return
        }

        const isPendingNew =
          activeWindow.kind === 'project' &&
          !activeWindow.tabId &&
          !activeWindow.paneKey &&
          !activeWindow.terminalHandle &&
          !activeWindow.orcaSessionId &&
          Boolean(activeWindow.worktreeId)
        if (isPendingNew && activeWindow.worktreeId) {
          const launched = await openNewMobileTabAndDispatch({
            data: props.data,
            hostRuntimeId: activeWindow.hostRuntimeId,
            hostLabel: activeWindow.hostLabel,
            worktreeId: activeWindow.worktreeId,
            worktreeName: activeWindow.worktreeName || activeWindow.repoName || '项目',
            repoName: activeWindow.repoName,
            agent: activeWindow.agent || 'antigravity',
            prompt: content,
            label: t('dispatch.mainWindowLabel', '{{host}} · {{project}} · Main', {
              host: activeWindow.hostLabel,
              project: activeWindow.repoName || activeWindow.worktreeName || ''
            })
          })
          updateMobileDispatchTask(activeTask.id, (prev) => ({
            ...prev,
            title: prev.title === '新任务' ? summarizePromptTitle(content) : prev.title,
            windows: prev.windows.map((w, idx) =>
              idx === prev.activeWindowIndex ? launched.window : w
            ),
            updatedAt: Date.now()
          }))
          if (launched.promptOutcome !== 'not-delivered') {
            setPrompt('')
            setSuggestedAction(null)
          }
          setNotice({
            tone: launched.warning ? 'warn' : 'ok',
            text: launched.warning || '已启动主窗口并派发'
          })
          return
        }

        const res = await sendToMobileDispatchWindow(props.data, activeWindow, content)
        updateMobileDispatchTask(activeTask.id, (prev) => ({
          ...prev,
          windows: prev.windows.map((w, idx) =>
            idx === prev.activeWindowIndex
              ? {
                  ...w,
                  ...(res.resolvedSessionId ? { orcaSessionId: res.resolvedSessionId } : {}),
                  ...(res.ok ? { status: 'working' as const } : {})
                }
              : w
          ),
          updatedAt: Date.now()
        }))
        if (res.ok) {
          setPrompt('')
          setSuggestedAction(null)
        }
        setNotice({ tone: res.ok ? 'ok' : 'warn', text: res.note })
      } catch (error) {
        setNotice({
          tone: 'warn',
          text: error instanceof Error ? error.message : '派发失败，请稍后重试'
        })
      } finally {
        setBusy(false)
      }
    },
    [activeTask, activeWindow, prompt, props.data]
  )

  return (
    <View style={styles.root}>
      <View style={styles.segBar}>
        {(
          [
            ['list', unreadCount > 0 ? `清单 (${unreadCount})` : '清单'],
            ['gemini', 'Gemini'],
            ['dispatch', '派活']
          ] as const
        ).map(([key, label]) => (
          <Pressable
            key={key}
            style={[styles.segItem, subTab === key && styles.segActive]}
            onPress={() => setSubTab(key)}
          >
            <Text style={[styles.segLabel, subTab === key && styles.segLabelActive]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {subTab === 'list' ? (
        <MobileDispatchTaskList
          tasks={state.tasks}
          activeTaskId={activeTask?.id ?? null}
          filter={filter}
          bottomInset={props.bottomInset}
          syncError={syncError}
          resolveWindowLabel={resolveWindowLabel}
          onFilterChange={setFilter}
          onNewTask={() => {
            setCreating(true)
            setSubTab('dispatch')
          }}
          onSelectTask={(taskId) => {
            selectMobileDispatchTask(taskId)
            setCreating(false)
            setSubTab('dispatch')
          }}
          onRemoveTask={removeMobileDispatchTask}
        />
      ) : null}

      <MobileDispatchGeminiPane
        ref={geminiRef}
        visible={subTab === 'gemini'}
        targetUrl={activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL}
        notebookLabel={activeTask?.notebookName ?? null}
        onActionFromGemini={(action, text) => {
          // Never auto-send from embedded web content; populate and switch to Dispatch tab to confirm.
          setPrompt(text)
          setSuggestedAction(action)
          setCreating(false)
          setNotice({
            tone: 'ok',
            text:
              action === 'new-tab'
                ? '已填入，确认后点「新开标签页派发」'
                : '已填入，确认后点「发给绑定窗口」'
          })
          setSubTab('dispatch')
        }}
        onConversationUrlChange={(url, title) => {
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
        }}
        onBookmarkCurrent={(url, title) => {
          const entry = upsertMobileDispatchNotebook(
            title.replace(/\s*[-|·]\s*Google Gemini$/i, '').trim() || '常用笔记本',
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
          setSubTab('dispatch')
        }}
      />

      {subTab === 'dispatch' ? (
        <MobileDispatchPanel
          hosts={hosts}
          notebooks={state.notebooks}
          activeTask={activeTask}
          activeWindowLabel={activeTask ? resolveWindowLabel(activeTask) : undefined}
          creating={creating}
          prompt={prompt}
          suggestedAction={suggestedAction}
          busy={busy}
          notice={notice}
          bottomInset={props.bottomInset}
          getCurrentGemini={() => geminiRef.current?.getCurrent()}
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
            setNotice({ tone: 'ok', text: '已创建并绑定任务' })
          }}
          onSelectWindowIndex={(idx) => {
            if (activeTask) {
              updateMobileDispatchTask(activeTask.id, (prev) => ({
                ...prev,
                activeWindowIndex: idx
              }))
            }
          }}
          onFocusWindow={(win) => {
            if (props.onOpenWindow) {
              props.onOpenWindow(win)
            } else {
              setNotice({ tone: 'warn', text: '请在首页或运行中 tab 打开对应窗口' })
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
                    ? '未能自动填入，已复制到剪贴板，切到 Gemini 粘贴即可'
                    : '未能自动填入或复制，请手动确认'
              })
              setSubTab('gemini')
            })
          }}
          onDispatch={(mode) => void handleDispatch(mode)}
        />
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  root: { flex: 1, backgroundColor: colors.bgBase },
  segBar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: colors.bgPanel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  segItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: colors.translucentFill
  },
  segActive: { backgroundColor: colors.textPrimary },
  segLabel: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  segLabelActive: { color: colors.bgBase }
}))
