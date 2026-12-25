import React from 'react'
import {
  CalendarClock,
  Layers,
  LogOut,
  MessageSquare,
  MessageSquarePlus
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { logoutManagedWebSession } from './fengshen-rpc-client'
import {
  selectManagedChatSession,
  startNewManagedAdvisorChat,
  useManagedChatStore
} from './managed-chat-store'
import { readStoredManagedUserSummary } from './types'

/**
 * Minimalist warm-paper / deep-ink navigation rail for VITE_ORCA_MANAGED=1.
 * Exposes ONLY focused Chinese business entries:
 *   「参谋对话 (+ 新建对话)」、「模块部」、「定时任务」、私密历史会话与「退出登录」.
 */
export function ManagedSidebarNav(): React.JSX.Element {
  const activeView = useAppStoreKey('activeView')
  const chatActive = activeView === 'terminal'
  const modulesActive = activeView === 'skills'
  const cronActive = activeView === 'automations'
  const user = React.useMemo(() => readStoredManagedUserSummary(), [])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const roleLabel = isBoss ? '老板' : '员工'
  const chatStore = useManagedChatStore()

  return (
    <div className="flex h-full min-h-0 flex-col px-2.5 pt-3 pb-3">
      <div className="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-worktree-sidebar-border/70 bg-worktree-sidebar-foreground/4 px-2.5 py-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-worktree-sidebar-foreground">
            {user.tenantName || '风神经营参谋'}
          </p>
          {user.username ? (
            <p className="truncate text-[11px] text-worktree-sidebar-foreground/60">
              {user.username}
            </p>
          ) : null}
        </div>
        <span className="shrink-0 rounded-md bg-worktree-sidebar-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-worktree-sidebar-foreground/80">
          {roleLabel}
        </span>
      </div>

      <button
        type="button"
        data-workspace-board-dismiss=""
        onClick={() => void startNewManagedAdvisorChat()}
        disabled={chatStore.creating}
        className="mb-2.5 flex w-full items-center justify-center gap-1.5 rounded-md bg-foreground px-2.5 py-2 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        <MessageSquarePlus className="size-3.5 shrink-0" />
        <span>+ 新建对话</span>
      </button>

      <nav className="flex flex-col gap-1">
        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.setActiveView('terminal')}
          aria-current={chatActive ? 'page' : undefined}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            chatActive
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          <MessageSquare className="size-4 shrink-0" strokeWidth={chatActive ? 2.1 : 1.75} />
          <span className="flex-1">参谋对话</span>
        </button>

        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.openSkillsPage()}
          aria-current={modulesActive ? 'page' : undefined}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            modulesActive
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          <Layers className="size-4 shrink-0" strokeWidth={modulesActive ? 2.1 : 1.75} />
          <span className="flex-1">模块部</span>
        </button>

        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.openAutomationsPage()}
          aria-current={cronActive ? 'page' : undefined}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            cronActive
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          <CalendarClock className="size-4 shrink-0" strokeWidth={cronActive ? 2.1 : 1.75} />
          <span className="flex-1">定时任务</span>
        </button>
      </nav>

      {chatStore.sessions.length > 0 ? (
        <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="mb-1.5 px-2 text-[11px] font-medium text-worktree-sidebar-foreground/50">
            我的私密对话
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto pr-0.5">
            {chatStore.sessions.map((item) => {
              const selected = chatActive && chatStore.activeSessionId === item.sessionId
              return (
                <button
                  key={item.sessionId}
                  type="button"
                  onClick={() => selectManagedChatSession(item.sessionId)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                    selected
                      ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground font-medium'
                      : 'text-worktree-sidebar-foreground/70 hover:bg-worktree-sidebar-foreground/6'
                  )}
                >
                  <span className="truncate">{item.title}</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1" />
      )}

      <div className="mt-3 border-t border-worktree-sidebar-border/60 pt-2.5">
        <button
          type="button"
          onClick={() => logoutManagedWebSession()}
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-worktree-sidebar-foreground/70 transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground"
        >
          <LogOut className="size-3.5 shrink-0" />
          <span>退出登录</span>
        </button>
      </div>
    </div>
  )
}
