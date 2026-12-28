import { Suspense, useEffect, useMemo, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { ArrowUpRight, MessageSquarePlus, PanelRightClose, Pencil, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { readHostBots } from '@/lib/bot-catalog-snapshot'
import { useBots } from '@/lib/bot-catalog'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { NativeChatComposerEditorOwner } from '@/components/native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '@/components/native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '@/components/native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatInDispatchPaneContext } from '@/components/native-chat/pane/ownership/native-chat-dispatch-pane-context'
import { NativeChatViewTabContext } from '@/components/native-chat/pane/ownership/native-chat-view-memory'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { chatPaneKeySessionId } from '../../../../shared/agent-session/view/chat-pane-address'
import {
  resolveDesktopDispatchHost,
  type DispatchPeerIdentity
} from '../../../../shared/dispatch/dispatch-host-route'
import { formatDispatchSubTabTitle } from '../../../../shared/dispatch/dispatch-window-sync'
import type { DispatchTask, DispatchWindowRef } from './dispatch-model'
import { resolveWindowOrcaSessionId } from './dispatch-result-reader'
import { DispatchBotNeedsYouDock } from './DispatchBotNeedsYouDock'
import { dispatchStatusDotClass } from './DispatchTaskList'

const NativeChatView = lazy(() => import('@/components/native-chat/NativeChatView'))

type Props = {
  activeTask: DispatchTask | null
  activeWindow: DispatchWindowRef | null
  pageVisible?: boolean
  isChatFocused?: boolean
  onActivateChatFocus?: () => void
  localRuntimeId: string | null
  peers: readonly DispatchPeerIdentity[]
  busy: boolean
  onSelectWindowIndex: (index: number) => void
  onRemoveWindow?: (windowId: string) => void
  onRenameWindow?: (win: DispatchWindowRef, nextName: string) => void
  onAddWindow: () => void
  onFocusWindow: () => void
  onCollapse: () => void
  onStartWindow: () => void
  onCacheSessionId: (windowId: string, sessionId: string) => void
  onNotice?: (text: string, tone?: 'ok' | 'warn') => void
}

function windowTabLabel(win: DispatchWindowRef, idx: number): string {
  return formatDispatchSubTabTitle(win) || `Tab ${idx + 1}`
}

export function DispatchRightChatPane({
  activeTask,
  activeWindow,
  pageVisible = true,
  isChatFocused = true,
  onActivateChatFocus,
  localRuntimeId,
  peers,
  busy,
  onSelectWindowIndex,
  onRemoveWindow,
  onRenameWindow,
  onAddWindow,
  onFocusWindow,
  onCollapse,
  onStartWindow,
  onCacheSessionId,
  onNotice
}: Props): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots(activeWindow?.kind === 'bot')
  const [resolvedId, setResolvedId] = useState<string | null>(null)
  const [editingWinId, setEditingWinId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  const resolvedHost = useMemo(
    () =>
      activeWindow
        ? resolveDesktopDispatchHost(
            activeWindow.hostRuntimeId,
            localRuntimeId,
            peers,
            activeWindow.hostLabel
          )
        : null,
    [activeWindow, localRuntimeId, peers]
  )

  const hostId: ExecutionHostId | null = useMemo(() => {
    if (!resolvedHost || resolvedHost.kind === 'unresolved') {
      return null
    }
    return resolvedHost.kind === 'local'
      ? LOCAL_EXECUTION_HOST_ID
      : toRuntimeExecutionHostId(resolvedHost.environmentId)
  }, [resolvedHost])

  const target = useMemo(
    () => (hostId ? structuredAgentSessionTargetForHost(hostId) : null),
    [hostId]
  )

  const activeBot = useMemo(() => {
    if (activeWindow?.kind !== 'bot' || !activeWindow.botId) {
      return null
    }
    return (
      bots.find((item) => item.id === activeWindow.botId && (!hostId || item.hostId === hostId)) ??
      bots.find((item) => item.id === activeWindow.botId) ??
      null
    )
  }, [activeWindow?.botId, activeWindow?.kind, bots, hostId])

  const directSessionId = useMemo(() => {
    if (!activeWindow) {
      return null
    }
    if (activeWindow.orcaSessionId) {
      return activeWindow.orcaSessionId
    }
    if (activeWindow.botSessionId) {
      return activeWindow.botSessionId
    }
    if (activeWindow.paneKey) {
      return chatPaneKeySessionId(activeWindow.paneKey)
    }
    if (activeWindow.kind === 'bot' && activeWindow.botId && hostId) {
      const bot = readHostBots(hostId).find((item) => item.id === activeWindow.botId)
      return bot?.chatSessionId ?? null
    }
    return null
  }, [activeWindow, hostId])

  useEffect(() => {
    setResolvedId(null)
    if (!activeWindow || directSessionId || !resolvedHost || resolvedHost.kind === 'unresolved') {
      return
    }
    let cancelled = false
    const rpcTarget =
      resolvedHost.kind === 'local'
        ? ({ kind: 'local' } as const)
        : ({ kind: 'environment', environmentId: resolvedHost.environmentId } as const)
    void resolveWindowOrcaSessionId(activeWindow, rpcTarget).then((sid) => {
      if (!cancelled && sid) {
        setResolvedId(sid)
        onCacheSessionId(activeWindow.id, sid)
      }
    })
    return () => {
      cancelled = true
    }
  }, [activeWindow, directSessionId, onCacheSessionId, resolvedHost])

  const sessionId = directSessionId ?? resolvedId
  const tabId = sessionId ? `dispatch-split-${sessionId}` : ''
  const conversationKey = hostId && sessionId ? `${hostId}:${sessionId}` : ''
  const viewTab = useMemo(
    () => ({
      tabId,
      worktreeId: activeWindow?.worktreeId ?? '',
      conversation: conversationKey
    }),
    [tabId, activeWindow?.worktreeId, conversationKey]
  )
  const agent =
    activeWindow?.agent && activeWindow.agent !== 'terminal' && activeWindow.agent !== 'agent'
      ? activeWindow.agent
      : 'antigravity'

  return (
    <section
      className="dispatch-col-chat min-w-0 flex-1"
      onPointerDownCapture={onActivateChatFocus}
      onFocusCapture={onActivateChatFocus}
    >
      <div className="dispatch-accent-chat" />
      <div className="dispatch-col-head-chat">
        <div className="scrollbar-sleek flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {activeTask?.windows.map((win, idx) => {
            const active = idx === activeTask.activeWindowIndex
            const label = windowTabLabel(win, idx)
            const isEditing = editingWinId === win.id
            const startEdit = () => {
              setRenameDraft(label)
              setEditingWinId(win.id)
            }
            const commitEdit = () => {
              const trimmed = renameDraft.trim()
              setEditingWinId(null)
              if (trimmed && trimmed !== label) {
                onRenameWindow?.(win, trimmed)
              }
            }
            return (
              <div
                key={win.id}
                data-active={active ? 'true' : 'false'}
                title={win.label}
                className={cn(
                  'dispatch-subtab-pill group flex h-6 max-w-[200px] shrink-0 items-center gap-1 rounded-md pl-2 pr-1 text-2xs transition-colors',
                  active
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {isEditing ? (
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={commitEdit}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.key === 'Enter') {
                        commitEdit()
                      } else if (e.key === 'Escape') {
                        setEditingWinId(null)
                      }
                    }}
                    className="h-4 w-[120px] rounded border border-border bg-background px-1 text-2xs text-foreground outline-none focus:ring-1 focus:ring-ring"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectWindowIndex(idx)}
                    onDoubleClick={onRenameWindow ? startEdit : undefined}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        dispatchStatusDotClass(win.status)
                      )}
                    />
                    <span className="truncate">{label}</span>
                  </button>
                )}
                {!isEditing && active && onRenameWindow ? (
                  <button
                    type="button"
                    title="重命名窗口（同步到 Orca 标签页）"
                    onClick={(e) => {
                      e.stopPropagation()
                      startEdit()
                    }}
                    className="shrink-0 rounded p-0.5 text-muted-foreground/70 opacity-75 transition-opacity hover:bg-muted hover:text-foreground hover:opacity-100"
                  >
                    <Pencil className="size-2.5" />
                  </button>
                ) : null}
                {!isEditing && onRemoveWindow ? (
                  <button
                    type="button"
                    title="从此任务移除窗口（不删除原对话）"
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveWindow(win.id)
                    }}
                    className={cn(
                      'shrink-0 rounded p-0.5 text-muted-foreground/70 transition-opacity hover:bg-muted hover:text-foreground',
                      active ? 'opacity-80 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                    )}
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>
            )
          })}
          {activeTask ? (
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('dispatch.addBoundMenu', 'Add sub-window…')}
              onClick={onAddWindow}
            >
              <Plus className="size-3.5" />
            </Button>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-xs"
            disabled={!activeWindow}
            title={t('dispatch.openStandaloneTooltip', 'Open in standalone window')}
            onClick={onFocusWindow}
          >
            <ArrowUpRight className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            title={t('dispatch.collapseSplitPane', 'Collapse split pane')}
            onClick={onCollapse}
          >
            <PanelRightClose className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="dispatch-col-chat-body">
        {activeBot ? (
          <DispatchBotNeedsYouDock
            task={activeTask}
            windowRef={activeWindow}
            bot={activeBot}
            sessionId={sessionId}
            onNotice={onNotice}
          />
        ) : null}
        {sessionId && target ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <NativeChatViewTabContext value={viewTab}>
              <NativeChatPaneLifetime
                isVisible={pageVisible}
                shown={pageVisible}
                conversationKey={conversationKey}
              >
                <NativeChatHostOutageOwner target={target}>
                  <NativeChatComposerEditorOwner>
                    <NativeChatInDispatchPaneContext value>
                      <Suspense
                        fallback={
                          <div className="m-auto text-xs text-muted-foreground">
                            {t('dispatch.loadingChatPane', 'Loading chat window…')}
                          </div>
                        }
                      >
                        <NativeChatView
                          key={conversationKey}
                          mode="structured"
                          tabId={tabId}
                          sessionId={sessionId}
                          agent={agent}
                          isVisible={pageVisible}
                          isFocusedGroup={pageVisible && isChatFocused}
                          target={target}
                        />
                      </Suspense>
                    </NativeChatInDispatchPaneContext>
                  </NativeChatComposerEditorOwner>
                </NativeChatHostOutageOwner>
              </NativeChatPaneLifetime>
            </NativeChatViewTabContext>
          </div>
        ) : (
          <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-6 text-center">
            <div className="dispatch-elevated-card flex flex-col items-center gap-2.5 rounded-xl p-5">
              <MessageSquarePlus className="size-5 text-muted-foreground" />
              <p className="text-xs font-medium text-foreground">
                {activeWindow
                  ? t('dispatch.splitEmptyTitle', 'Chat window not started yet')
                  : t('dispatch.noBoundWindow', 'No window bound yet')}
              </p>
              <p className="text-2xs leading-relaxed text-muted-foreground">
                {activeWindow
                  ? t(
                      'dispatch.splitEmptyBody',
                      'Send a prompt from Gemini on the left or start the bound chat session directly here.'
                    )
                  : t(
                      'dispatch.splitNoWindowBody',
                      'Bind a project or bot to start chatting here.'
                    )}
              </p>
              {activeWindow?.kind === 'project' && activeWindow.worktreeId ? (
                <Button variant="default" size="sm" disabled={busy} onClick={onStartWindow}>
                  {t('dispatch.startChatNow', 'Start chat window now')}
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={onAddWindow}>
                  {t('dispatch.bindWindowBtn', 'Bind window')}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
