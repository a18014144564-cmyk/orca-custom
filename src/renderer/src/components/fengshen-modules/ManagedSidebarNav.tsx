import React, { useEffect } from 'react'
import {
  CalendarClock,
  Database,
  Layers,
  Link2,
  LogOut,
  MessageSquare,
  MessageSquarePlus
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { GuanlanSealLogo, resolveGuanlanCoBranding } from './GuanlanBrand'
import { refreshDingTalkStatus, useDingTalkStore } from './dingtalk-status-store'
import { logoutManagedWebSession } from './fengshen-rpc-client'
import {
  selectManagedChatSession,
  startNewManagedAdvisorChat,
  useManagedChatStore
} from './managed-chat-store'
import { readStoredManagedUserSummary } from './types'

/**
 * 「观澜 · 经营参谋」东方印信账册风侧边栏（VITE_ORCA_MANAGED=1）.
 * 一级导航：「参谋对话」、「模块部」、「定时任务」、「钉钉协同」（带实时连接呼吸点）.
 * 底部合体名片：「印信 + 企业参谋室 + 账号席位徽标 + 退出登录」.
 */
export function ManagedSidebarNav(): React.JSX.Element {
  const activeView = useAppStoreKey('activeView')
  const chatActive = activeView === 'terminal'
  const modulesActive = activeView === 'skills'
  const cronActive = activeView === 'automations'
  const dingtalkActive = activeView === 'plugins'
  const collectionActive = activeView === 'artifacts'
  const user = React.useMemo(() => readStoredManagedUserSummary(), [])
  const branding = React.useMemo(() => resolveGuanlanCoBranding(user.tenantName), [user.tenantName])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'
  const roleLabel = isBoss ? '老板席位' : '成员席位'
  const chatStore = useManagedChatStore()
  const dingtalkStore = useDingTalkStore()
  const dtConnected = dingtalkStore.connection.status === 'connected'

  useEffect(() => {
    if (!dingtalkStore.loaded && !dingtalkStore.checking) {
      void refreshDingTalkStatus()
    }
  }, [dingtalkStore.checking, dingtalkStore.loaded])

  return (
    <div className="flex h-full min-h-0 flex-col px-3 pt-3 pb-3">
      <button
        type="button"
        data-workspace-board-dismiss=""
        onClick={() => void startNewManagedAdvisorChat()}
        disabled={chatStore.creating}
        className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#18181b] px-3 py-2 text-xs font-semibold text-[#faf8f5] shadow-xs transition-all hover:bg-[#272523] disabled:opacity-60 dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
      >
        <MessageSquarePlus className="size-3.5 shrink-0 text-[#fb923c] dark:text-white" />
        <span>{chatStore.creating ? '正在开启问询…' : '＋ 新建参谋问询'}</span>
      </button>

      <nav className="flex flex-col gap-1">
        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.setActiveView('terminal')}
          aria-current={chatActive ? 'page' : undefined}
          className={cn(
            'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            chatActive
              ? 'bg-worktree-sidebar-accent font-semibold text-worktree-sidebar-accent-foreground shadow-2xs'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          {chatActive ? (
            <span
              aria-hidden
              className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[#ea580c]"
            />
          ) : null}
          <MessageSquare
            className={cn('size-4 shrink-0', chatActive && 'text-[#ea580c] dark:text-[#fb923c]')}
            strokeWidth={chatActive ? 2.1 : 1.75}
          />
          <span className="flex-1">参谋对话</span>
        </button>

        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.openSkillsPage()}
          aria-current={modulesActive ? 'page' : undefined}
          className={cn(
            'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            modulesActive
              ? 'bg-worktree-sidebar-accent font-semibold text-worktree-sidebar-accent-foreground shadow-2xs'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          {modulesActive ? (
            <span
              aria-hidden
              className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[#ea580c]"
            />
          ) : null}
          <Layers
            className={cn('size-4 shrink-0', modulesActive && 'text-[#ea580c] dark:text-[#fb923c]')}
            strokeWidth={modulesActive ? 2.1 : 1.75}
          />
          <span className="flex-1">模块部</span>
        </button>

        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.openAutomationsPage()}
          aria-current={cronActive ? 'page' : undefined}
          className={cn(
            'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            cronActive
              ? 'bg-worktree-sidebar-accent font-semibold text-worktree-sidebar-accent-foreground shadow-2xs'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          {cronActive ? (
            <span
              aria-hidden
              className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[#ea580c]"
            />
          ) : null}
          <CalendarClock
            className={cn('size-4 shrink-0', cronActive && 'text-[#ea580c] dark:text-[#fb923c]')}
            strokeWidth={cronActive ? 2.1 : 1.75}
          />
          <span className="flex-1">定时任务</span>
        </button>

        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.openPluginsPage()}
          aria-current={dingtalkActive ? 'page' : undefined}
          className={cn(
            'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            dingtalkActive
              ? 'bg-worktree-sidebar-accent font-semibold text-worktree-sidebar-accent-foreground shadow-2xs'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          {dingtalkActive ? (
            <span
              aria-hidden
              className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[#ea580c]"
            />
          ) : null}
          <Link2
            className={cn(
              'size-4 shrink-0',
              dingtalkActive && 'text-[#ea580c] dark:text-[#fb923c]'
            )}
            strokeWidth={dingtalkActive ? 2.1 : 1.75}
          />
          <span className="flex-1">钉钉协同</span>
          <span
            aria-label={dtConnected ? '已连接' : '未绑定或已过期'}
            title={dtConnected ? '已连接' : '未绑定或已过期'}
            className={cn(
              'size-2 shrink-0 rounded-full',
              dtConnected
                ? 'bg-emerald-600 shadow-[0_0_0_3px_rgba(22,163,74,0.18)]'
                : 'animate-pulse bg-[#ea580c] shadow-[0_0_0_3px_rgba(234,88,12,0.22)]'
            )}
          />
        </button>

        <button
          type="button"
          data-workspace-board-dismiss=""
          onClick={() => appStoreActions.setActiveView('artifacts')}
          aria-current={collectionActive ? 'page' : undefined}
          className={cn(
            'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
            collectionActive
              ? 'bg-worktree-sidebar-accent font-semibold text-worktree-sidebar-accent-foreground shadow-2xs'
              : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          {collectionActive ? (
            <span
              aria-hidden
              className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[#ea580c]"
            />
          ) : null}
          <Database
            className={cn(
              'size-4 shrink-0',
              collectionActive && 'text-[#ea580c] dark:text-[#fb923c]'
            )}
            strokeWidth={collectionActive ? 2.1 : 1.75}
          />
          <span className="flex-1">数据采集</span>
        </button>
      </nav>

      {chatStore.sessions.length > 0 ? (
        <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-semibold tracking-wide text-worktree-sidebar-foreground/50">
            <span>近期参谋记录</span>
            <span>{chatStore.sessions.length}</span>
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
                      ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground'
                      : 'text-worktree-sidebar-foreground/70 hover:bg-worktree-sidebar-foreground/6'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      selected ? 'bg-[#ea580c]' : 'bg-worktree-sidebar-foreground/25'
                    )}
                  />
                  <span className="truncate">{item.title}</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* 底部一体化组件：印信 + 企业参谋室 + 账号席位徽标 + 退出登录 */}
      <div className="mt-3 flex flex-col gap-2 rounded-xl border border-worktree-sidebar-border/80 bg-worktree-sidebar-foreground/[0.035] p-2.5">
        <div className="flex items-center gap-2.5">
          <GuanlanSealLogo
            size={32}
            className="rounded-lg shadow-xs ring-1 ring-black/10 dark:ring-white/10"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12.5px] font-bold tracking-tight text-worktree-sidebar-foreground">
              {branding.brandTitle}
            </p>
            <p className="truncate text-[10.5px] font-medium text-worktree-sidebar-foreground/60">
              {branding.tenantSubtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-worktree-sidebar-border/60 pt-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[11px] font-semibold text-worktree-sidebar-foreground/80">
              {user.username || '已认证席位'}
            </span>
            <span
              className={cn(
                'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold',
                isBoss
                  ? 'bg-[#ea580c]/14 text-[#c2410c] dark:bg-[#ea580c]/22 dark:text-[#fb923c]'
                  : 'bg-worktree-sidebar-foreground/10 text-worktree-sidebar-foreground/75'
              )}
            >
              {roleLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={() => logoutManagedWebSession()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-worktree-sidebar-foreground/70 transition-colors hover:bg-[#ea580c]/12 hover:text-[#c2410c] dark:hover:text-[#fb923c]"
            title="退出登录"
          >
            <LogOut className="size-3 shrink-0" />
            <span>退出</span>
          </button>
        </div>
      </div>
    </div>
  )
}
